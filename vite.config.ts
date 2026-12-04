import { defineConfig } from "vite";
import { viteStaticCopy } from "vite-plugin-static-copy";

export default defineConfig({
  clearScreen: false,
  server: {
    host: "127.0.0.1",
    port: 1420,
    strictPort: true,
    watch: { ignored: ["**/src-tauri/**", "**/build/**"] },
  },
  build: { outDir: "build/frontend", target: ["es2022", "safari16.4"] },
  plugins: [
    viteStaticCopy({
      targets: ["LICENSE", "cmaps", "standard_fonts", "wasm", "iccs"].map(name => ({
        src: `node_modules/pdfjs-dist/${name}`,
        dest: "pdfjs",
      })),
    }),
  ],
});
