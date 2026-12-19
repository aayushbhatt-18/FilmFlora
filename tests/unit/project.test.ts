import { beforeEach, describe, expect, it } from 'vitest'
import { isProjectPath, parseProject, PROJECT_VERSION, type ProjectFile } from '@shared/projectFile'
import { EFFECTS, FILTERS, TRANSITIONS } from '@engine/effects/registry'
import { PROP_SCHEMA as PROPS } from '@engine/properties'

const store = new Map<string, string>()
Object.assign(globalThis, {
  window: globalThis,
  localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) }
})
const { actionFor, assignShortcut, clearShortcut, comboLabel, comboOf, keysOf, resetShortcuts, SHORTCUTS } = await import('@renderer/lib/shortcuts')
const { ACTIONS } = await import('@renderer/hooks/useShortcuts')
const { prefs, setPrefs } = await import('@renderer/lib/prefs')
const { buildTemplate, placeholders, PROJECT_TEMPLATES, titleNamed } = await import('@renderer/lib/templates')
const { STOCK } = await import('@renderer/lib/stock')
const { LIBRARY_ITEMS } = await import('@renderer/lib/library')
const { STRINGS, COLUMNS } = await import('@renderer/i18n/strings')
const { translateProps } = await import('@renderer/i18n')

const file = (over: Partial<ProjectFile> = {}): ProjectFile => ({
  app: 'FilmFlora',
  version: PROJECT_VERSION,
  name: 'P',
  savedAt: '2026-01-01T00:00:00.000Z',
  sequence: buildTemplate(PROJECT_TEMPLATES[0]),
  media: [{ id: 'a', name: 'a.mp4', type: 'video', duration: 3, hue: 1, folder: '', addedAt: 1, path: 'C:/a.mp4' }],
  mediaFolders: ['x'],
  luts: [],
  stickers: [],
  ...over
})

describe('project files', () => {
  it('read back exactly what was written', () => {
    const f = file()
    expect(parseProject(JSON.stringify(f))).toEqual({ ...f, relative: undefined })
  })
  it('are recognised by their extension', () => {
    expect(['a.ffproj', 'C:/x/B.FFPROJ', 'a.txt'].map(isProjectPath)).toEqual([true, true, false])
  })
  it('explain what is wrong with files that cannot be opened', () => {
    expect(() => parseProject('{"app":')).toThrow(/damaged/)
    expect(() => parseProject('[]')).toThrow(/not a FilmFlora project/)
    expect(() => parseProject('{"app":"Other","version":1}')).toThrow(/not a FilmFlora project/)
    expect(() => parseProject(JSON.stringify({ ...file(), version: PROJECT_VERSION + 1 }))).toThrow(/newer version/)
    expect(() => parseProject(JSON.stringify({ ...file(), sequence: { resolution: { width: -1, height: 2 } } }))).toThrow(/timeline .* damaged/)
  })
  it('leave out damaged clips and media and keep the rest', () => {
    const f = file() as unknown as { sequence: { clips: unknown[] }; media: unknown[] }
    const good = f.sequence.clips.length
    f.sequence.clips.push(null, 7, { id: 'x' }, { ...(f.sequence.clips[0] as object), id: 'y', duration: 'long' }, { ...(f.sequence.clips[0] as object), id: 'z', trackId: 'nowhere' })
    f.media.push({ id: 3 }, { id: 'b', type: 'video' }, 'x')
    const p = parseProject(JSON.stringify(f))
    expect(p.sequence.clips).toHaveLength(good)
    expect(p.media.map((m) => m.id)).toEqual(['a'])
  })
  it('do not store previews, proxies or session addresses', () => {
    const p = parseProject(JSON.stringify(file({ media: [{ ...file().media[0], url: 'ffmedia://x', thumbUrl: 'ffmedia://t', proxy: { status: 'done', progress: 1 }, missing: 'gone' }] })))
    expect(p.media[0]).not.toHaveProperty('url')
    expect(p.media[0]).not.toHaveProperty('proxy')
    expect(p.media[0]).not.toHaveProperty('missing')
  })
})

