import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Voice } from '@shared/ai'
import { run } from '../media/process'

/**
 * Text to speech behind a small provider interface, so other engines can be
 * added. The built-in provider uses the voices of the operating system:
 * offline, free, and in the languages the user has installed.
 */
export interface TtsProvider {
  id: string
  voices(): Promise<{ name: string; label: string; language: string }[]>
  /** Writes a sound file FFmpeg can read. `rate` is 0.5..2. */
  speak(text: string, voice: string, rate: number, out: string): Promise<void>
}

/** Runs `fn` with a temporary folder. Text and names always travel in files, never inside a command line. */
async function withDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'filmflora-tts-'))
  try {
    return await fn(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

const sapi = (script: string, input: Record<string, string>): Promise<string> =>
  withDir(async (dir) => {
    await writeFile(join(dir, 'in.json'), JSON.stringify(input), 'utf8')
    const full = `param($file)
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.Encoding]::UTF8
Add-Type -AssemblyName System.Speech
$in=[IO.File]::ReadAllText($file,[Text.Encoding]::UTF8)|ConvertFrom-Json
$s=New-Object System.Speech.Synthesis.SpeechSynthesizer
${script}
$s.Dispose()
`
    await writeFile(join(dir, 'run.ps1'), `\ufeff${full}`, 'utf8')
    const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', join(dir, 'run.ps1'), join(dir, 'in.json')])
    return stdout.toString('utf8')
  })

const windows: TtsProvider = {
  id: 'system',
  voices: async () => {
    const out = await sapi('$s.GetInstalledVoices()|?{$_.Enabled}|%{$_.VoiceInfo.Name+"`t"+$_.VoiceInfo.Culture.DisplayName}', {})
    return out.split(/\r?\n/).filter(Boolean).map((l) => {
      const [name, language = ''] = l.split('\t')
      return { name, label: name.replace(/^Microsoft | Desktop$/g, ''), language }
    })
  },
  speak: async (text, voice, rate, out) => {
    // SAPI rates go from -10 (a third of the speed) to 10 (three times as fast).
    const r = String(Math.round(Math.max(-10, Math.min(10, (Math.log(rate) / Math.log(3)) * 10))))
    await sapi('$s.SelectVoice($in.voice)\n$s.Rate=[int]$in.rate\n$s.SetOutputToWaveFile($in.out)\n$s.Speak($in.text)', { text, voice, rate: r, out })
  }
}

const mac: TtsProvider = {
  id: 'system',
  voices: async () => {
    const { stdout } = await run('say', ['-v', '?'])
    return stdout.toString('utf8').split('\n').flatMap((l) => {
      const m = /^(.+?)\s+([a-z]{2,3}[_-]\S+)\s+#/.exec(l)
      return m ? [{ name: m[1], label: m[1], language: m[2].replace('_', '-') }] : []
    })
  },
  speak: (text, voice, rate, out) =>
    withDir(async (dir) => {
      await writeFile(join(dir, 'text.txt'), text, 'utf8')
      await run('say', ['-v', voice, '-r', String(Math.round(175 * rate)), '-f', join(dir, 'text.txt'), '--file-format=WAVE', '--data-format=LEI16@22050', '-o', out])
    })
}

const linux: TtsProvider = {
  id: 'system',
  voices: async () => {
    const { stdout } = await run('espeak-ng', ['--voices']).catch(() => {
      throw new Error('No speech engine was found. Install the "espeak-ng" package and try again')
    })
    return stdout.toString('utf8').split('\n').slice(1).flatMap((l) => {
      const c = l.trim().split(/\s+/)
      return c.length > 4 ? [{ name: c[1], label: c[3].replace(/_/g, ' '), language: c[1] }] : []
    })
  },
  speak: (text, voice, rate, out) =>
    withDir(async (dir) => {
      await writeFile(join(dir, 'text.txt'), text, 'utf8')
      await run('espeak-ng', ['-v', voice, '-s', String(Math.round(175 * rate)), '-f', join(dir, 'text.txt'), '-w', out])
    })
}

const providers = new Map<string, TtsProvider>()
export const addTtsProvider = (p: TtsProvider): void => void providers.set(p.id, p)
addTtsProvider(process.platform === 'win32' ? windows : process.platform === 'darwin' ? mac : linux)

export async function listVoices(): Promise<Voice[]> {
  const all = await Promise.all([...providers.values()].map(async (p) => (await p.voices()).map((v) => ({ id: `${p.id}:${v.name}`, name: v.label, language: v.language }))))
  return all.flat()
}

export async function speakToFile(text: string, voiceId: string, rate: number, out: string): Promise<void> {
  const at = voiceId.indexOf(':')
  const p = providers.get(voiceId.slice(0, at))
  const voice = voiceId.slice(at + 1)
  if (!p || !(await p.voices()).some((v) => v.name === voice)) throw new Error('This voice is not available')
  await p.speak(text, voice, rate, out)
  if (!((await stat(out).catch(() => null))?.size ?? 0)) throw new Error('The voice produced no sound')
}
