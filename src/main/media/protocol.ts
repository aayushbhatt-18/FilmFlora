import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { protocol } from 'electron'
import type { MediaPipeline } from './pipeline'
import { parseRange } from './range'

/**
 * `ffmedia://` serves media to the sandboxed renderer without giving it
 * file-system access:
 *
 *   ffmedia://media/<mediaId>       an imported original (only ids registered by an import)
 *   ffmedia://cache/<key>/<file>    a generated thumbnail / filmstrip / waveform / proxy
 *
 * Arbitrary paths can never be requested. Byte ranges are supported so
 * <video>/<audio> elements can seek.
 */

export const MEDIA_SCHEME = 'ffmedia'

/** Must run before app 'ready'. */
export function registerMediaScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: MEDIA_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }
  ])
}

const MIME: Record<string, string> = {
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', mkv: 'video/x-matroska', webm: 'video/webm', avi: 'video/x-msvideo',
  mp3: 'audio/mpeg', wav: 'audio/wav', aac: 'audio/aac', m4a: 'audio/mp4', flac: 'audio/flac', ogg: 'audio/ogg', opus: 'audio/ogg',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', svg: 'image/svg+xml', webp: 'image/webp', bmp: 'image/bmp',
  bin: 'application/octet-stream', json: 'application/json'
}

function mimeOf(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase() ?? ''
  return MIME[ext] ?? 'application/octet-stream'
}

async function serveFile(path: string, request: Request): Promise<Response> {
  let size: number
  try {
    const st = await stat(path)
    if (!st.isFile()) return new Response('Not found', { status: 404 })
    size = st.size
  } catch {
    return new Response('Not found', { status: 404 })
  }
  const headers: Record<string, string> = {
    'Content-Type': mimeOf(path),
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-cache',
    // Lets the preview canvas draw frames/images and still export snapshots (no tainting).
    'Access-Control-Allow-Origin': '*',
    // SVGs are served as images only; never let them run script.
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:"
  }
  const rangeHeader = request.headers.get('Range')
  const range = parseRange(rangeHeader, size)
  if (rangeHeader && !range) {
    return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${size}` } })
  }
  const { start, end } = range ?? { start: 0, end: Math.max(0, size - 1) }
  const body = size === 0 ? null : (Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream)
  return new Response(body, {
    status: range ? 206 : 200,
    headers: {
      ...headers,
      'Content-Length': String(size === 0 ? 0 : end - start + 1),
      ...(range ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {})
    }
  })
}

export function handleMediaProtocol(pipeline: MediaPipeline): void {
  protocol.handle(MEDIA_SCHEME, async (request) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405 })
    const url = new URL(request.url)
    const rest = decodeURIComponent(url.pathname.replace(/^\/+/, ''))
    if (url.hostname === 'media') {
      const path = pipeline.sourcePath(rest)
      return path ? serveFile(path, request) : new Response('Not found', { status: 404 })
    }
    if (url.hostname === 'cache') {
      // Only <24-hex key>/<simple file name> is accepted.
      if (!/^[a-f0-9]{24}\/[a-z]+\.(jpg|png|bin|mp4|pcm)$/.test(rest)) return new Response('Not found', { status: 404 })
      const path = pipeline.resolveCacheFile(rest)
      return path ? serveFile(path, request) : new Response('Not found', { status: 404 })
    }
    return new Response('Not found', { status: 404 })
  })
}
