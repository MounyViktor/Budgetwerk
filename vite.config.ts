import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // Relative Pfade: Die App läuft so auch in einem Unterordner, z. B. bei GitHub Pages.
  base: "./",
  resolve: {
    alias: {
      // Für Teilewerk (Rechnungen/Vorlagen als PDF): Browser-Build von pdfkit mit eingebauten Schriften.
      "pdfkit/js/pdfkit.standalone.js": fileURLToPath(new URL("./node_modules/pdfkit/js/pdfkit.standalone.js", import.meta.url)),
    },
  },
  plugins: [
    react(),
    VitePWA({
      registerType: "autoUpdate",
      injectRegister: "auto",
      includeAssets: ["apple-touch-icon.png", "icon-192.png", "icon-512.png", "banks/*", "logo-rund.png", "form-logo.png", "teilewerk-logo.png"],
      manifest: {
        name: "Budgetwerk",
        short_name: "Budgetwerk",
        description: "Budget planen, sparen und Bargeld im Blick behalten – offline auf dem iPhone",
        lang: "de",
        display: "standalone",
        orientation: "portrait",
        start_url: "./",
        scope: "./",
        background_color: "#121212",
        theme_color: "#121212",
        icons: [
          { src: "icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      workbox: {
        globPatterns: ["**/*.{js,css,html,png,svg,webmanifest,woff2}"],
        globIgnores: ["**/*vietnamese*"],
        // Die PDF-Bibliothek von Teilewerk ist groß und muss trotzdem offline da sein.
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        navigateFallback: "index.html",
        // Aktenwerk liegt daneben im Unterordner und hat einen eigenen Service Worker.
        navigateFallbackDenylist: [/\/aktenwerk(\/|$)/],
        // Erinnerungen (Push) – eigene kleine Datei in public/
        importScripts: ["push-sw.js"],
      },
    }),
  ],
  test: {
    environment: "node",
    setupFiles: ["./test/setup.ts"],
    include: ["test/**/*.test.ts"],
  },
});