describe('shortcuts', () => {
  beforeEach(resetShortcuts)
  const key = (k: string, code: string, m: Partial<Record<'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey', boolean>> = {}) => comboOf({ key: k, code, ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, ...m })
  it('reads key presses on different layouts', () => {
    expect(key('z', 'KeyZ', { ctrlKey: true })).toBe('Mod+Z')
    expect(key('Z', 'KeyZ', { ctrlKey: true, shiftKey: true })).toBe('Mod+Shift+Z')
    expect(key('y', 'KeyZ', { ctrlKey: true })).toBe('Mod+Y') // QWERTZ: what is printed counts
    expect(key('я', 'KeyZ', { ctrlKey: true })).toBe('Mod+Z') // Cyrillic: the position counts
    expect(key('+', 'Equal', { shiftKey: true })).toBe('+')
    expect(key(' ', 'Space')).toBe('Space')
    expect(key('Control', 'ControlLeft', { ctrlKey: true })).toBeNull()
  })
  it('has an action for every entry, and no two with the same keys', () => {
    for (const s of SHORTCUTS) expect(ACTIONS[s.id], s.id).toBeTypeOf('function')
    const all = SHORTCUTS.flatMap((s) => s.keys)
    expect(new Set(all).size).toBe(all.length)
  })
  it('moves a combination to its new action and remembers it', () => {
    expect(assignShortcut('marker', 'Mod+B').takenFrom?.id).toBe('split')
    expect(actionFor('Mod+B')).toBe('marker')
    expect(keysOf('split')).toEqual([])
    expect(JSON.parse(store.get('filmflora.prefs')!).shortcuts.marker).toEqual(['Mod+B'])
    expect(assignShortcut('marker', 'Escape').error).toBeTruthy()
    clearShortcut('marker')
    expect(actionFor('Mod+B')).toBeUndefined()
    resetShortcuts()
    expect(actionFor('Mod+B')).toBe('split')
  })
  it('labels the plus key', () => {
    expect(comboLabel('Mod++')).toBe('Ctrl++')
    expect(comboLabel('+')).toBe('+')
    expect(comboLabel('Shift+Delete')).toBe('Shift+Del')
  })
})

describe('templates', () => {
  it.each(PROJECT_TEMPLATES.map((p) => [p.name, p] as const))('%s uses only things that exist', (_n, p) => {
    for (const t of p.titles) expect(titleNamed(t.name), t.name).toBeDefined()
    for (const s of p.slots) {
      if (s.tr) expect(TRANSITIONS.has(s.tr), s.tr).toBe(true)
      if (s.fx) expect(EFFECTS.has(s.fx), s.fx).toBe(true)
      if (s.filter) expect(FILTERS.has(s.filter), s.filter).toBe(true)
    }
    for (const b of p.back ?? []) expect(STOCK.some((x) => x.name === b.name), b.name).toBe(true)
    expect(LIBRARY_ITEMS.some((i) => i.kind === 'audio' && i.name === p.music), p.music).toBe(true)
    const seq = buildTemplate(p)
    expect(placeholders(seq).map((c) => c.placeholder)).toEqual(p.slots.map((_, i) => i + 1))
    for (const c of seq.clips) {
      for (const [k, v] of Object.entries(c.props)) {
        const spec = (PROPS as Record<string, { options?: readonly string[]; min?: number; max?: number }>)[k]
        expect(spec, k).toBeDefined()
        if (spec.options) expect(spec.options, k).toContain(v)
      }
      // Nothing overlaps on a track.
      const next = seq.clips.filter((x) => x.trackId === c.trackId && x.start > c.start).sort((a, b) => a.start - b.start)[0]
      if (next) expect(next.start).toBeGreaterThanOrEqual(c.start + c.duration - 1e-6)
    }
  })
})

describe('languages', () => {
  it('have a text in every column', () => {
    const rows = STRINGS.trim().split('\n').map((r) => r.split('|'))
    for (const r of rows) {
      expect(r, r[0]).toHaveLength(COLUMNS.length + 1)
      expect(r.every((x) => x.trim()), r[0]).toBe(true)
    }
    expect(new Set(rows.map((r) => r[0])).size).toBe(rows.length)
  })
  it('translate what is shown and leave names alone', () => {
    const p = { title: 'Save', children: ['Export', 3, ' Cancel'], value: 'Save' }
    expect(translateProps('b', p)).toBe(p)
    setPrefs({ language: 'de' })
    expect(translateProps('b', p)).toEqual({ title: 'Speichern', children: ['Exportieren', 3, ' Abbrechen'], value: 'Save' })
    expect(translateProps('b', { translate: 'no', children: 'Export' })).toEqual({ translate: 'no', children: 'Export' })
    expect(translateProps(() => null, { title: 'Crop', children: 'Crop' })).toEqual({ title: 'Crop', children: 'Zuschneiden' })
    setPrefs({ language: 'en' })
    expect(prefs().language).toBe('en')
  })
})
