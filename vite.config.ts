// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - TanStack devtools (dev-only, first), tanstackStart, viteReact, tailwindcss, tsConfigPaths,
//     nitro (build-only using cloudflare as a default target), VITE_* env injection, @ path alias,
//     React/TanStack dedupe, error logger plugins, and sandbox detection (port/host/strictPort).
// You can pass additional config via defineConfig({ vite: { ... }, etc... }) if needed.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  vite: { plugins: [VitePWA({
    strategies: "generateSW", outDir: "dist/client", filename: "sw.js",
    injectRegister: null, registerType: "autoUpdate", manifest: false,
    devOptions: { enabled: false },
    workbox: {
      navigateFallback: null, maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
      globPatterns: ["**/*.{js,css,woff,woff2}"],
      runtimeCaching: [
        { urlPattern: ({ request, url }) => request.mode === "navigate" && !url.pathname.startsWith("/~oauth"), handler: "NetworkFirst", options: { networkTimeoutSeconds: 4 } },
        { urlPattern: ({ url, sameOrigin }) => sameOrigin && /\/assets\/.*[.-][a-zA-Z0-9_-]{8,}\.(js|css|woff2?)$/.test(url.pathname), handler: "CacheFirst", options: { cacheName: "beston-hashed-assets" } },
        { urlPattern: /^https:\/\/fonts\.(googleapis|gstatic)\.com\//, handler: "StaleWhileRevalidate", options: { cacheName: "beston-fonts" } },
      ],
    },
  })] },
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    // nitro/vite builds from this
    server: { entry: "server" },
  },
});
