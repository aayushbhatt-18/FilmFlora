import { useEffect, useMemo, useState } from 'react'
import { SPEECH_LANGUAGES, type ModelId, type Voice } from '@shared/ai'
import type { AspectRatioId, Clip } from '@shared/project'
import type { CameraSpeed } from '@engine/ai/reframe'
import type { Span } from '@engine/audio/mix'
import { formatTimecode } from '@engine/timecode'
import { TITLE_TEMPLATES } from '@engine/text/templates'
import { getStr } from '@engine/properties'
import { autoCaptions, autoReframe, cutsOnTimeline, findHighlights, footageClip, heardClip, keepHighlights, measureFootage, speakText, splitAtCuts, type Footage } from '@renderer/features/ai'
import { useModels } from '@renderer/features/models'
import { DEFAULT_CAPTION_STYLE, subtitleClips } from '@renderer/features/subtitles'
import { Canceled, ipcMessage } from '@renderer/features/tasks'
import { useEditor } from '@renderer/store/editorStore'
import { ModelGate } from '@renderer/components/ui/ModelGate'
import { Button, FieldRow, NumberField, SelectField, Slider, Switch } from '@renderer/components/ui/primitives'
import { Shell } from './Shell'

/** Dialogs of the AI tools. The work itself continues as a task when the dialog is closed. */

const hint = 'px-3 pt-1 text-[11px] leading-relaxed text-fg-dim'
const Empty = ({ children }: { children: string }) => <p className="px-6 py-10 text-center text-[12px] text-fg-muted">{children}</p>

type SpeechModel = Extract<ModelId, `speech-${string}`>
const ACCURACY: Record<SpeechModel, string> = { 'speech-tiny': 'Fast', 'speech-base': 'Balanced', 'speech-small': 'Accurate' }
const LANGUAGE_PREF = 'filmflora.pref.captions'

const CAPTION_STYLES = TITLE_TEMPLATES.filter((t) => t.id.startsWith('subtitles/'))

export function CaptionsDialog() {
  const close = useEditor((s) => s.closeDialog)
  const seq = useEditor((s) => s.sequence)
  const installed = useModels((s) => s.installed)
  const [clip] = useState(heardClip)
  const [saved] = useState<{ model?: SpeechModel; language?: string }>(() => JSON.parse(localStorage.getItem(LANGUAGE_PREF) ?? '{}'))
  const [model, setModel] = useState<SpeechModel>(saved.model ?? (installed?.['speech-small'] ? 'speech-small' : installed?.['speech-tiny'] && !installed['speech-base'] ? 'speech-tiny' : 'speech-base'))
  const [language, setLanguage] = useState(saved.language ?? 'auto')
  const [translate, setTranslate] = useState(false)
  const [source, setSource] = useState<'clip' | 'all'>(clip ? 'clip' : 'all')
  const [maxChars, setMaxChars] = useState(seq.resolution.width < seq.resolution.height ? 24 : 42)
  const [replace, setReplace] = useState(true)
  const [styleId, setStyleId] = useState(DEFAULT_CAPTION_STYLE)
  const existing = subtitleClips(seq).length
  const ready = !!installed?.[model]
  const start = () => {
    localStorage.setItem(LANGUAGE_PREF, JSON.stringify({ model, language }))
    void autoCaptions({ model, language, translate, clipId: source === 'clip' ? clip!.id : null, maxChars, replace, styleId })
    close()
  }
  return (
    <Shell
      title="Auto Captions"
      width={520}
      footer={
        <>
          <span className="text-[11px] text-fg-dim">You can keep editing while the captions are written.</span>
          <Button variant="primary" className="ml-auto" disabled={!ready || seq.clips.length === 0} onClick={start}>
            Create Captions
          </Button>
        </>
      }
    >
      {seq.clips.length === 0 ? (
        <Empty>Add a clip in which somebody speaks to the timeline, then open Auto Captions again.</Empty>
      ) : (
        <div className="flex flex-col gap-1 py-3">
          <FieldRow label="Accuracy">
            <SelectField value={model} options={Object.keys(ACCURACY) as SpeechModel[]} format={(m) => ACCURACY[m]} onChange={setModel} className="w-[200px]" />
          </FieldRow>
          {!ready && <ModelGate key={model} id={model} />}
          <FieldRow label="Language">
            <SelectField value={language} options={SPEECH_LANGUAGES.map(([c]) => c)} format={(c) => SPEECH_LANGUAGES.find(([x]) => x === c)![1]} onChange={setLanguage} className="w-[200px]" />
          </FieldRow>
          <FieldRow label="Translate">
            <Switch checked={translate} onChange={setTranslate} label="Translate to English" />
            <span className="text-[11px] text-fg-dim">Write the captions in English</span>
          </FieldRow>
          {clip && (
            <FieldRow label="Listen To">
              <SelectField value={source} options={['clip', 'all'] as const} format={(v) => (v === 'clip' ? `Selected clip: ${clip.name}` : 'The whole timeline')} onChange={setSource} className="w-[280px]" />
            </FieldRow>
          )}
          <FieldRow label="Style">
            <SelectField value={styleId} options={CAPTION_STYLES.map((t) => t.id)} format={(id) => CAPTION_STYLES.find((t) => t.id === id)?.name ?? ''} onChange={setStyleId} className="w-[200px]" />
          </FieldRow>
          <FieldRow label="Caption Length">
            <Slider value={maxChars} min={12} max={84} step={1} onChange={setMaxChars} label="Longest caption" />
            <span className="w-[92px] shrink-0 text-[11px] tabular-nums text-fg-muted">up to {maxChars} letters</span>
          </FieldRow>
          {existing > 0 && (
            <FieldRow label="Replace">
              <Switch checked={replace} onChange={setReplace} label="Replace existing subtitles" />
              <span className="text-[11px] text-fg-dim">Remove the existing subtitles first</span>
            </FieldRow>
          )}
        </div>
      )}
    </Shell>
  )
}

