import { parentPort, workerData } from 'node:worker_threads'
import { denoisePcm } from './denoise'

/** Runs the denoiser off the main process's event loop. */
const { input, output, channels, strength } = workerData as { input: string; output: string; channels: number; strength: number }
denoisePcm(input, output, channels, strength).then(
  () => parentPort!.postMessage({ ok: true }),
  (err: Error) => parentPort!.postMessage({ ok: false, error: err.message })
)
