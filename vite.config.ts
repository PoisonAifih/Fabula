import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// base './' + HashRouter works for both GitHub Pages (/Fabula/) and Tauri.
export default defineConfig({
  base: './',
  plugins: [react()],
  clearScreen: false,
  server: { port: 5173, strictPort: true },
  worker: {
    format: 'es',
  },
})
