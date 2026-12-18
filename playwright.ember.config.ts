import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './e2e',
  testMatch: 'ember-live.spec.ts',
  outputDir: './playwright-report/ember-live',
  timeout: 90_000,
  expect: { timeout: 12_000 },
  workers: 1,
  reporter: 'list'
})
