import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: { watch: { ignored: ['**/src-tauri/**', '**/.build/**', '**/dist/**'] } },
  build: { outDir: '.build/web', emptyOutDir: true, target: ['safari17', 'chrome109'] },
})
