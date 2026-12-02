import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import { MotionConfig } from "motion/react";
import { StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import { registerSW } from "virtual:pwa-register";
import App from "./App";
import { desktop } from "./lib/desktop";
import { useLite } from "./stores/appearance";
import "./styles.css";
import "./tv/tv.css";
import { installTvMode } from "./tv/tvMode";

// The desktop app ships its files locally; a service worker would only risk serving an old version after updates.
if (!desktop) registerSW({ immediate: true });

// Android TV: spatial D-pad navigation + 10-foot styling (no-op elsewhere).
installTvMode();

/**
 * Light mode: sheets, dialogs and menus fade instead of sliding. Motion moves x/y frame by frame on the main thread,
 * which stutters on a weak phone while the new screen is still being built; opacity is left to the compositor.
 */
function Motion({ children }: { children: ReactNode }) {
  const lite = useLite();
  return <MotionConfig reducedMotion={lite ? "always" : "user"}>{children}</MotionConfig>;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Motion>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </Motion>
  </StrictMode>,
);
