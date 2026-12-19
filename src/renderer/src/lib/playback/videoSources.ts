import type { Clip, MediaAsset } from '@shared/project'
import { frameCenter, sourceTimeAt } from '@engine/playback'
import { speedAt } from '@engine/speed'

/**
 * Video decoding for the preview.
 *
 * Every visible video clip gets its own muted, off-screen <video> element
 * (so the same file can appear twice at different times). Two modes:
 *
 *  - Seek mode (paused, scrubbing, reverse, extreme speeds): the element is
 *    paused and seeked to the *centre* of the exact source frame, so stills
 *    are frame-accurate.
 *  - Play mode (forward playback at 1/16×–16× effective speed): the element
 *    plays natively and is slaved to the transport's audio clock — small drift
 *    is corrected by nudging playbackRate (up to ±25 %), large drift by
 *    re-seeking a little ahead. The timestamp of each frame the element
 *    produces (requestVideoFrameCallback) is compared with the audio clock at
 *    the moment the preview will show it: that difference is the A/V drift
 *    the viewer sees, and it is what the statistics record.
 *
 * Clips about to start are pre-rolled (created and seeked to their first
 * frame while paused) so cuts are seamless. Elements are pooled (LRU) and
 * fully released on eviction so decoders and memory go back to the system.
 */

interface Entry {
  el: HTMLVideoElement
  mediaId: string
  /** Pool key (the clip id). */
  mediaKey: string
  url: string
  fps: number | undefined
  ready: boolean
  failed: boolean
  /** Latest time requested while a seek was in flight. */
  pending: number | null
  lastUse: number
  /** Bumped every time a new frame is presented; the GPU uploads only on change. */
  serial: number
  mode: 'seek' | 'play'
  /** Timestamp (source seconds) of the newest frame the element has produced (requestVideoFrameCallback). */
  lastMediaTime: number
  /** performance.now() when that frame arrived. */
  lastMediaAt: number
  /** Serial of the last frame counted in the drift statistics. */
  measuredSerial: number
  /** performance.now() of a play() call ahead of the clock, until its first frame is measured. */
  playCalledAt: number
  /** performance.now() when play mode was entered. */
  startedAt: number
  /** Drift of the first few frames after a start (calibrates startLatency). */
  startSamples: number
  startError: number
}

/**
 * How long a paused, seeked element takes from play() until frames flow.
 * Decoders are started this much before the audio clock so picture and sound
 * begin together. Calibrated by how far off the first frames turn out to be.
 */
let startLatency = 0.1
/** The transport leaves at least this much time between Play and the first sound. */
export const decoderLead = (): number => startLatency

const MAX_ELEMENTS = 8
/** Drift above which play mode re-seeks instead of nudging the rate. */
const RESYNC = 0.25
const pool = new Map<string, Entry>()

type Listener = () => void
let onFrame: Listener = () => undefined
let onDecodeError: (mediaId: string, message: string) => void = () => undefined

/** Registers callbacks: redraw when a new frame is ready; report media Chromium can't decode. */
export function configureVideoSources(opts: { onFrame: Listener; onDecodeError: (mediaId: string, message: string) => void }): void {
  onFrame = opts.onFrame
  onDecodeError = opts.onDecodeError
}

/** The URL the preview should decode: the proxy when one is ready (and allowed), else the original. */
export function previewUrl(asset: MediaAsset, useProxies: boolean): string | undefined {
  if (useProxies && asset.proxy?.status === 'done' && asset.proxy.url) return asset.proxy.url
  return asset.url
}

// ------------------------------------------------------------ drift statistics

const DRIFT_SAMPLES = 600
const drift: number[] = []
let presented = 0

function recordDrift(seconds: number): void {
  drift.push(seconds)
  if (drift.length > DRIFT_SAMPLES) drift.shift()
}

export function videoStats(): { presented: number; driftMs: { p50: number; p95: number; max: number; samples: number }; recentDriftMs: number[]; firstDriftMs: number[] } {
  const abs = drift.map((d) => Math.abs(d) * 1000).sort((a, b) => a - b)
  const q = (p: number) => (abs.length ? abs[Math.min(abs.length - 1, Math.floor(abs.length * p))] : 0)
  return {
    presented,
    driftMs: { p50: q(0.5), p95: q(0.95), max: abs.length ? abs[abs.length - 1] : 0, samples: abs.length },
    recentDriftMs: drift.slice(-12).map((d) => Math.round(d * 1000)),
    firstDriftMs: drift.slice(0, 16).map((d) => Math.round(d * 1000))
  }
}

export function resetVideoStats(): void {
  drift.length = 0
  presented = 0
}

// ------------------------------------------------------------ pool

function release(entry: Entry): void {
  entry.el.pause()
  entry.el.removeAttribute('src')
  entry.el.load() // drops the decoder and buffered data
}

