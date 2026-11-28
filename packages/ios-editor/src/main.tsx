import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@quiet/design-tokens/tokens.css";
import "@quiet/editor-canvas/styles.css";
import "./mobile.css";
import { MobileEditorApp } from "./MobileEditorApp";

window.addEventListener("error", (evt) => {
  window.webkit?.messageHandlers?.quietBridge?.postMessage({
    type: "jsError",
    message: evt.message || String(evt.error || "unknown error"),
  });
});

window.addEventListener("unhandledrejection", (evt) => {
  window.webkit?.messageHandlers?.quietBridge?.postMessage({
    type: "jsError",
    message: String(evt.reason || "unhandled rejection"),
  });
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <MobileEditorApp />
  </StrictMode>
);