/** Measures the chosen clip's footage when the dialog opens. */
function useFootage() {
  const [clip] = useState(footageClip)
  const asset = useEditor((s) => s.media.find((m) => m.id === clip?.mediaId))
  const [footage, setFootage] = useState<Footage | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!clip || !asset) return
    let live = true
    measureFootage(clip, asset).then(
      (f) => live && setFootage(f),
      (e: Error) => live && setError(e instanceof Canceled ? 'The analysis was canceled. Open this dialog again to restart it.' : `${ipcMessage(e)}.`)
    )
    return () => {
      live = false
    }
    // Once per opening; proxies and waveforms arriving later don't matter.
  }, [clip])
  return { clip, asset, footage, error }
}

/** The clip's filmstrip with parts greyed out and/or lines at cuts. */
function FilmPreview({ clip, strip, duration, lines, keep }: { clip: Clip; strip?: { url: string }; duration: number; lines?: readonly number[]; keep?: readonly Span[] }) {
  const pct = (t: number) => `${((t - clip.start) / clip.duration) * 100}%`
  // The strip shows the whole file; place it so the clip's part fills the box.
  const len = clip.duration * clip.speed
  return (
    <div className="relative h-[72px] overflow-hidden rounded border border-line bg-[#191a1d]" data-testid="film-preview">
      {strip && <img src={strip.url} alt="" draggable={false} className="absolute top-0 h-full max-w-none" style={{ width: `${(duration / len) * 100}%`, left: `${(-clip.sourceIn / len) * 100}%`, transform: clip.reversed ? 'scaleX(-1)' : undefined }} />}
      {keep && (
        <div className="absolute inset-0">
          {[{ start: clip.start, end: clip.start }, ...keep].map((s, i) => (
            <span key={i} className="absolute inset-y-0 bg-black/75" style={{ left: pct(s.end), right: `calc(100% - ${pct(keep[i]?.start ?? clip.start + clip.duration)})` }} />
          ))}
        </div>
      )}
      {lines?.map((t) => <span key={t} className="absolute inset-y-0 w-0.5 bg-accent shadow-[0_0_0_1px_rgba(0,0,0,0.5)]" style={{ left: pct(t) }} />)}
    </div>
  )
}

