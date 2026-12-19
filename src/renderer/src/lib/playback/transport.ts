import { sequenceDuration } from '@engine/timeline'
import { snapToFrame } from '@engine/timecode'
import { useEditor } from '@renderer/store/editorStore'
import { audioEngine } from './audioEngine'
import { useVariants } from './audioVariants'
import { decoderLead, videoSettled } from './videoSources'
import { addTicker, holdLoop, invalidate } from './loop'

/**
 * Playback transport: owns the clock that moves the playhead.
 *
 * While playing, the playhead is derived from the AudioContext's *output*
 * clock (the sample leaving the speakers right now), so video frames are
 * chosen to match what is heard. If Web Audio is unavailable it falls back to
 * performance.now(). Edits, seeks, rate changes (J/K/L), the in/out range and
 * looping are all handled here; the store only says "playing" and "rate".
 */

/** Audio is scheduled at least this far ahead of the first heard sample. */
const LEAD = 0.08
/** Longest wait on Play for video decoders to settle on the start frame. */
const PREROLL_TIMEOUT = 400

interface Clock {
  kind: 'audio' | 'system'
  /** Clock reading (seconds) at which `timeline` is presented. */
  anchor: number
  timeline: number
  rate: number
}

let clock: Clock | null = null
/** Play was pressed and decoders are pre-rolling: the clock starts once they are ready. */
let arming: { from: number; rate: number; since: number } | null = null
let release: (() => void) | null = null
/** The playhead value the transport itself last wrote (anything else is a user seek). */
let written = -1

const sysNow = () => performance.now() / 1000

/** Timeline time being presented now (or at a performance.now() timestamp) while playing. */
export function timelineNow(perfMs?: number): number | null {
  if (!clock) return null
  const now = clock.kind === 'audio' ? (perfMs === undefined ? audioEngine.outputTime() : audioEngine.outputTimeAt(perfMs)) : perfMs === undefined ? sysNow() : perfMs / 1000
  return clock.timeline + Math.max(0, now - clock.anchor) * clock.rate
}

export function transportState(): { playing: boolean; rate: number; untilStart: number } {
  if (arming) return { playing: true, rate: arming.rate, untilStart: Infinity }
  if (!clock) return { playing: false, rate: 0, untilStart: 0 }
  const now = clock.kind === 'audio' ? audioEngine.outputTime() : sysNow()
  // Seconds until the first sample is heard (before that the picture holds the first frame).
  return { playing: true, rate: clock.rate, untilStart: Math.max(0, clock.anchor - now) }
}

function range(): { start: number; end: number } {
  const s = useEditor.getState()
  return { start: s.inPoint ?? 0, end: s.outPoint ?? sequenceDuration(s.sequence) }
}

/** Play from `from`: pre-roll decoders first (see tick), then start the clock. */
function arm(from: number, rate: number): void {
  clock = null
  audioEngine.stop()
  arming = { from, rate, since: performance.now() }
  release ??= holdLoop()
  written = from
}

function begin(from: number, rate: number): void {
  arming = null
  const s = useEditor.getState()
  const ctx = audioEngine.context()
  const audio = !!ctx && audioEngine.running
  const anchor = (audio ? ctx!.currentTime : sysNow()) + Math.max(LEAD, decoderLead() + 0.02)
  // Output latency: the audio clock reports what is *heard*; schedule at the context time.
  clock = { kind: audio ? 'audio' : 'system', anchor, timeline: from, rate }
  audioEngine.setVolume(s.muted ? 0 : s.volume)
  audioEngine.start({ seq: s.sequence, media: s.media, from, at: anchor, rate, end: range().end })
  release ??= holdLoop()
  written = from
}

function end(): void {
  arming = null
  if (!clock) {
    release?.()
    release = null
    return
  }
  clock = null
  audioEngine.stop()
  release?.()
  release = null
  // Park on a frame boundary so the paused picture, the timecode and frame stepping agree.
  const s = useEditor.getState()
  const snapped = snapToFrame(s.playhead, s.sequence.fps)
  if (Math.abs(snapped - s.playhead) > 1e-9) useEditor.setState({ playhead: snapped })
}

function tick(): void {
  if (arming) {
    // The preview painted at least one frame since Play; start once decoders are ready (or after a timeout).
    if (performance.now() - arming.since > 34 && (videoSettled() || performance.now() - arming.since > PREROLL_TIMEOUT)) begin(arming.from, arming.rate)
    // Keep painting: videoSettled() only looks at decoders the picture is using right now.
    else return invalidate()
  }
  if (!clock) return
  const s = useEditor.getState()
  const { start, end: stop } = range()
  let t = timelineNow()!
  if (clock.rate > 0 && t >= stop) {
    if (!s.loop) {
      written = stop
      useEditor.setState({ playhead: stop, playing: false, playRate: 1 })
      return
    }
    begin(start, clock.rate)
    t = start
  } else if (clock.rate < 0 && t <= start) {
    if (!s.loop) {
      written = start
      useEditor.setState({ playhead: start, playing: false, playRate: 1 })
      return
    }
    begin(stop, clock.rate)
    t = stop
  }
  audioEngine.schedule()
  written = t
  useEditor.setState({ playhead: t })
}

let started = false

/** Wires the transport to the store. Call once at startup. */
export function startTransport(): () => void {
  if (started) return () => undefined
  started = true
  const offTicker = addTicker(tick)
  const unsubscribe = useEditor.subscribe((s, prev) => {
    if (s.playing !== prev.playing || (s.playing && s.playRate !== prev.playRate)) {
      if (s.playing) arm(prev.playing ? (timelineNow() ?? s.playhead) : s.playhead, s.playRate)
      else end()
    } else if (s.playing && s.playhead !== written) {
      // A seek while playing (ruler click, scrub bar, J/K/L…): restart from there.
      arm(s.playhead, s.playRate)
    } else if (s.playing && (s.sequence !== prev.sequence || s.media !== prev.media || s.inPoint !== prev.inPoint || s.outPoint !== prev.outPoint)) {
      audioEngine.reschedule(s.sequence, s.media)
    }
    if (s.volume !== prev.volume || s.muted !== prev.muted) audioEngine.setVolume(s.muted ? 0 : s.volume)
    // Paused seeks: warm up the audio there so the next Play starts instantly.
    if (!s.playing && s.playhead !== prev.playhead) audioEngine.prefetch(s.sequence, s.media, s.playhead)
    invalidate()
  })
  // A processed sound became ready: switch to it.
  const offVariants = useVariants.subscribe(() => {
    const s = useEditor.getState()
    if (s.playing && clock) audioEngine.reschedule(s.sequence, s.media)
  })
  // Create the AudioContext early so the first Play doesn't pay for it.
  audioEngine.context()
  return () => {
    offTicker()
    unsubscribe()
    offVariants()
    end()
    started = false
  }
}
