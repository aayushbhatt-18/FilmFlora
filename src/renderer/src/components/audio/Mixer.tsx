import { useEffect, useRef } from 'react'
import { create } from 'zustand'
import { Headphones, Volume2, VolumeX, X } from 'lucide-react'
import type { Track } from '@shared/project'
import { setMasterVolume, setTrackMix } from '@renderer/features/audio'
import { audioEngine } from '@renderer/lib/playback/audioEngine'
import { useEditor } from '@renderer/store/editorStore'
import { IconButton, NumberField, Slider } from '@renderer/components/ui/primitives'
import { cn } from '@renderer/lib/cn'

/** Whether the mixer is open beside the timeline. */
export const useMixer = create<{ open: boolean }>()(() => ({ open: false }))
export const toggleMixer = (): void => useMixer.setState((s) => ({ open: !s.open }))

const MIN_DB = -60
/** Meter position (0..1) of a peak: linear in dB, with the top tenth above −6 dB. */
const meterPos = (peak: number): number => (peak <= 0.001 ? 0 : Math.max(0, Math.min(1, 1 + (20 * Math.log10(peak)) / -MIN_DB)))

/** Stereo peak meter: rises at once, falls 24 dB per second, and holds the highest peak for a moment. */
function VuMeter({ id }: { id: string }) {
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let raf = 0
    let last = performance.now()
    const shown = [0, 0]
    const hold = [
      { v: 0, t: 0 },
      { v: 0, t: 0 }
    ]
    const draw = (now: number) => {
      const fall = ((now - last) / 1000) * (24 / -MIN_DB)
      last = now
      const peaks = audioEngine.peak(id)
      const el = root.current
      if (el) {
        peaks.forEach((p, ch) => {
          const v = meterPos(p)
          shown[ch] = Math.max(v, shown[ch] - fall)
          if (v >= hold[ch].v || now - hold[ch].t > 1200) hold[ch] = { v: Math.max(v, shown[ch]), t: now }
          const lane = el.children[ch] as HTMLElement
          // The cover hides the part of the gradient above the level.
          ;(lane.children[0] as HTMLElement).style.height = `${(1 - shown[ch]) * 100}%`
          ;(lane.children[1] as HTMLElement).style.bottom = `${Math.min(0.985, hold[ch].v) * 100}%`
        })
        el.dataset.level = Math.max(...shown).toFixed(3)
      }
      raf = requestAnimationFrame(draw)
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [id])
  return (
    <div ref={root} data-meter={id} className="flex h-full gap-[2px]">
      {[0, 1].map((ch) => (
        <div key={ch} className="relative w-[5px] overflow-hidden rounded-sm bg-[linear-gradient(to_top,#2fa7a2_0%,#37c8c3_70%,#f5b83d_82%,#ff5a5a_95%)]">
          <div className="absolute inset-x-0 top-0 bg-[#2b2c31]" style={{ height: '100%' }} />
          <div className="absolute inset-x-0 h-[2px] bg-white/70" style={{ bottom: 0 }} />
        </div>
      ))}
    </div>
  )
}

/** Vertical fader with a dB scale; double-click returns to 0 dB. */
function Fader({ value, onChange, label }: { value: number; onChange: (v: number) => void; label: string }) {
  const lane = useRef<HTMLDivElement>(null)
  const MAX = 12
  // Fine control around 0 dB: the upper 60% of the travel covers −15..+12 dB.
  const toPos = (db: number) => (db >= -15 ? 0.4 + ((db + 15) / (MAX + 15)) * 0.6 : ((Math.max(MIN_DB, db) - MIN_DB) / (-15 - MIN_DB)) * 0.4)
  const toDb = (p: number) => (p >= 0.4 ? -15 + ((p - 0.4) / 0.6) * (MAX + 15) : MIN_DB + (p / 0.4) * (-15 - MIN_DB))
  const set = (db: number) => onChange(Math.round(Math.max(MIN_DB, Math.min(MAX, db)) * 10) / 10)
  const drag = (e: React.PointerEvent) => {
    const r = lane.current!.getBoundingClientRect()
    const db = toDb(Math.max(0, Math.min(1, 1 - (e.clientY - r.top) / r.height)))
    set(Math.abs(db) < 0.6 ? 0 : db)
  }
  return (
    <div
      ref={lane}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-orientation="vertical"
      aria-valuemin={MIN_DB}
      aria-valuemax={MAX}
      aria-valuenow={value}
      className="relative h-full w-5 cursor-ns-resize touch-none outline-none focus-visible:ring-1 focus-visible:ring-accent"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        drag(e)
      }}
      onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && drag(e)}
      onDoubleClick={() => set(0)}
      onKeyDown={(e) => {
        const step = { ArrowUp: 0.5, ArrowDown: -0.5, PageUp: 3, PageDown: -3 }[e.key]
        if (step === undefined) return
        e.preventDefault()
        e.stopPropagation()
        set(value + step)
      }}
    >
      <div className="absolute inset-y-0 left-1/2 w-[3px] -translate-x-1/2 rounded-full bg-[#4a4b52]" />
      <div className="absolute inset-x-0 h-px bg-fg-dim/60" style={{ bottom: `${toPos(0) * 100}%` }} />
      <div className="absolute left-1/2 h-[9px] w-[18px] -translate-x-1/2 translate-y-1/2 rounded-[3px] border border-black/40 bg-[#d9dbe0] shadow" style={{ bottom: `${toPos(value) * 100}%` }}>
        <div className="mx-auto mt-[3px] h-px w-3 bg-black/60" />
      </div>
    </div>
  )
}

