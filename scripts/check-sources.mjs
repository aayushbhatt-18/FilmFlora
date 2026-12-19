/** Checks every link in FFMPEG-SOURCES.md: it must answer, and an archive must start like one. Run `npm run sources`. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const text = readFileSync(join(import.meta.dirname, '../FFMPEG-SOURCES.md'), 'utf8')
const links = [...new Set(text.match(/https:\/\/[^\s|)`]+/g))]
const ARCHIVES = [
  [/\.gz$/, '1f8b'],
  [/\.xz$/, 'fd377a585a00'],
  [/\.bz2$/, '425a68'],
  [/\.zst$/, '28b52ffd']
]

async function problem(url) {
  for (let left = 2; ; left--) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(60_000) })
      if (!response.ok) return `answered ${response.status}`
      const reader = response.body.getReader()
      const start = Buffer.from((await reader.read()).value ?? [])
      await reader.cancel()
      const magic = ARCHIVES.find(([name]) => name.test(url))?.[1]
      return magic && !start.toString('hex').startsWith(magic) ? 'is not an archive' : null
    } catch (error) {
      if (!left) return String(error.cause ?? error)
    }
  }
}

let bad = 0
const queue = [...links]
await Promise.all(
  Array.from({ length: 6 }, async () => {
    for (let url; (url = queue.shift()); ) {
      const wrong = await problem(url)
      if (wrong) bad++
      console.log(wrong ? `FAILED  ${url}: ${wrong}` : `ok      ${url}`)
    }
  })
)
console.log(`${links.length - bad} of ${links.length} links work`)
process.exitCode = bad ? 1 : 0