export function ScenesDialog() {
  const { clip, asset, footage, error } = useFootage()
  const close = useEditor((s) => s.closeDialog)
  const toast = useEditor((s) => s.pushToast)
  const [sensitivity, setSensitivity] = useState(50)
  const cuts = useMemo(() => (clip && footage ? cutsOnTimeline(clip, footage, sensitivity) : []), [clip, footage, sensitivity])
  return (
    <Shell
      title="Scene Detection"
      footer={
        <>
          <span className="text-[12px] text-fg-muted" data-testid="scene-count">
            {footage ? (cuts.length ? `${cuts.length + 1} scenes` : 'No cuts found. Raise the sensitivity.') : ''}
          </span>
          <Button
            variant="primary"
            className="ml-auto"
            disabled={cuts.length === 0}
            onClick={() => {
              const n = splitAtCuts(clip!, cuts)
              close()
              toast(`Split "${clip!.name}" into ${n} scenes.`, 'success')
            }}
          >
            Split at Scenes
          </Button>
        </>
      }
    >
      {!clip || !asset ? (
        <Empty>Add an imported video to the timeline, or select one, then open Scene Detection again.</Empty>
      ) : (
        <div className="flex flex-col gap-1 py-3">
          <div className="px-3 pb-2">
            <div className="flex pb-1.5 text-[12px] text-fg-muted">
              <span className="truncate">{clip.name}</span>
              <span className="ml-auto shrink-0">{footage || error ? '' : 'Looking for cuts…'}</span>
            </div>
            <FilmPreview clip={clip} strip={asset.filmstrip} duration={asset.duration} lines={cuts} />
            {error && <p className="pt-2 text-[12px] text-warn">{error}</p>}
          </div>
          <FieldRow label="Sensitivity">
            <Slider value={sensitivity} min={0} max={100} step={1} onChange={setSensitivity} label="Sensitivity" />
            <NumberField value={sensitivity} min={0} max={100} step={1} onChange={setSensitivity} label="Sensitivity value" />
          </FieldRow>
          <p className={hint}>Higher values also find soft changes. Nothing is removed: the clip is only split, with its sound.</p>
        </div>
      )}
    </Shell>
  )
}

const LENGTHS = [15, 30, 60, 90]

export function HighlightDialog() {
  const { clip, asset, footage, error } = useFootage()
  const close = useEditor((s) => s.closeDialog)
  const toast = useEditor((s) => s.pushToast)
  const fps = useEditor((s) => s.sequence.fps)
  const [seconds, setSeconds] = useState(() => (clip ? Math.max(1, Math.min(30, Math.round(clip.duration / 3))) : 30))
  const [spans, setSpans] = useState<Span[] | null>(null)
  useEffect(() => {
    if (!clip || !asset || !footage) return
    let live = true
    void findHighlights(clip, asset, seconds).then((s) => live && setSpans(s))
    return () => {
      live = false
    }
  }, [clip, asset, footage, seconds])
  const total = spans?.reduce((s, x) => s + x.end - x.start, 0) ?? 0
  const usable = !!clip && !!spans?.length && total < clip.duration - 0.05
  return (
    <Shell
      title="Auto Highlight"
      footer={
        <>
          <span className="text-[12px] text-fg-muted" data-testid="highlight-count">
            {spans && clip ? (usable ? `${spans.length} ${spans.length === 1 ? 'moment' : 'moments'}, ${formatTimecode(total, fps)}` : 'The clip is already this short.') : ''}
          </span>
          <Button
            variant="primary"
            className="ml-auto"
            disabled={!usable}
            onClick={() => {
              keepHighlights(clip!, spans!)
              close()
              toast(`Kept the ${spans!.length} liveliest ${spans!.length === 1 ? 'moment' : 'moments'} of "${clip!.name}".`, 'success')
            }}
          >
            Keep Highlights
          </Button>
        </>
      }
    >
      {!clip || !asset ? (
        <Empty>Add an imported video to the timeline, or select one, then open Auto Highlight again.</Empty>
      ) : (
        <div className="flex flex-col gap-1 py-3">
          <div className="px-3 pb-2">
            <div className="flex pb-1.5 text-[12px] text-fg-muted">
              <span className="truncate">{clip.name}</span>
              <span className="ml-auto shrink-0">{footage || error ? '' : 'Watching the clip…'}</span>
            </div>
            <FilmPreview clip={clip} strip={asset.filmstrip} duration={asset.duration} keep={spans ?? undefined} />
            {error && <p className="pt-2 text-[12px] text-warn">{error}</p>}
          </div>
          <FieldRow label="Length">
            {LENGTHS.filter((l) => l < clip.duration).map((l) => (
              <Button key={l} aria-pressed={seconds === l} className={seconds === l ? 'text-accent' : ''} onClick={() => setSeconds(l)}>
                {l} s
              </Button>
            ))}
            <NumberField value={seconds} min={1} max={Math.max(1, Math.round(clip.duration))} step={1} unit="s" onChange={setSeconds} label="Highlight length" />
          </FieldRow>
          <p className={hint}>Picks the parts with the most movement, sound and detail, and removes the rest. Undo brings everything back.</p>
        </div>
      )}
    </Shell>
  )
}