function Strip({ id, name, volume, onVolume, children, master }: { id: string; name: string; volume: number; onVolume: (v: number) => void; children?: React.ReactNode; master?: boolean }) {
  return (
    <div data-strip={name} className={cn('flex h-full w-[84px] shrink-0 flex-col items-center gap-1.5 border-r border-line-soft px-1.5 py-2', master && 'bg-white/[0.03]')}>
      <span className="w-full truncate text-center text-[11px] text-fg-muted" title={name}>
        {name}
      </span>
      {children}
      <div className="flex min-h-[40px] flex-1 items-stretch gap-2">
        <Fader value={volume} onChange={onVolume} label={`${name} level`} />
        <VuMeter id={id} />
      </div>
      <NumberField value={volume} min={MIN_DB} max={12} step={0.1} unit="dB" onChange={onVolume} label={`${name} level value`} className="w-full" />
    </div>
  )
}

function TrackStrip({ track }: { track: Track }) {
  const toggle = useEditor((s) => s.toggleTrackFlag)
  return (
    <Strip id={track.id} name={track.name} volume={track.volume ?? 0} onVolume={(volume) => setTrackMix(track.id, { volume })}>
      <div className="flex">
        <IconButton label={track.muted ? 'Unmute track' : 'Mute track'} size="sm" active={track.muted} onClick={() => toggle(track.id, 'muted')}>
          {track.muted ? <VolumeX size={12} /> : <Volume2 size={12} />}
        </IconButton>
        <IconButton label={track.solo ? 'Stop solo' : 'Solo: hear only this track'} size="sm" active={!!track.solo} onClick={() => setTrackMix(track.id, { solo: !track.solo })}>
          <Headphones size={12} />
        </IconButton>
      </div>
      <div className="flex w-full items-center gap-1 text-[9px] text-fg-dim" title="Balance (double-click to centre)" onDoubleClick={() => setTrackMix(track.id, { pan: 0 })}>
        L
        <Slider value={track.pan ?? 0} min={-100} max={100} step={1} onChange={(pan) => setTrackMix(track.id, { pan: Math.abs(pan) < 4 ? 0 : pan })} label={`${track.name} balance`} />R
      </div>
    </Strip>
  )
}

/** Audio mixer: a strip per audio track with level, balance, mute, solo and a live meter, plus the master. */
export function Mixer() {
  const open = useMixer((s) => s.open)
  const tracks = useEditor((s) => s.sequence.tracks)
  const master = useEditor((s) => s.sequence.masterVolume ?? 0)
  if (!open) return null
  return (
    <aside aria-label="Audio mixer" className="flex w-[min(45%,440px)] shrink-0 flex-col border-l border-line bg-panel">
      <div className="flex h-7 shrink-0 items-center border-b border-line-soft px-2 text-[11px] font-medium text-fg-muted">
        Mixer
        <IconButton label="Close mixer" size="sm" className="ml-auto" onClick={toggleMixer}>
          <X size={12} />
        </IconButton>
      </div>
      <div className="flex min-h-0 flex-1 overflow-x-auto">
        {tracks
          .filter((t) => t.kind === 'audio')
          .map((t) => (
            <TrackStrip key={t.id} track={t} />
          ))}
        <Strip id="master" name="Master" volume={master} onVolume={setMasterVolume} master />
      </div>
    </aside>
  )
}
