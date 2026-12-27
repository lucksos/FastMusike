package app.musike.android;

import android.annotation.SuppressLint;
import android.os.Handler;
import android.os.Looper;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.json.JSONObject;

/**
 * YouTube's proof-of-origin token (web/src/native/potoken.ts). YouTube's BotGuard check only yields a real integrity
 * token when it runs on YouTube's own origin, in an ordinary browser: in the app's page (https://localhost) it gives
 * just a fallback that doesn't unlock streams. So a second, hidden web view is opened on www.youtube.com, presenting
 * itself as plain Chrome, and the minting script (web/src/native/inject/potMint.ts, sent by the page so it can be
 * updated without a new APK) runs there. The view is kept: later tokens are minted in it without loading anything.
 */
@CapacitorPlugin(name = "MusikePoToken")
public class MusikePoTokenPlugin extends Plugin {

    private static final String PAGE = "https://www.youtube.com/robots.txt";
    private static final long TIMEOUT_MS = 30_000;

    private final Handler main = new Handler(Looper.getMainLooper());
    private final Map<String, PluginCall> pending = new HashMap<>();
    private final List<Runnable> waiting = new ArrayList<>();
    private WebView web;
    private boolean ready;
    private int next;

    @PluginMethod
    public void mint(PluginCall call) {
        String binding = call.getString("binding");
        String script = call.getString("script");
        if (binding == null || script == null) {
            call.reject("Nothing to mint for");
            return;
        }
        main.post(() -> {
            try {
                start(script);
                String id = String.valueOf(++next);
                pending.put(id, call);
                main.postDelayed(() -> finish(id, null, "took too long"), TIMEOUT_MS);
                String q = JSONObject.quote(id);
                Runnable run = () -> web.evaluateJavascript(
                    "(function(){try{window.__fmMint(" + JSONObject.quote(binding) + ").then(function(t){FMBridge.done(" + q
                        + ",String(t))},function(e){FMBridge.fail(" + q + ",String(e&&e.message||e))})}catch(e){FMBridge.fail(" + q
                        + ",String(e&&e.message||e))}})()",
                    null
                );
                if (ready) run.run();
                else waiting.add(run);
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? "Could not open the check" : e.getMessage(), e);
            }
        });
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void start(String script) {
        if (web != null) return;
        ready = false;
        web = new WebView(getContext().getApplicationContext());
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        // Plain Chrome: without the marks of an in-app web view ("; wv", "Version/4.0").
        String agent = WebSettings.getDefaultUserAgent(getContext()).replace("; wv", "").replaceAll("Version/\\d+\\.\\d+ ", "");
        settings.setUserAgentString(agent);
        web.addJavascriptInterface(new Bridge(), "FMBridge");
        final WebView mine = web;
        web.setWebViewClient(new WebViewClient() {
            private boolean injected;

            @Override
            public void onPageFinished(WebView view, String url) {
                if (injected || mine != web || url == null || !url.startsWith("https://www.youtube.com/")) return;
                injected = true;
                view.evaluateJavascript(script, value -> {
                    if (mine != web) return;
                    ready = true;
                    List<Runnable> run = new ArrayList<>(waiting);
                    waiting.clear();
                    for (Runnable r : run) r.run();
                });
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (mine == web && request.isForMainFrame() && !ready) failAll("YouTube unreachable");
            }
        });
        web.loadUrl(PAGE);
    }

    /** Answers one call. A failure also drops the view, so the next try starts clean. */
    private void finish(String id, String token, String error) {
        PluginCall call = pending.remove(id);
        if (call == null) return;
        if (token != null && !token.isEmpty()) {
            JSObject out = new JSObject();
            out.put("token", token);
            call.resolve(out);
            return;
        }
        call.reject(error == null ? "No token" : error);
        failAll(error);
    }

    private void failAll(String error) {
        List<PluginCall> calls = new ArrayList<>(pending.values());
        pending.clear();
        waiting.clear();
        for (PluginCall c : calls) c.reject(error == null ? "No token" : error);
        if (web != null) {
            web.destroy();
            web = null;
        }
        ready = false;
    }

    private class Bridge {
        @JavascriptInterface
        public void done(String id, String token) {
            main.post(() -> finish(id, token, "empty token"));
        }

        @JavascriptInterface
        public void fail(String id, String message) {
            main.post(() -> finish(id, null, message));
        }
    }
}
