import type { Meta, StoryObj } from '@storybook/react-vite'
import { ProviderMark } from './index'

const meta = {
  title: 'Components/ProviderMark',
  component: ProviderMark,
  tags: ['autodocs'],
  parameters: {
    layout: 'centered',
    docs: {
      description: {
        component:
          'Monochrome provider glyphs inherit the text colour. Set label only when the glyph stands alone.'
      }
    }
  },
  args: { provider: 'epic', size: 36 }
} satisfies Meta<typeof ProviderMark>
export default meta
type Story = StoryObj<typeof meta>

export const Epic: Story = { args: { label: 'Epic Games' } }
export const Gog: Story = { args: { provider: 'gog', label: 'GOG' } }
export const Amazon: Story = {
  args: { provider: 'amazon', label: 'Amazon Games' }
}
export const Steam: Story = { args: { provider: 'steam', label: 'Steam' } }
export const Itch: Story = { args: { provider: 'itchio', label: 'itch.io' } }
export const Humble: Story = {
  args: { provider: 'humble', label: 'Humble Bundle' }
}
export const Astral: Story = {
  args: { provider: 'astral', label: 'AstralGames' }
}
export const Local: Story = { args: { provider: 'local', label: 'Local' } }
