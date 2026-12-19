import { create } from 'zustand'
import type { AppliedEffect, ClipKind, PropValue } from '@shared/project'

/** The user's preferences, kept on this computer. */

export const LANGUAGES = { en: 'English', de: 'Deutsch', es: 'Español', fr: 'Français', ja: '日本語', pt: 'Português', hi: 'हिन्दी' } as const
export type Language = keyof typeof LANGUAGES
export const THEMES = { dark: 'Dark', darker: 'Darker', contrast: 'High Contrast' } as const
export type Theme = keyof typeof THEMES

/** Inspector settings saved by the user, for any clip of the same kind. */
export interface CustomPreset {
  id: string
  name: string
  kind: ClipKind
  props: Record<string, PropValue>
  effects: AppliedEffect[]
}

export interface Prefs {
  language: Language
  theme: Theme
  autosaveMinutes: number
  stillSeconds: number
  transitionSeconds: number
  /** Look for new versions of the app now and then. */
  updateChecks: boolean
  /** Changed shortcuts: action id → key combinations (an empty list = none). */
  shortcuts: Record<string, string[]>
  customPresets: CustomPreset[]
}

const DEFAULTS: Prefs = { language: 'en', theme: 'dark', autosaveMinutes: 1, stillSeconds: 5, transitionSeconds: 1, updateChecks: true, shortcuts: {}, customPresets: [] }
const KEY = 'filmflora.prefs'

function read(): Prefs {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Prefs>
    const num = (x: unknown, lo: number, hi: number, d: number) => (typeof x === 'number' && x >= lo && x <= hi ? x : d)
    return {
      language: v.language && v.language in LANGUAGES ? v.language : DEFAULTS.language,
      theme: v.theme && v.theme in THEMES ? v.theme : DEFAULTS.theme,
      autosaveMinutes: num(v.autosaveMinutes, 0.01, 60, DEFAULTS.autosaveMinutes),
      stillSeconds: num(v.stillSeconds, 0.5, 60, DEFAULTS.stillSeconds),
      transitionSeconds: num(v.transitionSeconds, 0.1, 10, DEFAULTS.transitionSeconds),
      updateChecks: v.updateChecks !== false,
      shortcuts: typeof v.shortcuts === 'object' && v.shortcuts !== null ? v.shortcuts : {},
      customPresets: Array.isArray(v.customPresets) ? v.customPresets : []
    }
  } catch {
    return DEFAULTS
  }
}

export const usePrefs = create<Prefs>()(() => read())
export const prefs = (): Prefs => usePrefs.getState()

/** Changes and stores preferences; they apply at once. */
export function setPrefs(p: Partial<Prefs>): void {
  usePrefs.setState(p)
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs()))
  } catch {
    // Storage full: the change lasts until the app is closed.
  }
}

/** Puts the theme on the page and the window's own buttons. */
export function applyTheme(): void {
  document.documentElement.dataset.theme = prefs().theme
  const bg = getComputedStyle(document.documentElement).getPropertyValue('--color-app').trim()
  void window.filmflora?.app.setTheme(bg).catch(() => undefined)
}
