import { useEffect, useRef } from 'react'
import { Circle, Square, TriangleAlert, X } from 'lucide-react'
import { closeRecorder, configure, discardRecording, prepare, startRecording, stopRecording, useRecorder } from '@renderer/features/recorder'
import { Button, FieldRow, SelectField, Switch } from '@renderer/components/ui/primitives'
import { cn } from '@renderer/lib/cn'

const TITLES = { voice: 'Record Voiceover', screen: 'Record Screen', webcam: 'Record Webcam' } as const

/** Live level of the microphone. */
function MicMeter({ stream }: { stream: MediaStream | null }) {
  const bar = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!stream || stream.getAudioTracks().length === 0) return
    const ctx = new AudioContext()
    const analyser = ctx.createAnalyser()
    analyser.fftSize = 1024
    ctx.createMediaStreamSource(new MediaStream(stream.getAudioTracks())).connect(analyser)
    const buf = new Float32Array(analyser.fftSize)
    let shown = 0
    let raf = 0
    const draw = () => {
      analyser.getFloatTimeDomainData(buf)
      const peak = buf.reduce((m, v) => Math.max(m, Math.abs(v)), 0)
      const level = peak > 0 ? Math.max(0, 1 + (20 * Math.log10(peak)) / 54) : 0
      shown = Math.max(level, shown - 0.02)
      if (bar.current) {
        bar.current.style.width = `${shown * 100}%`
        bar.current.style.backgroundColor = shown > 0.94 ? '#ff5a5a' : shown > 0.8 ? '#f5b83d' : '#37c8c3'
      }
      raf = requestAnimationFrame(draw)
    }
    draw()
    return () => {
      cancelAnimationFrame(raf)
      void ctx.close()
    }
  }, [stream])
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-[#4a4b52]" role="meter" aria-label="Microphone level" aria-valuemin={0} aria-valuemax={1}>
      <div ref={bar} className="h-full w-0 rounded-full" />
    </div>
  )
}

function CameraPreview({ stream }: { stream: MediaStream | null }) {
  const video = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    if (video.current) video.current.srcObject = stream
  }, [stream])
  return <video ref={video} autoPlay muted playsInline className="mx-3 mb-2 aspect-video w-[calc(100%-24px)] rounded bg-black object-contain" />
}

