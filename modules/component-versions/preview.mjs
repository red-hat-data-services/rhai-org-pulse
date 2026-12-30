import { build } from 'vite'
import vue from '@vitejs/plugin-vue'
import { writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const entry = fileURLToPath(new URL('preview.js', import.meta.url))
const [{ output }] = await build({
  configFile: false,
  plugins: [vue()],
  define: { 'process.env.NODE_ENV': '"production"' },
  build: { write: false, lib: { entry, formats: ['iife'], name: 'Tracker' } },
})
const script = output.find(item => item.type === 'chunk').code
const css = output.find(item => item.fileName.endsWith('.css')).source
await writeFile(process.argv[2] || 'tracker.html', `<!doctype html><html lang="en">
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Upstream releases · Org Pulse</title>
<style>body{margin:0;background:#f6f8fb}${css}</style>
<div id="app"></div><script>${script.replaceAll('</script', '<\\/script')}</script></html>`)
