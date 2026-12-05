import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

export default defineConfig(({ mode }) => ({
  base: './',
  plugins: [tailwindcss()],
  build: mode === 'pages' ? { assetsInlineLimit: 10_000_000 } : undefined,
}))
