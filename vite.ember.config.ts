import { defineConfig } from 'vite'
import path from 'node:path'
import svgr from 'vite-plugin-svgr'

export default defineConfig(({ mode }) => ({
  resolve: {
    alias: ['frontend', 'common'].map((find) => ({
      find,
      replacement: path.resolve('src', find)
    }))
  },
  esbuild: { jsx: 'automatic' },
  plugins: [svgr()],
  server:
    mode === 'test'
      ? {
          host: '127.0.0.1',
          port: 5174,
          strictPort: true,
          hmr: false,
          watch: null
        }
      : {
          host: '127.0.0.1',
          port: 5173,
          strictPort: true,
          watch: {
            ignored: [
              '**/src/backend/**',
              '**/screenshots/**',
              '**/build/**',
              '**/dist/**',
              '**/meta/**',
              '**/storybook-static/**',
              '**/test-results/**',
              '**/ember-test-results/**',
              '**/playwright-report/**',
              '**/e2e/**'
            ]
          }
        }
}))
