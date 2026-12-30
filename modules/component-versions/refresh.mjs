// Build-time asset generation only. The running app does not write files.
import { writeFile, rename } from 'node:fs/promises'
import { feeds, fetchComponent } from './client/feeds.js'

const components = await Promise.all(feeds.map(fetchComponent))
const snapshot = { updatedAt: new Date().toISOString(), components }
const target = new URL('./client/history.json', import.meta.url)
const temporary = new URL(`./client/history.${process.pid}.tmp`, import.meta.url)
await writeFile(temporary, JSON.stringify(snapshot, null, 2) + '\n')
await rename(temporary, target)
for (const { name, releases } of components) {
  const latest = releases.find(r => r.kind === 'Stable')
  console.log(name, releases.length, latest.version, latest.date, latest.url)
}
