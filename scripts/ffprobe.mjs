/**
 * Puts FFprobe next to the FFmpeg that `ffmpeg-static` downloads. Both come from
 * the same release, so one list of sources (FFMPEG-SOURCES.md) covers both.
 * Runs after every `npm install`.
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { gunzipSync } from 'node:zlib'

const RELEASE = 'b6.1.1'
/** SHA-256 of the unpacked programs. */
const SUMS = {
  'darwin-arm64': 'bb2db6f5d8cef919da12fbf592119a987202a8c060a886f3cab091f9cab90b64',
  'darwin-x64': 'fa3add0ce901f7241abe0dfc0155d958fc834aca3f8ce61f87cc712ae669c1e0',
  'linux-arm': 'e61ef24870ddc3b80aa8b435512a545bd889e4ed4c2fc7c885f7d3dabad2a53f',
  'linux-arm64': 'd17ae9b4c297d48e2521ba14e417bb0537c6ff77c584cdbcd6bb0d8d0307a2e8',
  'linux-ia32': 'a13b4cce0a4b9bd6714672e4df81076ec06f4c295d798162d48e3de68c781d6d',
  'linux-x64': '4f231a1960d83e403d08f7971e271707bec278a9ae18e21b8b5b03186668450d',
  'win32-x64': '3a7e2dc003dc2cd1472827e4c7c4f056ae1ae0ae7c5bbc580c99b49827351ba4'
}

const platform = `${process.platform}-${process.arch}`
const sum = SUMS[platform]
const file = join(dirname(createRequire(import.meta.url).resolve('ffmpeg-static')), process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe')
const matches = (data) => createHash('sha256').update(data).digest('hex') === sum

if (!sum) {
  console.warn(`There is no FFprobe for ${platform}; set FILMFLORA_FFPROBE to your own.`)
} else if (!existsSync(file) || !matches(readFileSync(file))) {
  const url = `https://github.com/eugeneware/ffmpeg-static/releases/download/${RELEASE}/ffprobe-${platform}.gz`
  let data
  for (let left = 2; !data; left--) {
    try {
      const response = await fetch(url)
      if (!response.ok) throw new Error(`${url} answered ${response.status}`)
      data = gunzipSync(Buffer.from(await response.arrayBuffer()))
    } catch (error) {
      if (!left) throw error
    }
  }
  if (!matches(data)) throw new Error(`${url} is not the expected file`)
  writeFileSync(`${file}.part`, data, { mode: 0o755 })
  renameSync(`${file}.part`, file)
  console.log(`FFprobe for ${platform} is ready.`)
}
