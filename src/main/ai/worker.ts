import type { AiJob, AiReply } from './host'
import { transcribe } from './speech'
import { findSubjects, makeMatte, objectMask } from './vision'

/**
 * The AI worker process. Native inference code runs here, so a crash or a
 * cancel (the process is simply ended) can never take the editor down.
 */

const send = (m: AiReply) => process.send?.(m)
let tail = Promise.resolve()

async function work(job: AiJob): Promise<unknown> {
  let last = 0
  const onProgress = (progress: number) => {
    const now = Date.now()
    if (now - last < 100) return
    last = now
    send({ id: job.id, progress })
  }
  switch (job.type) {
    case 'transcribe':
      return transcribe(job.ffmpeg, job.pcm, job.format, job.out, job.model, job.options, { onProgress })
    case 'matte':
      return makeMatte(job.source, job.spec, job.models, job.dir, { onProgress })
    case 'mask':
      return objectMask(job.source, job.model, job.at, job.points)
    case 'subjects':
      return findSubjects(job.source, job.model, job.from, job.to, job.rate, { onProgress })
  }
}

process.on('message', (job: AiJob) => {
  tail = tail.then(() =>
    work(job).then(
      (result) => void send({ id: job.id, done: true, result }),
      (err: Error) => void send({ id: job.id, error: err.message })
    )
  )
})
// The app is gone: nothing left to work for.
process.on('disconnect', () => process.exit(0))
