import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@quiet/design-tokens/tokens.css";
import "./styles/app.css";
import { App } from "./App";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
