import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

// Eigene App, veröffentlicht neben Budgetwerk unter …/Budgetwerk/aktenwerk/
export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  base: "./",
  build: { outDir: "../dist/aktenwerk", emptyOutDir: true },
  resolve: { alias: { "pdfkit/js/pdfkit.standalone.js": fileURLToPath(new URL("../node_modules/pdfkit/js/pdfkit.standalone.js", import.meta.url)) } },
  plugins: [
    react(),
    VitePWA({
      registerType: "autoUpdate",
      injectRegister: "auto",
      manifest: {
        id: "aktenwerk", name: "Aktenwerk", short_name: "Aktenwerk", description: "Dokumente scannen, sortieren und aufbewahren", lang: "de",
        display: "standalone", orientation: "portrait", start_url: "./", scope: "./", background_color: "#121212", theme_color: "#121212",
        icons: [
          { src: "icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      workbox: {
        globPatterns: ["**/*.{js,css,html,png,webmanifest,woff2}"],
        globIgnores: ["**/*vietnamese*"],
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        navigateFallback: "index.html",
      },
    }),
  ],
});
