import { create } from 'zustand'
import type { Clip, MediaAsset } from '@shared/project'
import { Stabilizer, type CameraMotion, type Correction } from '@engine/motion/stabilize'
import { getBool, getNum } from '@engine/properties'
import { sourceLength } from '@engine/speed'
import { analyzeVideo, Canceled, ipcMessage } from '@renderer/features/tasks'

/** Camera motion of clips with Stabilization on: analysed on demand, kept per file and part. */

interface Entry {
  status: 'working' | 'ready' | 'failed'
  from: number
  to: number
  motion?: CameraMotion
  error?: string
}
/** By media id. */
export const useMotion = create<{ map: Record<string, Entry[]> }>()(() => ({ map: {} }))

const running = new Map<string, Promise<CameraMotion>>()

/** The part of the file a clip needs, in whole seconds so small trims don't analyse again. */
function partOf(clip: Clip, asset: MediaAsset): { from: number; to: number } {
  return { from: Math.max(0, Math.floor(clip.sourceIn) - 1), to: Math.min(asset.duration, Math.ceil(clip.sourceIn + sourceLength(clip)) + 1) }
}

const covering = (clip: Clip, asset: MediaAsset): Entry | undefined => {
  const end = Math.min(asset.duration, clip.sourceIn + sourceLength(clip))
  const all = (useMotion.getState().map[asset.id] ?? []).filter((e) => e.from <= clip.sourceIn + 1e-3 && e.to >= end - 1e-3)
  return all.find((e) => e.status === 'ready') ?? all.find((e) => e.status === 'working') ?? all[0]
}
export const motionState = covering

function request(clip: Clip, asset: MediaAsset): Promise<CameraMotion> {
  const { from, to } = partOf(clip, asset)
  const key = `${asset.id}|${from}|${to}`
  let p = running.get(key)
  if (!p) {
    const put = (e: Entry) => useMotion.setState((s) => ({ map: { ...s.map, [asset.id]: [...(s.map[asset.id] ?? []).filter((x) => x.from !== from || x.to !== to), e] } }))
    put({ status: 'working', from, to })
    p = analyzeVideo('Stabilizing', asset.id, { kind: 'motion', from, to }).then((r) => ({ fps: r.fps, first: r.first, data: r.data }))
    running.set(key, p)
    p.then(
      (motion) => put({ status: 'ready', from, to, motion }),
      (err: Error) => put({ status: 'failed', from, to, error: err instanceof Canceled ? 'It was canceled.' : ipcMessage(err) })
    ).finally(() => running.delete(key))
  }
  return p
}

export const retryStabilization = (clip: Clip, asset: MediaAsset): void => void request(clip, asset).catch(() => undefined)

const made = new WeakMap<CameraMotion, Map<string, Stabilizer>>()

function stabilizer(clip: Clip, asset: MediaAsset, motion: CameraMotion): Stabilizer {
  let byUse = made.get(motion)
  if (!byUse) made.set(motion, (byUse = new Map()))
  const level = getNum(clip, 'stabilizationLevel') / 100
  const to = clip.sourceIn + sourceLength(clip)
  const key = `${level}|${clip.sourceIn.toFixed(3)}|${to.toFixed(3)}`
  let s = byUse.get(key)
  if (!s) {
    if (byUse.size > 40) byUse.clear()
    s = new Stabilizer(motion, level, (asset.width ?? 16) / (asset.height ?? 9), clip.sourceIn, to)
    byUse.set(key, s)
  }
  return s
}

const timers = new Map<string, number>()

/** The steadying correction for the source frame at `time`; null while the footage is being analysed. */
export function stabilizationAt(clip: Clip, asset: MediaAsset, time: number, onReady?: () => void): Correction | null {
  if (!getBool(clip, 'stabilization') || !asset.url) return null
  const e = covering(clip, asset)
  if (e?.motion) return stabilizer(clip, asset, e.motion).at(time)
  if (!e && !timers.has(clip.id)) {
    // Wait a moment: the clip may still be being trimmed.
    timers.set(
      clip.id,
      window.setTimeout(() => {
        timers.delete(clip.id)
        if (!covering(clip, asset)) request(clip, asset).then(() => onReady?.(), () => undefined)
      }, 300)
    )
  }
  return null
}

/** Waits until a clip can be shown stabilized (export). */
export async function stabilizationReady(clip: Clip, asset: MediaAsset): Promise<void> {
  if (!getBool(clip, 'stabilization') || !asset.url || covering(clip, asset)?.motion) return
  await request(clip, asset)
}