const clock = (s: number) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`

/** Floating recorder: not a modal, so the player stays visible while speaking. */
export function RecorderPanel() {
  const s = useRecorder()
  if (!s.kind) return null
  const setup = s.phase === 'setup'
  const deviceName = (list: MediaDeviceInfo[], id: string) => list.find((d) => d.deviceId === id)?.label || 'Default device'
  const ready = !s.problem && (s.kind === 'screen' ? !!s.screenId : !!s.stream)
  return (
    <div role="dialog" aria-label={TITLES[s.kind]} className="fixed bottom-6 right-6 z-40 w-[340px] overflow-hidden rounded-lg border border-line bg-panel shadow-2xl shadow-black/60">
      <div className="flex h-10 items-center border-b border-line px-3">
        <span className="text-[13px] font-semibold">{TITLES[s.kind]}</span>
        <button aria-label="Close recorder" disabled={!setup} onClick={closeRecorder} className="ml-auto rounded p-1 text-fg-muted hover:bg-hover hover:text-fg disabled:opacity-30">
          <X size={15} />
        </button>
      </div>
      <div className="py-2">
        {s.problem && (
          <div className="mx-3 mb-2 flex gap-2 rounded border border-warn/40 bg-warn/10 p-2 text-[12px] leading-snug">
            <TriangleAlert size={15} className="mt-0.5 shrink-0 text-warn" />
            <span>
              {s.problem}{' '}
              <button className="text-accent hover:underline" onClick={() => void prepare()}>
                Try again
              </button>
            </span>
          </div>
        )}
        {s.kind === 'webcam' && <CameraPreview stream={s.stream} />}
        {setup && (
          <>
            {s.kind === 'screen' && (
              <div className="mb-1 grid max-h-[210px] grid-cols-2 gap-2 overflow-y-auto px-3">
                {s.screens.map((x) => (
                  <button key={x.id} onClick={() => configure({ screenId: x.id })} aria-pressed={x.id === s.screenId} className={cn('min-w-0 rounded border p-1 text-left', x.id === s.screenId ? 'border-accent bg-accent/10' : 'border-line hover:border-[#55565e]')}>
                    <img src={x.thumb || undefined} alt="" className="aspect-video w-full rounded-sm bg-black object-contain" />
                    <span className="block truncate pt-1 text-[11px] text-fg-muted">{x.name}</span>
                  </button>
                ))}
              </div>
            )}
            {s.kind === 'webcam' && s.cameras.length > 0 && (
              <FieldRow label="Camera">
                <SelectField value={s.cameraId || s.cameras[0].deviceId} options={s.cameras.map((d) => d.deviceId)} format={(id) => deviceName(s.cameras, id)} onChange={(cameraId) => configure({ cameraId })} className="w-full" />
              </FieldRow>
            )}
            {s.kind !== 'voice' && (
              <FieldRow label="Microphone">
                <Switch checked={s.withMic} onChange={(withMic) => configure({ withMic })} label="Record the microphone" />
              </FieldRow>
            )}
            {s.kind === 'screen' && window.filmflora.platform === 'win32' && (
              <FieldRow label="System Sound">
                <Switch checked={s.systemAudio} onChange={(systemAudio) => configure({ systemAudio })} label="Record the computer's sound" />
              </FieldRow>
            )}
            {(s.kind === 'voice' || s.withMic) && s.mics.length > 0 && (
              <>
                <FieldRow label="Input">
                  <SelectField value={s.micId || s.mics[0].deviceId} options={s.mics.map((d) => d.deviceId)} format={(id) => deviceName(s.mics, id)} onChange={(micId) => configure({ micId })} className="w-full" />
                </FieldRow>
                <FieldRow label="Clean Up Voice">
                  <Switch checked={s.cleanMic} onChange={(cleanMic) => configure({ cleanMic })} label="Reduce echo and noise while recording" />
                </FieldRow>
              </>
            )}
            {s.kind === 'voice' && (
              <>
                <FieldRow label="Play Along">
                  <Switch checked={s.playAlong} onChange={(playAlong) => configure({ playAlong })} label="Play the timeline while recording" />
                </FieldRow>
                {s.playAlong && (
                  <FieldRow label="Mute Project">
                    <Switch checked={s.muteProject} onChange={(muteProject) => configure({ muteProject })} label="Mute the project while recording" />
                    <span className="text-[11px] text-fg-dim">Or use headphones</span>
                  </FieldRow>
                )}
              </>
            )}
          </>
        )}
        {(s.kind === 'voice' || s.withMic) && !s.problem && (
          <div className="px-3 py-2">
            <MicMeter stream={s.stream} />
          </div>
        )}
        {s.phase === 'countdown' && (
          <div aria-live="assertive" className="py-2 text-center text-[44px] font-semibold tabular-nums leading-none text-accent">
            {s.countdown}
          </div>
        )}
      </div>
      <div className="flex h-12 items-center gap-2 border-t border-line px-3">
        {setup && (
          <Button variant="primary" className="ml-auto" disabled={!ready} onClick={startRecording}>
            <Circle size={11} className="fill-current" /> Record
          </Button>
        )}
        {s.phase === 'countdown' && (
          <Button className="ml-auto" onClick={() => void discardRecording()}>
            Cancel
          </Button>
        )}
        {s.phase === 'recording' && (
          <>
            <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-danger" />
            <span data-testid="record-time" className="font-mono text-[13px] tabular-nums">
              {clock(s.seconds)}
            </span>
            <Button variant="ghost" className="ml-auto" onClick={() => void discardRecording()}>
              Discard
            </Button>
            <Button variant="primary" onClick={() => void stopRecording()}>
              <Square size={11} className="fill-current" /> Stop
            </Button>
          </>
        )}
        {s.phase === 'saving' && <span className="text-[12px] text-fg-muted">Saving the recording…</span>}
      </div>
    </div>
  )
}
