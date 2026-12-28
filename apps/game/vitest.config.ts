import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  // what a level's program imports, so a test can play one from programs/
  resolve: { alias: { '@apex/program': fileURLToPath(new URL('./src/game/session/program.ts', import.meta.url)) } },
  test: {
    // a limit against hanging, not a measure of speed: five seconds is too few on a machine that also bakes
    testTimeout: 30_000,
    name: 'game',
    include: ['test/**/*.test.ts'],
  },
})
