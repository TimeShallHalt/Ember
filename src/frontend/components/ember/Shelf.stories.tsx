import type { Meta, StoryObj } from '@storybook/react-vite'
import { Shelf, GameCard } from './index'
import { mockGames } from 'frontend/shell/mock'
const games = mockGames()
  .filter((game) => game.installed)
  .slice(0, 10)
const wide = games.map((game) => (
  <GameCard game={game} key={game.id} variant="wide" />
))
const portrait = games.map((game) => <GameCard game={game} key={game.id} />)

const meta = {
  title: 'Components/Shelf',
  component: Shelf,
  tags: ['autodocs'],
  parameters: {
    layout: 'padded',
    docs: {
      description: {
        component:
          'Horizontal shelves scroll by snap points. Use left and right within a shelf, up and down between shelves. Home and End reach the first and last card.'
      }
    }
  },
  args: { title: 'Continue playing', children: wide }
} satisfies Meta<typeof Shelf>
export default meta
type Story = StoryObj<typeof meta>

export const Wide: Story = {}
export const Portrait: Story = {
  args: { title: 'New & trending', children: portrait }
}
export const NoOverflow: Story = { args: { children: wide.slice(0, 1) } }
export const Loading: Story = {
  args: {
    children: Array.from({ length: 6 }, (_, index) => (
      <GameCard skeleton variant="wide" key={index} />
    ))
  }
}
export const Keyboard: Story = {
  render: (args) => (
    <div style={{ display: 'grid', gap: 32 }}>
      <Shelf {...args} />
      <Shelf title="New & trending">{portrait}</Shelf>
    </div>
  )
}
