import type { Meta } from '@storybook/react-vite'
import { GameCard, type GameCardProps } from './index'
import type { ViewState } from 'frontend/shell/useEmber'
import { mockGames } from 'frontend/shell/mock'
const games = mockGames()

const meta = {
  title: 'Components/GameCard',
  component: GameCard,
  tags: ['autodocs'],
  parameters: {
    layout: 'centered',
    docs: {
      description: {
        component:
          'Open a title with Enter, use Space for the provider action, or Shift+F10 for the game menu. Both aspect ratios reserve space while art loads.'
      }
    }
  },
  decorators: [
    (Story, context) => (
      <div style={{ width: context.args.variant === 'wide' ? 320 : 220 }}>
        <Story />
      </div>
    )
  ]
} satisfies Meta<typeof GameCard>
export default meta
type Story = { args: GameCardProps; parameters?: { state: ViewState } }

export const Portrait: Story = { args: { game: games[0] } }
export const Wide: Story = { args: { game: games[2], variant: 'wide' } }
export const Deal: Story = { args: { game: games[1] } }
export const Trending: Story = { args: { game: games[1], showDiscount: false } }
export const NotInstalled: Story = { args: { game: games[7] } }
export const Placeholder: Story = {
  args: { game: { ...games[0], coverUrl: undefined, capsuleUrl: undefined } }
}
export const LoadingPortrait: Story = { args: { skeleton: true } }
export const LoadingWide: Story = { args: { skeleton: true, variant: 'wide' } }
export const Offline: Story = {
  args: { game: games[0] },
  parameters: { state: 'offline' }
}
