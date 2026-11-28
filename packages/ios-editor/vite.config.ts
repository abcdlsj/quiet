import path from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

/**
 * Strips `crossorigin` attributes from built HTML tags so custom-scheme
 * WKWebView (`quiet-app://localhost/...`) never blocks module/CSS loading.
 */
function stripCrossOrigin(): Plugin {
  return {
    name: "strip-crossorigin",
    transformIndexHtml(html) {
      return html
        .replace(/\s+crossorigin(?:="[^"]*")?/g, "")
        .replace(/<script\s+type="module"\s+/g, "<script defer ");
    },
  };
}

export default defineConfig({
  plugins: [react(), stripCrossOrigin()],
  base: "./",
  build: {
    outDir: path.resolve(__dirname, "../../apps/ios/Quiet/Resources/EditorBundle"),
    emptyOutDir: true,
    target: "safari16",
    minify: "esbuild",
    sourcemap: false,
    assetsInlineLimit: 4096,
    cssCodeSplit: false,
    modulePreload: false,
    rollupOptions: {
      output: {
        format: "iife",
        entryFileNames: "assets/editor.js",
        assetFileNames: "assets/[name][extname]",
      },
    },
  },
});
