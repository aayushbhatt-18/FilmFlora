import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import type { AudioVariantSpec, ConformedAudio } from '@shared/media'
import { AbortError, ProcessError, run } from './process'

/**
 * Processed copies of a file's conformed audio: denoised and/or pitch-shifted.
 * A variant always keeps the original's timing sample for sample, so clips
 * switch to it without any other change, in the preview and in the export.
 */

const RATE = 48000

export const variantFile = (v: AudioVariantSpec): string => {
  // Cache file names are letters only (see protocol.ts): encode the numbers as letters.
  const letters = (n: number) => [...String(Math.round(n * 100))].map((d) => (d === '-' ? 'm' : String.fromCharCode(97 + Number(d)))).join('')
  return `variant${v.denoise > 0 ? `xd${letters(v.denoise)}` : ''}${v.pitch ? `xp${letters(v.pitch)}` : ''}.pcm`
}

async function denoiseInWorker(workerPath: string | undefined, input: string, output: string, channels: number, strength: number, signal?: AbortSignal): Promise<void> {
  if (!workerPath) {
    // Tests run the same code inline.
    const { denoisePcm } = await import('./denoise')
    return denoisePcm(input, output, channels, strength, () => !!signal?.aborted)
  }
  return new Promise((resolve, reject) => {
    const worker = new Worker(workerPath, { workerData: { input, output, channels, strength } })
    const stop = () => {
      void worker.terminate()
      reject(new AbortError())
    }
    signal?.addEventListener('abort', stop, { once: true })
    const done = (fn: () => void) => {
      signal?.removeEventListener('abort', stop)
      fn()
    }
    worker.once('message', (m: { ok: boolean; error?: string }) => done(() => (m.ok ? resolve() : reject(new Error(m.error)))))
    worker.once('error', (e) => done(() => reject(e)))
  })
}

/**
 * Filters that shift pitch without changing the length, best first. FFmpeg's
 * macOS build has no Rubber Band, so there the sound is played faster or slower
 * and its tempo is put back. Both keep the timing; Rubber Band sounds cleaner.
 */
export function pitchFilters(semitones: number): string[] {
  const ratio = Math.pow(2, semitones / 12)
  // One atempo step sounds best between half and double speed.
  const steps = Math.max(1, Math.ceil(Math.abs(semitones) / 12))
  const tempo = Array.from({ length: steps }, () => `atempo=${Math.pow(ratio, -1 / steps).toFixed(8)}`).join(',')
  return [`rubberband=pitch=${ratio.toFixed(6)}:pitchq=quality:channels=together`, `asetrate=${Math.round(RATE * ratio)},aresample=${RATE},${tempo}`]
}

export async function pitchShift(ffmpeg: string, input: string, output: string, channels: number, semitones: number, frames: number, signal?: AbortSignal, filters = pitchFilters(semitones)): Promise<void> {
  const [filter, ...others] = filters
  try {
    // Pad the end so the tail isn't lost, then cut to exactly the original length.
    // prettier-ignore
    await run(ffmpeg, [
      '-v', 'error', '-y', '-f', 's16le', '-ar', String(RATE), '-ac', String(channels), '-i', input,
      '-af', `apad=pad_len=${RATE},${filter},atrim=end_sample=${frames}`,
      '-f', 's16le', '-ac', String(channels), '-ar', String(RATE), output
    ], { signal })
  } catch (e) {
    if (!others.length || !(e instanceof ProcessError && /No such filter/i.test(e.stderr))) throw e
    await pitchShift(ffmpeg, input, output, channels, semitones, frames, signal, others)
  }
}

export async function createVariant(opts: {
  ffmpeg: string
  dir: string
  source: { channels: number; frames: number }
  spec: AudioVariantSpec
  worker?: string
  url: (file: string) => string
  signal?: AbortSignal
}): Promise<ConformedAudio> {
  const { dir, source, spec, signal } = opts
  const file = variantFile(spec)
  const out = join(dir, file)
  const result: ConformedAudio = { url: opts.url(file), sampleRate: RATE, channels: source.channels, frames: source.frames }
  const meta = out.replace(/\.pcm$/, '.json')
  try {
    await readFile(meta)
    if ((await stat(out)).size > 0) return result
  } catch {
    // not made yet
  }
  await mkdir(dir, { recursive: true })
  const tmpA = `${out}.a.part`
  const tmpB = `${out}.b.part`
  try {
    let cur = join(dir, 'audio.pcm')
    if (spec.denoise > 0) {
      await denoiseInWorker(opts.worker, cur, tmpA, source.channels, Math.min(1, spec.denoise / 100), signal)
      cur = tmpA
    }
    if (spec.pitch) {
      await pitchShift(opts.ffmpeg, cur, tmpB, source.channels, spec.pitch, source.frames, signal)
      cur = tmpB
    }
    result.frames = Math.min(source.frames, Math.floor((await stat(cur)).size / (2 * source.channels)))
    await rename(cur, out)
    await writeFile(meta, '{}')
    return result
  } finally {
    await rm(tmpA, { force: true })
    await rm(tmpB, { force: true })
  }
}
