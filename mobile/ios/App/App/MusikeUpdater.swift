import Capacitor
import UIKit

/// FastMusike on the iPhone: Apple lets apps install only through stores, so an update is installed from the
/// computer (Sideloadly). This only opens the new version's page on GitHub, from Settings > Updates.
@objc(MusikeUpdater)
public class MusikeUpdater: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "MusikeUpdater"
    public let jsName = "MusikeUpdater"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "openInBrowser", returnType: CAPPluginReturnPromise),
    ]

    @objc func openInBrowser(_ call: CAPPluginCall) {
        guard let link = call.getString("url"), link.hasPrefix("https://github.com/"), let url = URL(string: link) else {
            call.reject("Invalid address")
            return
        }
        DispatchQueue.main.async {
            UIApplication.shared.open(url)
            call.resolve()
        }
    }
}
