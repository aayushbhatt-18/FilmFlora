import { detectBeats, reduceForAnalysis, type BeatResult } from '@engine/audio/analysis'
import { encodeWav, renderSound } from '@engine/audio/synth'

/** Long audio computations off the UI thread: finding beats, synthesising library sounds. */

export type AudioJob =
  | { type: 'beats'; url: string; channels: number; frames: number; rate: number }
  | { type: 'synth'; name: string; category: string; seconds: number }
export type AudioJobResult = { ok: true; result: BeatResult | ArrayBuffer } | { ok: false; error: string }

const ctx = self as unknown as { onmessage: (e: MessageEvent<AudioJob>) => void; postMessage(m: AudioJobResult, transfer?: Transferable[]): void }

async function beats(job: Extract<AudioJob, { type: 'beats' }>): Promise<BeatResult> {
  const FACTOR = 4
  const out = new Float32Array(Math.floor(job.frames / FACTOR))
  // A minute at a time, so a long song never sits in memory uncompressed.
  const step = 60 * job.rate
  for (let at = 0; at < job.frames; at += step) {
    const n = Math.min(step, job.frames - at)
    const b = job.channels * 2
    const res = await fetch(job.url, { headers: { Range: `bytes=${at * b}-${(at + n) * b - 1}` } })
    if (!res.ok) throw new Error(`The sound could not be read (${res.status})`)
    const buf = await res.arrayBuffer()
    const part = reduceForAnalysis(new Int16Array(buf, 0, Math.floor(buf.byteLength / 2)), job.channels, FACTOR)
    out.set(part.subarray(0, out.length - at / FACTOR), at / FACTOR)
  }
  return detectBeats(out, job.rate / FACTOR)
}

ctx.onmessage = (e) => {
  const job = e.data
  const work: Promise<BeatResult | ArrayBuffer> = job.type === 'beats' ? beats(job) : Promise.resolve().then(() => encodeWav(renderSound(job.name, job.category, job.seconds), 48000))
  work.then(
    (result) => ctx.postMessage({ ok: true, result }, result instanceof ArrayBuffer ? [result] : []),
    (err: Error) => ctx.postMessage({ ok: false, error: err.message })
  )
}
