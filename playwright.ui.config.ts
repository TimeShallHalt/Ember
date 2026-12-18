import { defineConfig } from '@playwright/test'

const port = Number(process.env.EMBER_TEST_PORT || 5174)
if (!Number.isInteger(port) || port < 1024 || port > 65535)
  throw new Error('Invalid test port.')
const url = 'http://127.0.0.1:' + port + '/'

export default defineConfig({
  testDir: './e2e/ember-ui',
  use: {
    baseURL: url,
    viewport: { width: 1440, height: 960 },
    trace: 'retain-on-failure'
  },
  workers: 3,
  reporter: 'list',
  webServer: {
    command:
      'node node_modules/vite/bin/vite.js --config vite.ember.config.ts --mode test --port ' +
      port,
    url,
    reuseExistingServer: false,
    timeout: 30000
  }
})
