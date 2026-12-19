import { mergeConfig } from 'vitest/config'
import e2e from './vitest.e2e.config.mts'

// Tests of the finished Windows build in release/ (run `npm run dist:win` first).
const config = mergeConfig(e2e, {})
config.test!.include = ['tests/packaged/**/*.test.ts']
export default config
