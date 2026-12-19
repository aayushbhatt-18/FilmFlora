import { open } from 'node:fs/promises'
import createRnnoise from '@jitsi/rnnoise-wasm/dist/rnnoise-sync.js'

/**
 * Speech denoising with RNNoise (a small recurrent neural network, bundled as
 * WebAssembly: nothing to download, nothing leaves the computer). Works on
 * the conformed 48 kHz s16le PCM files, one network state per channel.
 */

interface RnnoiseModule {
  _malloc(bytes: number): number
  _free(ptr: number): void
  _rnnoise_create(model?: number): number
  _rnnoise_destroy(state: number): void
  _rnnoise_process_frame(state: number, out: number, input: number): number
  HEAPF32: Float32Array
}

/** Samples per network step (10 ms at 48 kHz). */
const FRAME = 480
/** RNNoise's overlap-add output runs one step behind its input. */
export const RNNOISE_DELAY = FRAME

/** Filters `input` into `output`. `strength` 0..1 blends from the original to the fully cleaned sound. */
export async function denoisePcm(input: string, output: string, channels: number, strength: number, aborted: () => boolean = () => false): Promise<void> {
  const m = createRnnoise() as unknown as RnnoiseModule
  const src = await open(input, 'r')
  const dst = await open(output, 'w')
  const states = Array.from({ length: channels }, () => m._rnnoise_create())
  const ptr = m._malloc(FRAME * 4)
  try {
    const total = Math.floor((await src.stat()).size / (2 * channels))
    const frameBytes = FRAME * channels * 2
    const steps = Math.ceil((total + RNNOISE_DELAY) / FRAME)
    const STEPS = 100 // 1 s per read
    // The previous step's dry sound, to line the original up with the delayed output.
    let dryPrev: Int16Array = new Int16Array(FRAME * channels)
    let written = 0
    for (let s = 0; s < steps; s += STEPS) {
      if (aborted()) throw new Error('Canceled')
      const n = Math.min(STEPS, steps - s)
      const bytes = Buffer.alloc(n * frameBytes) // zero-padded past the end
      await src.read(bytes, 0, bytes.length, s * frameBytes)
      const pcm = new Int16Array(bytes.buffer, bytes.byteOffset, n * FRAME * channels)
      const out = new Int16Array(n * FRAME * channels)
      for (let k = 0; k < n; k++) {
        const dry = pcm.subarray(k * FRAME * channels, (k + 1) * FRAME * channels)
        for (let c = 0; c < channels; c++) {
          const at = ptr >> 2
          // RNNoise expects samples in 16-bit range as floats.
          for (let i = 0; i < FRAME; i++) m.HEAPF32[at + i] = dry[i * channels + c]
          m._rnnoise_process_frame(states[c], ptr, ptr)
          for (let i = 0; i < FRAME; i++) {
            const v = m.HEAPF32[at + i] * strength + dryPrev[i * channels + c] * (1 - strength)
            out[(k * FRAME + i) * channels + c] = Math.max(-32768, Math.min(32767, Math.round(v)))
          }
        }
        dryPrev = dry
      }
      dryPrev = dryPrev.slice()
      // Drop the first (delay) step, and anything past the original length.
      const from = s === 0 ? RNNOISE_DELAY : 0
      const frames = Math.min(n * FRAME - from, total - written)
      if (frames > 0) {
        await dst.write(Buffer.from(out.buffer, from * channels * 2, frames * channels * 2))
        written += frames
      }
    }
  } finally {
    states.forEach((x) => m._rnnoise_destroy(x))
    m._free(ptr)
    await src.close()
    await dst.close()
  }
}
