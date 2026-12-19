import { useEffect, useMemo, useRef, useState } from 'react'
import { suggestThreshold, type BeatResult } from '@engine/audio/analysis'
import type { Span } from '@engine/audio/mix'
import { sourceTimeAt } from '@engine/playback'
import type { Clip, MediaAsset } from '@shared/project'
import { beatsOf, clearBeats, cutPauses, everyNth, markBeats, soundClip, spokenSpans, syncTarget, syncToBeats, toTimeline } from '@renderer/features/audio'
import { loadPeaks } from '@renderer/lib/media'
import { useEditor } from '@renderer/store/editorStore'
import { Button, FieldRow, NumberField, SelectField, Slider } from '@renderer/components/ui/primitives'
import { Shell } from './Shell'

/** The clip's waveform with parts greyed out and/or lines drawn on it (timeline seconds). */
function WavePreview({ clip, asset, keep, lines, level }: { clip: Clip; asset: MediaAsset; keep?: readonly Span[]; lines?: readonly number[]; level?: number }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [peaks, setPeaks] = useState<Uint8Array | null>(null)
  const w = asset.waveform
  useEffect(() => {
    if (w) loadPeaks(w.url).then(setPeaks, () => setPeaks(null))
  }, [w])
  useEffect(() => {
    const c = canvas.current
    if (!c || !peaks || !w) return
    const W = (c.width = c.clientWidth * devicePixelRatio)
    const H = (c.height = c.clientHeight * devicePixelRatio)
    const g = c.getContext('2d')!
    const a = sourceTimeAt(clip, 0)
    const b = sourceTimeAt(clip, clip.duration)
    for (let x = 0; x < W; x++) {
      const t0 = a + ((b - a) * x) / W
      const t1 = a + ((b - a) * (x + 1)) / W
      const i = Math.floor(Math.min(t0, t1) * w.peaksPerSecond)
      const j = Math.max(i + 1, Math.ceil(Math.max(t0, t1) * w.peaksPerSecond))
      let p = 0
      for (let k = i; k < j && k < peaks.length; k++) p = Math.max(p, peaks[k] ?? 0)
      const t = clip.start + (x / W) * clip.duration
      const kept = !keep || keep.some((s) => t >= s.start && t < s.end)
      if (!kept) {
        g.fillStyle = 'rgba(255,90,90,0.13)'
        g.fillRect(x, 0, 1, H)
      }
      g.fillStyle = kept ? '#37c8c3' : '#7a4b50'
      // A square-root scale makes quiet sound visible.
      const h = Math.max(1, Math.sqrt(p / 255) * H * 0.94)
      g.fillRect(x, (H - h) / 2, 1, h)
    }
    if (level !== undefined) {
      const h = Math.sqrt(Math.pow(10, level / 20)) * H * 0.94
      g.fillStyle = 'rgba(245,184,61,0.8)'
      g.fillRect(0, (H - h) / 2, W, 1)
      g.fillRect(0, (H + h) / 2, W, 1)
    }
    // Many beats: fainter lines, so the waveform stays readable.
    g.fillStyle = `rgba(255,255,255,${(lines?.length ?? 0) > 80 ? 0.3 : 0.75})`
    for (const t of lines ?? []) g.fillRect(Math.round(((t - clip.start) / clip.duration) * W), 0, 1, H)
  }, [clip, peaks, w, keep, lines, level])
  return <canvas ref={canvas} className="h-[110px] w-full rounded border border-line bg-[#191a1d]" />
}

function NoClip({ what }: { what: string }) {
  return <p className="px-6 py-10 text-center text-[12px] text-fg-muted">{what}</p>
}

const useSoundClip = () => {
  // The clip the dialog was opened for; edits made here change the timeline, not the target.
  const [clip] = useState(soundClip)
  const asset = useEditor((s) => s.media.find((m) => m.id === clip?.mediaId))
  return { clip, asset }
}

