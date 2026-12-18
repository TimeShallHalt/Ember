import type { StorybookConfig } from '@storybook/react-vite'
import path from 'node:path'
import svgr from 'vite-plugin-svgr'
import { mergeConfig } from 'vite'

const config: StorybookConfig = {
  framework: '@storybook/react-vite',
  addons: ['@storybook/addon-docs'],
  stories: [
    '../src/frontend/components/ember/**/*.stories.tsx',
    '../src/frontend/shell/**/*.stories.tsx',
    '../src/frontend/views/ember/**/*.stories.tsx'
  ],
  staticDirs: [
    { from: '../public/demo', to: '/demo' },
    { from: '../public/ember.svg', to: '/ember.svg' }
  ],
  viteFinal: (config) =>
    Promise.resolve(
      mergeConfig(config, {
        publicDir: false,
        plugins: [svgr()],
        resolve: {
          alias: {
            common: path.resolve('src/common'),
            frontend: path.resolve('src/frontend')
          }
        }
      })
    )
}
export default config
