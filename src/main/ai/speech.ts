import { readFile } from 'node:fs/promises'
import { availableParallelism } from 'node:os'
import type { SpokenWord, Transcript, TranscribeOptions } from '@shared/ai'
import { run } from '../media/process'
import type { Hooks } from './vision'

/** Speech recognition with whisper.cpp. Runs in the AI worker process. */

const RATE = 16000

/** Whisper's timed pieces become words: words start with a space; punctuation and word parts don't. */
export function joinWords(segments: readonly { text: string; t0: number; t1: number }[]): SpokenWord[] {
  const words: SpokenWord[] = []
  // Languages written without spaces: every piece is its own word.
  const spaced = segments.filter((s) => /^\s/.test(s.text)).length > segments.length * 0.2
  for (const s of segments) {
    const text = s.text.trim()
    // Descriptions of sounds such as [Music] or (applause) are not speech.
    if (!text || /^[[(♪*]/.test(text) || /[\])♪*]$/.test(text)) continue
    const last = words[words.length - 1]
    const end = Math.max(s.t0, s.t1) / 1000
    const punct = /^[\p{P}\p{S}]+$/u.test(text)
    if (last && (punct || (spaced && !/^\s/.test(s.text)))) {
      last.text += text
      if (!punct) last.end = end
    } else words.push({ text, start: s.t0 / 1000, end })
  }
  return words.filter((w) => /[\p{L}\p{N}]/u.test(w.text))
}

/** Transcribes raw audio (`format` describes it to FFmpeg). `out` is a temporary file the caller removes. */
export async function transcribe(ffmpeg: string, pcm: string, format: readonly string[], out: string, model: string, o: TranscribeOptions, hooks: Hooks = {}): Promise<Transcript> {
  await run(ffmpeg, ['-v', 'error', '-nostdin', '-y', ...format, '-i', pcm, '-ar', String(RATE), '-ac', '1', '-f', 's16le', out], { signal: hooks.signal })
  const bytes = await readFile(out)
  const { initWhisper } = await import('@fugood/whisper.node')
  const ctx = await initWhisper({ filePath: model, useGpu: false })
  try {
    const job = ctx.transcribeData(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) as ArrayBuffer, {
      language: o.language,
      translate: o.translate,
      maxLen: 1,
      tokenTimestamps: true,
      maxThreads: Math.max(2, Math.min(8, Math.floor(availableParallelism() / 2))),
      onProgress: (p) => hooks.onProgress?.(p / 100)
    })
    hooks.signal?.addEventListener('abort', () => void job.stop())
    const r = await job.promise
    if (r.isAborted) throw new Error('Canceled')
    return { language: r.language ?? o.language, words: joinWords(r.segments) }
  } finally {
    await ctx.release()
  }
}