export function SilenceDialog() {
  const { clip, asset } = useSoundClip()
  const close = useEditor((s) => s.closeDialog)
  const toast = useEditor((s) => s.pushToast)
  const [threshold, setThreshold] = useState<number | null>(null)
  const [minSilence, setMinSilence] = useState(0.5)
  const [padding, setPadding] = useState(0.1)
  const [spans, setSpans] = useState<Span[] | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    if (asset?.waveform) loadPeaks(asset.waveform.url).then((p) => setThreshold(suggestThreshold(p)), () => setThreshold(-40))
  }, [asset?.waveform])
  useEffect(() => {
    if (!clip || threshold === null) return
    let live = true
    spokenSpans(clip, { threshold, minSilence, padding }).then(
      (s) => live && setSpans(s),
      (e: Error) => live && setError(e.message)
    )
    return () => {
      live = false
    }
  }, [clip, threshold, minSilence, padding])

  const kept = spans?.reduce((s, x) => s + x.end - x.start, 0) ?? 0
  const silent = clip && spans ? Math.max(0, clip.duration - kept) : 0
  const pauses = useMemo(() => {
    if (!clip || !spans) return 0
    let n = 0
    let t = clip.start
    for (const s of spans) {
      if (s.start - t > 0.01) n++
      t = s.end
    }
    return n + (clip.start + clip.duration - t > 0.01 ? 1 : 0)
  }, [clip, spans])

  const apply = (remove: boolean) => {
    const seconds = cutPauses(clip!.id, spans!, remove)
    close()
    toast(remove ? `Removed ${pauses} ${pauses === 1 ? 'pause' : 'pauses'} (${seconds.toFixed(1)} s).` : `Split the clip at ${pauses} ${pauses === 1 ? 'pause' : 'pauses'}.`, 'success')
  }
  const usable = !!spans && spans.length > 0 && pauses > 0
  return (
    <Shell
      title="Silence Detection"
      footer={
        <>
          <span className="text-[12px] text-fg-muted">{!spans ? '' : spans.length === 0 ? 'Everything is below the threshold. Lower it.' : `${pauses} ${pauses === 1 ? 'pause' : 'pauses'}, ${silent.toFixed(1)} s`}</span>
          <Button className="ml-auto" disabled={!usable} onClick={() => apply(false)}>
            Only Split
          </Button>
          <Button variant="primary" disabled={!usable} onClick={() => apply(true)}>
            Remove Pauses
          </Button>
        </>
      }
    >
      {!clip || !asset ? (
        <NoClip what="Add a clip with sound to the timeline, or select one, then open Silence Detection again." />
      ) : (
        <div className="flex flex-col gap-1 py-3">
          <div className="px-3 pb-2">
            <div className="truncate pb-1.5 text-[12px] text-fg-muted">{clip.name}</div>
            <WavePreview clip={clip} asset={asset} keep={spans ?? undefined} level={threshold ?? undefined} />
          </div>
          {error && <p className="px-3 text-[12px] text-warn">{error}</p>}
          <FieldRow label="Threshold">
            <Slider value={threshold ?? -40} min={-60} max={-10} step={1} onChange={setThreshold} label="Threshold" />
            <NumberField value={threshold ?? -40} min={-60} max={-10} step={1} unit="dB" onChange={setThreshold} label="Threshold value" />
          </FieldRow>
          <FieldRow label="Shortest Pause">
            <Slider value={minSilence} min={0.1} max={3} step={0.05} onChange={setMinSilence} label="Shortest pause" />
            <NumberField value={minSilence} min={0.1} max={3} step={0.05} unit="s" onChange={setMinSilence} label="Shortest pause value" />
          </FieldRow>
          <FieldRow label="Keep Around">
            <Slider value={padding} min={0} max={0.5} step={0.01} onChange={setPadding} label="Time kept around speech" />
            <NumberField value={padding} min={0} max={0.5} step={0.01} unit="s" onChange={setPadding} label="Time kept around speech value" />
          </FieldRow>
          <p className="px-3 pt-1 text-[11px] text-fg-dim">Red parts are pauses. Removing them closes the gaps and keeps linked video in sync.</p>
        </div>
      )}
    </Shell>
  )
}

const EVERY = { '1': 'Every beat', '2': 'Every 2nd beat', '4': 'Every 4th beat (bar)', '8': 'Every 8th beat' }

export function BeatsDialog() {
  const { clip, asset } = useSoundClip()
  const close = useEditor((s) => s.closeDialog)
  const toast = useEditor((s) => s.pushToast)
  const selected = useEditor((s) => s.selectedClipIds)
  const seq = useEditor((s) => s.sequence)
  const hasMarkers = seq.markers.some((m) => m.beat)
  const [result, setResult] = useState<BeatResult | null>(null)
  const [error, setError] = useState('')
  const [every, setEvery] = useState('1')
  useEffect(() => {
    if (clip) beatsOf(clip).then(setResult, (e: Error) => setError(e.message))
  }, [clip])
  const beats = useMemo(() => (clip && result ? everyNth(toTimeline(clip, result.beats), Number(every)) : []), [clip, result, every])
  const run = useMemo(() => syncTarget(seq, selected), [seq, selected])
  const bpm = clip && result ? Math.round(result.bpm * clip.speed) : 0

  return (
    <Shell
      title="Auto Beat Sync"
      footer={
        <>
          {hasMarkers && (
            <Button variant="ghost" onClick={clearBeats}>
              Remove Beat Markers
            </Button>
          )}
          <Button
            className="ml-auto"
            disabled={beats.length === 0}
            onClick={() => {
              markBeats(beats)
              close()
              toast(`Added ${beats.length} beat markers.`, 'success')
            }}
          >
            Add Beat Markers
          </Button>
          <Button
            variant="primary"
            disabled={beats.length === 0 || run.length === 0}
            onClick={() => {
              const n = syncToBeats(run, beats)
              close()
              toast(`Moved ${n} of ${run.length} cuts onto the beat.`, n ? 'success' : 'warning')
            }}
          >
            Sync Cuts to Beat
          </Button>
        </>
      }
    >
      {!clip || !asset ? (
        <NoClip what="Add music to the timeline, or select a clip with sound, then open Auto Beat Sync again." />
      ) : (
        <div className="flex flex-col gap-1 py-3">
          <div className="px-3 pb-2">
            <div className="flex pb-1.5 text-[12px] text-fg-muted">
              <span className="truncate">{clip.name}</span>
              <span className="ml-auto shrink-0 tabular-nums" data-testid="beat-summary">
                {error ? '' : !result ? 'Listening for beats…' : result.beats.length === 0 ? 'No beat found' : `${bpm} BPM · ${beats.length} beats`}
              </span>
            </div>
            <WavePreview clip={clip} asset={asset} lines={beats} />
            {error && <p className="pt-2 text-[12px] text-warn">{error}</p>}
          </div>
          <FieldRow label="Use">
            <SelectField value={every} options={Object.keys(EVERY)} format={(k) => EVERY[k as keyof typeof EVERY]} onChange={setEvery} className="w-[200px]" />
          </FieldRow>
          <p className="px-3 pt-1 text-[11px] leading-relaxed text-fg-dim">
            {run.length === 0
              ? 'To sync cuts, place two or more video or image clips next to each other on a video track.'
              : `Sync re-times ${run.length} clips, starting with “${run[0].name}”, so each cut lands on a beat. Clips are trimmed, never sped up.`}{' '}
            The timeline snaps to beat markers.
          </p>
        </div>
      )}
    </Shell>
  )
}
