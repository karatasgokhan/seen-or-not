import { defineConfig } from "vite";

export default defineConfig({
  // Relative paths, so the build also works in a subfolder such as GitHub Pages.
  base: "./",
  // The page and the Python server share one origin during development.
  server: { proxy: { "/api": "http://127.0.0.1:8000" } },
});
