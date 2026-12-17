import AuthenticationServices
import Capacitor
import CryptoKit
import Foundation
import Security

/// FastMusike: Google sign-in for the Drive backup and sync on the iPhone, the way Google prescribes for iOS apps
/// without its SDK: Google's page opens in a secure browser sheet (ASWebAuthenticationSession), answers to the app's
/// own address (the client id reversed), and a PKCE code proves it's the same app. Scope: drive.appdata only (the
/// hidden app folder; nothing else in Drive is visible). Same JavaScript contract as Android's
/// MusikeGooglePlugin.java: authorize({ interactive }) → { token }.
///
/// The client id is an OAuth client of type "iOS" (bundle id app.fastmusike.ios), put in Info.plist at build time
/// from the GitHub secret GOOGLE_IOS_CLIENT_ID. iOS clients have no secret. The refresh token is kept in the
/// Keychain.
@objc(MusikeGoogle)
public class MusikeGoogle: CAPPlugin, CAPBridgedPlugin, ASWebAuthenticationPresentationContextProviding {
    public let identifier = "MusikeGoogle"
    public let jsName = "MusikeGoogle"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "authorize", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "signOut", returnType: CAPPluginReturnPromise),
    ]

    private static let scope = "https://www.googleapis.com/auth/drive.appdata"
    private static let keychainService = "app.fastmusike.google"
    private static let keychainAccount = "refresh"

    private var access: (token: String, expires: Date)?
    private var session: ASWebAuthenticationSession?

    private var clientId: String {
        let value = (Bundle.main.object(forInfoDictionaryKey: "FastMusikeGoogleClientId") as? String ?? "")
            .trimmingCharacters(in: .whitespaces)
        return value.hasSuffix(".apps.googleusercontent.com") ? value : ""
    }

    /// "123-abc.apps.googleusercontent.com" → "com.googleusercontent.apps.123-abc", the address Google answers to.
    private var redirectScheme: String {
        "com.googleusercontent.apps." + clientId.replacingOccurrences(of: ".apps.googleusercontent.com", with: "")
    }

    @objc func authorize(_ call: CAPPluginCall) {
        let interactive = call.getBool("interactive") ?? false
        guard !clientId.isEmpty else {
            call.reject("Google Drive isn't set up in this build.", "not_configured")
            return
        }
        if let access, access.expires > Date().addingTimeInterval(60) {
            call.resolve(["token": access.token])
            return
        }
        Task {
            do {
                if let refresh = Self.readRefresh() {
                    do {
                        let token = try await self.tokenRequest(["grant_type": "refresh_token", "refresh_token": refresh])
                        call.resolve(["token": token])
                        return
                    } catch TokenError.invalidGrant {
                        // Access withdrawn in the Google account: sign in again.
                        Self.deleteRefresh()
                    }
                }
                guard interactive else {
                    call.reject("Not signed in", "not_signed_in")
                    return
                }
                let token = try await self.signIn()
                call.resolve(["token": token])
            } catch {
                call.reject(error.localizedDescription, "failed")
            }
        }
    }

    @objc func signOut(_ call: CAPPluginCall) {
        access = nil
        Self.deleteRefresh()
        call.resolve()
    }

    // MARK: - Sign-in

    private func signIn() async throws -> String {
        let verifier = Self.randomString(48)
        let challenge = Data(SHA256.hash(data: Data(verifier.utf8))).base64URL
        let state = Self.randomString(16)
        let redirect = "\(redirectScheme):/oauth2redirect"
        var auth = URLComponents(string: "https://accounts.google.com/o/oauth2/v2/auth")!
        auth.queryItems = [
            URLQueryItem(name: "client_id", value: clientId),
            URLQueryItem(name: "redirect_uri", value: redirect),
            URLQueryItem(name: "response_type", value: "code"),
            URLQueryItem(name: "scope", value: Self.scope),
            URLQueryItem(name: "code_challenge", value: challenge),
            URLQueryItem(name: "code_challenge_method", value: "S256"),
            URLQueryItem(name: "state", value: state),
        ]
        let callback: URL = try await withCheckedThrowingContinuation { continuation in
            DispatchQueue.main.async {
                let session = ASWebAuthenticationSession(url: auth.url!, callbackURLScheme: self.redirectScheme) { url, error in
                    if let url { continuation.resume(returning: url) } else {
                        continuation.resume(throwing: error ?? URLError(.cancelled))
                    }
                }
                session.presentationContextProvider = self
                session.prefersEphemeralWebBrowserSession = false
                self.session = session
                if !session.start() { continuation.resume(throwing: URLError(.cannotOpenFile)) }
            }
        }
        let items = URLComponents(url: callback, resolvingAgainstBaseURL: false)?.queryItems ?? []
        guard items.first(where: { $0.name == "state" })?.value == state,
              let code = items.first(where: { $0.name == "code" })?.value
        else {
            throw NSError(domain: "MusikeGoogle", code: 1, userInfo: [
                NSLocalizedDescriptionKey: items.first(where: { $0.name == "error" })?.value ?? "Google didn't authorize",
            ])
        }
        return try await tokenRequest([
            "grant_type": "authorization_code",
            "code": code,
            "code_verifier": verifier,
            "redirect_uri": redirect,
        ])
    }

    public func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        bridge?.viewController?.view.window ?? ASPresentationAnchor()
    }

    private enum TokenError: Error {
        case invalidGrant
    }

    private func tokenRequest(_ params: [String: String]) async throws -> String {
        var request = URLRequest(url: URL(string: "https://oauth2.googleapis.com/token")!)
        request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        var form = URLComponents()
        form.queryItems = ([("client_id", clientId)] + params.map { ($0.key, $0.value) }).map { URLQueryItem(name: $0.0, value: $0.1) }
        request.httpBody = form.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B").data(using: .utf8)
        let (data, response) = try await URLSession.shared.data(for: request)
        let body = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
        if body["error"] as? String == "invalid_grant" { throw TokenError.invalidGrant }
        guard (response as? HTTPURLResponse)?.statusCode == 200, let token = body["access_token"] as? String else {
            throw NSError(domain: "MusikeGoogle", code: 2, userInfo: [
                NSLocalizedDescriptionKey: body["error_description"] as? String ?? body["error"] as? String ?? "Google refused the sign-in",
            ])
        }
        let seconds = (body["expires_in"] as? NSNumber)?.doubleValue ?? 3600
        access = (token, Date().addingTimeInterval(seconds))
        if let refresh = body["refresh_token"] as? String { Self.saveRefresh(refresh) }
        return token
    }

    // MARK: - Keychain

    private static var keychainQuery: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: keychainService, kSecAttrAccount as String: keychainAccount]
    }

    private static func readRefresh() -> String? {
        var query = keychainQuery
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess, let data = item as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    private static func saveRefresh(_ token: String) {
        deleteRefresh()
        var query = keychainQuery
        query[kSecValueData as String] = Data(token.utf8)
        query[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
        SecItemAdd(query as CFDictionary, nil)
    }

    private static func deleteRefresh() {
        SecItemDelete(keychainQuery as CFDictionary)
    }

    private static func randomString(_ bytes: Int) -> String {
        var data = Data(count: bytes)
        _ = data.withUnsafeMutableBytes { SecRandomCopyBytes(kSecRandomDefault, bytes, $0.baseAddress!) }
        return data.base64URL
    }
}

private extension Data {
    var base64URL: String {
        base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }
}