function watchFrames(entry: Entry): void {
  const el = entry.el
  if (!('requestVideoFrameCallback' in el)) return
  const cb = (_now: number, meta: VideoFrameCallbackMetadata) => {
    if (pool.get(entry.mediaKey) !== entry) return // released
    entry.serial++
    entry.lastMediaTime = meta.mediaTime
    entry.lastMediaAt = performance.now()
    onFrame()
    el.requestVideoFrameCallback(cb)
  }
  el.requestVideoFrameCallback(cb)
}

function create(key: string, asset: MediaAsset, url: string): Entry {
  const el = document.createElement('video')
  el.muted = true
  el.preload = 'auto'
  el.playsInline = true
  el.crossOrigin = 'anonymous'
  el.disablePictureInPicture = true
  const entry: Entry = {
    el,
    mediaId: asset.id,
    mediaKey: key,
    url,
    fps: asset.fps,
    ready: false,
    failed: false,
    pending: null,
    lastUse: performance.now(),
    serial: 0,
    mode: 'seek',
    lastMediaTime: -1,
    lastMediaAt: 0,
    measuredSerial: -1,
    playCalledAt: 0,
    startedAt: 0,
    startSamples: 0,
    startError: 0
  }
  el.addEventListener('loadeddata', () => {
    entry.ready = true
    entry.serial++
    onFrame()
  })
  el.addEventListener('seeked', () => {
    if (entry.pending !== null && Math.abs(entry.pending - el.currentTime) > 0.001) {
      const next = entry.pending
      entry.pending = null
      el.currentTime = next
    } else {
      entry.pending = null
    }
    entry.serial++
    onFrame()
  })
  el.addEventListener('error', () => {
    entry.failed = true
    const code = el.error?.code
    onDecodeError(asset.id, code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED ? 'format not playable in preview' : el.error?.message || 'decode error')
  })
  watchFrames(entry)
  el.src = url
  pool.set(key, entry)
  evict(key)
  return entry
}

function evict(keep: string): void {
  while (pool.size > MAX_ELEMENTS) {
    let oldestKey: string | null = null
    let oldest = Infinity
    for (const [k, e] of pool) {
      if (k !== keep && e.lastUse < oldest) {
        oldest = e.lastUse
        oldestKey = k
      }
    }
    if (!oldestKey) return
    release(pool.get(oldestKey)!)
    pool.delete(oldestKey)
  }
}

function entryFor(clip: Clip, asset: MediaAsset, useProxies: boolean): Entry | undefined {
  const url = previewUrl(asset, useProxies)
  if (!url || asset.type !== 'video') return undefined
  let entry = pool.get(clip.id)
  if (entry && (entry.url !== url || entry.mediaId !== asset.id)) {
    release(entry)
    pool.delete(clip.id)
    entry = undefined
  }
  entry ??= create(clip.id, asset, url)
  entry.lastUse = performance.now()
  return entry
}

function seekTo(entry: Entry, t: number): void {
  const el = entry.el
  if (el.seeking) entry.pending = t
  else if (Math.abs(el.currentTime - t) > 0.0005) el.currentTime = t
}

function clampToMedia(entry: Entry, asset: MediaAsset, t: number): number {
  const frame = 1 / (entry.fps || 30)
  return Math.max(0, Math.min(t, (entry.el.duration || asset.duration) - frame / 2))
}

export interface VideoFrameSource {
  el: HTMLVideoElement
  /** Changes whenever the element shows a different frame. */
  serial: number
  /** Source seconds of the frame it shows (known while playing). */
  time?: number
}

export interface FrameRequest {
  clip: Clip
  asset: MediaAsset
  /** Timeline time being drawn. */
  time: number
  useProxies: boolean
  /** Transport state: playing forward/backward at `rate` timeline seconds per second. */
  playing: boolean
  rate: number
  /** Seconds until the transport clock starts (audio audible); 0 once running. */
  untilStart: number
  /** Timeline seconds until this frame is on screen (one display refresh). */
  lead: number
}

/**
 * Returns the element to draw for a visible clip at `time`, driving it toward
 * that frame. Undefined while the first frame is not decoded yet or when the
 * file can't be decoded.
 */
