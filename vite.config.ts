import { defineConfig } from "vite";

export default defineConfig(({ command }) => ({
  // Relative asset paths, so the same build works at a domain root or under a GitHub Pages
  // project path like /queuepeek/ without knowing the repository name.
  base: command === "build" ? "./" : "/",
  build: {
    target: "es2022",
    sourcemap: true,
  },
}));
