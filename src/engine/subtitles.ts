/** SubRip (.srt) and WebVTT (.vtt) subtitles: reading, writing and timing edits. Pure functions. */

export interface Cue {
  /** Seconds on the timeline. */
  start: number
  end: number
  text: string
  /** Start of each word in seconds relative to the cue, when known (automatic captions). */
  words?: number[]
}

const TIME = /(?:(\d{1,3}):)?(\d{1,2}):(\d{1,2})[.,](\d{1,3})/
const ARROW = new RegExp(`${TIME.source}\\s*-->\\s*${TIME.source}`)

const seconds = (h: string | undefined, m: string, s: string, ms: string): number => Number(h ?? 0) * 3600 + Number(m) * 60 + Number(s) + Number(ms.padEnd(3, '0')) / 1000

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&nbsp;': ' ', '&lrm;': '', '&rlm;': '' }
const plain = (s: string): string =>
  s
    .replace(/<[^<>]*>/g, '') // <i>, <font …>, <c.class>, <00:00:01.000>
    .replace(/\{\\[^{}]*\}/g, '') // {\an8} positioning
    .replace(/&(amp|lt|gt|nbsp|lrm|rlm);/g, (e) => ENTITIES[e])
    .trim()

/** Reads SRT or VTT text. Damaged blocks are skipped; throws if nothing usable is left. */
export function parseSubtitles(source: string): Cue[] {
  const lines = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n')
  const cues: Cue[] = []
  for (let i = 0; i < lines.length; i++) {
    const m = ARROW.exec(lines[i])
    if (!m) continue
    const start = seconds(m[1], m[2], m[3], m[4])
    const end = seconds(m[5], m[6], m[7], m[8])
    const text: string[] = []
    while (i + 1 < lines.length && lines[i + 1].trim() && !ARROW.test(lines[i + 1])) text.push(lines[++i])
    // A missing blank line leaves the next cue's number at the end of this one.
    if (i + 1 < lines.length && ARROW.test(lines[i + 1]) && /^\d+$/.test(text[text.length - 1]?.trim() ?? '')) text.pop()
    const clean = text.map(plain).filter(Boolean).join('\n')
    if (clean && end > start) cues.push({ start, end, text: clean })
  }
  if (cues.length === 0) throw new Error('No subtitles were found in this file')
  return cues.sort((a, b) => a.start - b.start)
}

/** hh:mm:ss,mmm */
export function srtTime(t: number, separator = ','): string {
  const ms = Math.max(0, Math.round(t * 1000))
  const pad = (n: number, w = 2) => String(n).padStart(w, '0')
  return `${pad(Math.floor(ms / 3_600_000))}:${pad(Math.floor(ms / 60_000) % 60)}:${pad(Math.floor(ms / 1000) % 60)}${separator}${pad(ms % 1000, 3)}`
}

/** Reads what a person types as a time: "1:02.5", "62.5", "00:01:02,500". Null if it isn't a time. */
export function parseTime(s: string): number | null {
  const parts = s.trim().replace(',', '.').split(':')
  if (parts.length > 3 || parts.some((p, i) => !(i === parts.length - 1 ? /^\d*\.?\d+$|^\d+\.$/ : /^\d+$/).test(p))) return null
  return parts.reduce((a, p) => a * 60 + Number(p), 0)
}

export function formatSrt(cues: readonly Cue[]): string {
  return cues.map((c, i) => `${i + 1}\n${srtTime(c.start)} --> ${srtTime(c.end)}\n${c.text.replace(/\n{2,}/g, '\n')}\n`).join('\n')
}

export function formatVtt(cues: readonly Cue[]): string {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  return `WEBVTT\n\n${cues.map((c) => `${srtTime(c.start, '.')} --> ${srtTime(c.end, '.')}\n${esc(c.text).replace(/\n{2,}/g, '\n')}\n`).join('\n')}`
}

/** Snaps cues to frames and trims overlaps so they fit one after another on a track; cues left without length are dropped. */
export function fitCues(cues: readonly Cue[], fps: number, offset = 0): Cue[] {
  const snap = (t: number) => Math.round((t + offset) * fps) / fps
  const sorted = cues.map((c) => ({ ...c, start: snap(c.start), end: snap(c.end) })).filter((c) => c.end > 0).sort((a, b) => a.start - b.start)
  return sorted
    .map((c, i) => ({ ...c, start: Math.max(0, c.start), end: Math.min(c.end, sorted[i + 1]?.start ?? Infinity) }))
    .filter((c) => c.end - c.start >= 1 / fps - 1e-6)
}

/** Groups timed words into readable captions: breaks at sentence ends, pauses and a maximum length. */
export function cuesFromWords(words: readonly { text: string; start: number; end: number }[], opts: { maxChars?: number; maxSeconds?: number; gap?: number } = {}): Cue[] {
  const { maxChars = 42, maxSeconds = 5, gap = 0.6 } = opts
  const cues: Cue[] = []
  let cur: { text: string; start: number; end: number }[] = []
  const flush = () => {
    if (cur.length === 0) return
    const start = cur[0].start
    cues.push({ start, end: Math.max(cur[cur.length - 1].end, start + 0.2), text: cur.map((w) => w.text.trim()).join(' '), words: cur.map((w) => Math.round((w.start - start) * 1000) / 1000) })
    cur = []
  }
  for (const w of words) {
    if (!w.text.trim()) continue
    const last = cur[cur.length - 1]
    if (last) {
      const length = cur.reduce((a, x) => a + x.text.trim().length + 1, 0) + w.text.trim().length
      if (w.start - last.end > gap || length > maxChars || w.end - cur[0].start > maxSeconds || /[.!?…。！？]["”’)]?$/.test(last.text.trim())) flush()
    }
    cur.push(w)
  }
  flush()
  return cues
}