const SHAPES: { id: AspectRatioId; label: string }[] = [
  { id: '9:16', label: '9:16 – TikTok, Reels, Shorts' },
  { id: '1:1', label: '1:1 – Square posts' },
  { id: '4:5', label: '4:5 – Instagram feed' },
  { id: '16:9', label: '16:9 – YouTube' },
  { id: '21:9', label: '21:9 – Cinema' }
]

export function ReframeDialog() {
  const close = useEditor((s) => s.closeDialog)
  const seq = useEditor((s) => s.sequence)
  const ready = useModels((s) => s.installed?.subject)
  const options = SHAPES.filter((s) => s.id !== seq.aspect)
  const [aspect, setAspect] = useState<AspectRatioId>(options[0].id)
  const [speed, setSpeed] = useState<CameraSpeed>('Normal')
  const any = seq.clips.some((c) => c.kind === 'video' || c.kind === 'image')
  return (
    <Shell
      title="Auto Reframe"
      width={520}
      footer={
        <Button
          variant="primary"
          className="ml-auto"
          disabled={!ready || !any}
          onClick={() => {
            void autoReframe(aspect, speed)
            close()
          }}
        >
          Reframe Project
        </Button>
      }
    >
      {!any ? (
        <Empty>Add a video to the timeline, then open Auto Reframe again.</Empty>
      ) : (
        <div className="flex flex-col gap-1 py-3">
          {!ready && <ModelGate id="subject" />}
          <FieldRow label="New Shape">
            <SelectField value={aspect} options={options.map((o) => o.id)} format={(id) => SHAPES.find((o) => o.id === id)!.label} onChange={setAspect} className="w-[260px]" />
          </FieldRow>
          <FieldRow label="Camera">
            <SelectField value={speed} options={['Slow', 'Normal', 'Fast'] as const} onChange={setSpeed} className="w-[160px]" />
          </FieldRow>
          <p className={hint}>Every video is enlarged to fill the new frame and follows its main subject. The movement is stored as position keyframes, so you can adjust it. Small and cropped pictures stay as they are.</p>
        </div>
      )}
    </Shell>
  )
}

export function SpeechDialog() {
  const close = useEditor((s) => s.closeDialog)
  const [text, setText] = useState(() => {
    const s = useEditor.getState()
    return s.sequence.clips.filter((c) => c.kind === 'title' && s.selectedClipIds.includes(c.id)).sort((a, b) => a.start - b.start).map((c) => getStr(c, 'text')).join('\n')
  })
  const [voices, setVoices] = useState<Voice[] | null>(null)
  const [voice, setVoice] = useState('')
  const [rate, setRate] = useState(1)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    window.filmflora.ai.voices().then(
      (v) => {
        if (!live) return
        setVoices(v)
        setVoice(v[0]?.id ?? '')
      },
      (e: Error) => live && setError(`${ipcMessage(e)}.`)
    )
    return () => {
      live = false
    }
  }, [])
  return (
    <Shell
      title="Text to Speech"
      width={520}
      footer={
        <>
          <span className="text-[11px] text-fg-dim">The voiceover starts at the playhead.</span>
          <Button
            variant="primary"
            className="ml-auto"
            disabled={!text.trim() || !voice}
            onClick={() => {
              void speakText(text, voice, rate)
              close()
            }}
          >
            Add Voiceover
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-1 py-3">
        <div className="px-3 pb-2">
          <textarea
            aria-label="Text to speak"
            value={text}
            maxLength={20000}
            onChange={(e) => setText(e.target.value)}
            placeholder="Type what should be said"
            className="h-32 w-full resize-none rounded border border-line bg-panel-2 p-2 text-[12px] leading-relaxed text-fg outline-none placeholder:text-fg-dim focus:border-accent"
          />
        </div>
        {error || voices?.length === 0 ? (
          <p className="px-3 text-[12px] text-warn">{error || 'This computer has no voices installed. Add one in the language settings of your system.'}</p>
        ) : (
          <FieldRow label="Voice">
            <SelectField value={voice} options={(voices ?? []).map((v) => v.id)} format={(id) => { const v = voices?.find((x) => x.id === id); return v ? `${v.name} – ${v.language}` : 'Looking for voices…' }} onChange={setVoice} className="w-[300px]" />
          </FieldRow>
        )}
        <FieldRow label="Speed">
          <Slider value={rate} min={0.5} max={2} step={0.05} onChange={setRate} label="Speech speed" />
          <NumberField value={rate} min={0.5} max={2} step={0.05} unit="×" onChange={setRate} label="Speech speed value" />
        </FieldRow>
        <p className={hint}>Uses the voices installed on this computer. More languages can be added in your system's speech settings.</p>
      </div>
    </Shell>
  )
}
