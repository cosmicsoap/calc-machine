import { defineConfig } from "vite";

// Configuration recommandée par Tauri : port fixe, console conservée pour les
// messages de Rust.
export default defineConfig({
  clearScreen: false,
  // Moteurs web de macOS 12, Windows 10 et Ubuntu 22.04.
  build: { target: ["es2022", "safari15"] },
  // Le moteur de calcul charge son fichier .wasm lui-même.
  optimizeDeps: { exclude: ["@ironcalc/wasm"] },
  server: {
    port: 1421,
    strictPort: true,
    watch: { ignored: ["**/src-tauri/**"] },
  },
});
