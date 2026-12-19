/**
 * Drag-and-drop payloads from the library to the timeline.
 * `dataTransfer` contents are unreadable during dragover, so the active payload
 * is also kept in module state to drive drop-target highlighting.
 */
import type { DragEvent } from 'react'

export const DND_MIME = 'application/x-filmflora-asset'

export type DragPayload = { source: 'library'; itemId: string; kind: string } | { source: 'media'; assetId: string; kind: string }

let active: DragPayload | null = null

export function startDrag(e: DragEvent, payload: DragPayload): void {
  active = payload
  e.dataTransfer.setData(DND_MIME, JSON.stringify(payload))
  e.dataTransfer.effectAllowed = 'copy'
}

export function endDrag(): void {
  active = null
}

export function activeDrag(): DragPayload | null {
  return active
}

export function readDrop(e: DragEvent): DragPayload | null {
  const raw = e.dataTransfer.getData(DND_MIME)
  if (!raw) return null
  try {
    return JSON.parse(raw) as DragPayload
  } catch {
    return null
  }
}

/** Kinds that are applied onto an existing clip rather than placed on a track. */
export const isClipModifier = (kind: string): boolean => kind === 'effect' || kind === 'filter' || kind === 'transition'
