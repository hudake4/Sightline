import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'

// The app's version (package.json), shown in the sidebar.
const { version } = JSON.parse(readFileSync(resolve(__dirname, 'package.json'), 'utf8')) as { version: string }

export default defineConfig({
  main: {
    // pg and pg-cursor (#64) are plain CommonJS packages read at run time like the others; node:sqlite is part of Node.
    build: { rollupOptions: { external: ['@duckdb/node-api', 'exceljs', 'pg', 'pg-cursor'] } }
  },
  preload: {},
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    plugins: [react()],
    define: { __APP_VERSION__: JSON.stringify(version) },
    build: { rollupOptions: { input: resolve(__dirname, 'src/renderer/index.html') } }
  }
})
