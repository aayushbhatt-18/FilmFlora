import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { MODELS, type ModelId } from '@shared/ai'

/**
 * Tests that run real AI models use the files in FILMFLORA_TEST_MODELS (a
 * folder with the catalog's file names) and are skipped when it isn't set.
 */
export const MODEL_DIR = process.env['FILMFLORA_TEST_MODELS'] ?? ''
export const modelFiles = (id: ModelId): string[] => MODELS.find((m) => m.id === id)!.files.map((f) => join(MODEL_DIR, f.name))
export const haveModels = (...ids: ModelId[]): boolean => !!MODEL_DIR && ids.every((id) => modelFiles(id).every((f) => existsSync(f)))
