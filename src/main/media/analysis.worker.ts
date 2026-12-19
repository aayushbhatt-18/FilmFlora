import { parentPort, workerData } from 'node:worker_threads'
import { analyze, type AnalysisJob } from './analysis'

/** Runs one analysis off the main process's event loop. A message from the parent cancels it. */
const abort = new AbortController()
parentPort!.on('message', () => abort.abort())
let last = 0
analyze(workerData as AnalysisJob, {
  signal: abort.signal,
  onProgress: (progress) => {
    const now = Date.now()
    if (now - last < 100) return
    last = now
    parentPort!.postMessage({ progress })
  }
}).then(
  (result) => {
    parentPort!.postMessage({ result }, [result.data.buffer as ArrayBuffer])
    parentPort!.close()
  },
  (err: Error) => {
    parentPort!.postMessage({ error: err.message })
    parentPort!.close()
  }
)