export function videoFrameFor(req: FrameRequest): VideoFrameSource | undefined {
  const { clip, asset } = req
  const entry = entryFor(clip, asset, req.useProxies)
  if (!entry || entry.failed) return undefined
  const el = entry.el
  const local = req.time - clip.start
  const speed = speedAt(clip, local)
  const effective = speed * req.rate
  // At the end of the file (a transition running past the last frame) the last frame is held:
  // calling play() on an ended element would restart it from the beginning.
  const ended = !clip.reversed && sourceTimeAt(clip, local) >= (el.duration || asset.duration) - 1.5 / (entry.fps || 30)
  // A transition can bring a clip in before its file begins: the first frame is held until just before it is due.
  const waiting = !clip.reversed && sourceTimeAt(clip, local) < -startLatency * effective
  const canPlay = !ended && !waiting && req.playing && req.rate > 0 && !clip.reversed && clip.kind === 'video' && effective >= 0.0625 && effective <= 16

  // Start decoding a little before the clock so the first frames line up with the first sound.
  if (canPlay && entry.ready && req.untilStart <= startLatency) {
    // Before the clock starts the playhead stands still at the start frame, so the source time that
    // should be on screen when this frame is presented lies before it.
    const ahead = req.lead - req.untilStart * req.rate
    if (entry.mode !== 'play' || el.paused) {
      entry.mode = 'play'
      entry.startedAt = performance.now()
      entry.startSamples = 0
      el.playbackRate = effective
      // The element is normally parked on this very frame already: seeking now would only delay it.
      const expected = clampToMedia(entry, asset, sourceTimeAt(clip, local + Math.max(0, ahead)))
      if (Math.abs(el.currentTime - expected) > Math.max(1 / (entry.fps || 30), 0.05 * effective)) seekTo(entry, expected)
      // Only starts together with the clock say something about the latency.
      entry.playCalledAt = req.untilStart > 0 ? performance.now() : 0
      void el.play().catch(() => undefined)
    } else if (!el.seeking) {
      const fresh = performance.now() - entry.lastMediaAt < 250 && entry.lastMediaTime >= 0
      // Error of the frame we are about to draw: its middle against where the clock is.
      const shown = fresh ? entry.lastMediaTime + 0.5 / (entry.fps || 30) : el.currentTime
      const expected = clampToMedia(entry, asset, sourceTimeAt(clip, local) + ahead * speed)
      const d = shown - expected
      if (Math.abs(d) > RESYNC * Math.max(1, effective)) {
        // Too far off (stall, decode hiccup): jump slightly ahead to absorb the seek time.
        seekTo(entry, clampToMedia(entry, asset, expected + 0.1 * effective))
      } else {
        // Phase-locked loop: steer the playback rate so the frames converge on the clock.
        // It steers harder right after starting, when decoder start-up time still has to be made up.
        const settling = performance.now() - entry.startedAt < 600
        const limit = settling ? 0.6 : 0.25
        const corrected = !fresh && settling ? effective : effective * (1 - Math.max(-limit, Math.min(limit, (d / Math.max(1, effective)) * (settling ? 8 : 3))))
        if (Math.abs(el.playbackRate - corrected) > 0.002 * effective) el.playbackRate = corrected
        if (fresh && req.untilStart === 0 && entry.serial !== entry.measuredSerial) {
          entry.measuredSerial = entry.serial
          presented++
          if (entry.playCalledAt) {
            // The first frame after play() can be the parked one, with the real stall right after it:
            // go by the worst of the first few. Late → start earlier next time, and vice versa.
            // Being early counts only in the first two, as the steering soon hides it.
            const err = d / effective
            if (entry.startSamples === 0 || (err < entry.startError && (err < 0 || entry.startSamples < 2))) entry.startError = err
            if (++entry.startSamples === 4) {
              startLatency = Math.min(0.25, Math.max(0.02, startLatency - entry.startError * 0.8))
              entry.playCalledAt = 0
            }
          }
          recordDrift(d / effective) // in timeline (wall-clock) seconds: what the viewer perceives
        }
      }
    }
  } else {
    if (entry.mode === 'play' || !el.paused) {
      entry.mode = 'seek'
      el.pause()
      el.playbackRate = 1
    }
    if (entry.ready) seekTo(entry, clampToMedia(entry, asset, frameCenter(sourceTimeAt(clip, local), entry.fps)))
  }
  if (!entry.ready || el.videoWidth === 0) return undefined
  return { el, serial: entry.serial, time: entry.mode === 'play' && entry.lastMediaTime >= 0 ? entry.lastMediaTime : undefined }
}

/** Pre-rolls clips that start soon: creates their element and parks it on the first frame. */
export function prerollVideo(clip: Clip, asset: MediaAsset, useProxies: boolean): void {
  const entry = entryFor(clip, asset, useProxies)
  if (!entry || entry.failed || !entry.ready || entry.mode === 'play') return
  seekTo(entry, clampToMedia(entry, asset, frameCenter(sourceTimeAt(clip, 0), entry.fps)))
}

/** Pauses elements of clips that are no longer on screen (they stay pooled for reuse). */
export function parkInactive(active: Set<string>): void {
  for (const [key, e] of pool) {
    if (!active.has(key) && e.mode === 'play') {
      e.mode = 'seek'
      e.el.pause()
      e.el.playbackRate = 1
    }
  }
}

/** Releases decoders: for the given media ids, or all of them. */
export function releaseVideoSources(mediaIds?: string[]): void {
  const ids = mediaIds ? new Set(mediaIds) : null
  for (const [key, e] of pool) {
    if (!ids || ids.has(e.mediaId)) {
      release(e)
      pool.delete(key)
    }
  }
}

export const videoPoolSize = (): number => pool.size

/**
 * True when every decoder used in the last few frames has finished seeking and
 * shows its frame: the transport waits for this before starting the clock.
 */
export function videoSettled(): boolean {
  const recent = performance.now() - 150
  for (const e of pool.values()) {
    if (e.lastUse < recent || e.failed) continue
    if (!e.ready || e.el.seeking || e.pending !== null) return false
  }
  return true
}
