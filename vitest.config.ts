import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: { alias: { '@shared': resolve('src/shared') } },
  test: { setupFiles: ['src/testLanguage.ts'], include: ['src/**/*.test.ts', 'src/**/*.test.tsx'] }
})
