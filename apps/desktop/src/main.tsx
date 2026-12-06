import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@quiet/design-tokens/tokens.css";
import "@quiet/editor-canvas/styles.css";
import "./styles/app.css";
import { App } from "./App";
import { applyTypography, loadTypography } from "./settings/typography";
import { detectPlatform } from "./utils/platform";

// Mark the host OS before first paint so platform-specific titlebar chrome adjusts cleanly.
document.documentElement.dataset.platform = detectPlatform();

// Apply persisted typography before first paint so text never reflows on startup.
applyTypography(loadTypography());

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
