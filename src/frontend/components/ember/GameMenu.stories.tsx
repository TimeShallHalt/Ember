import type { Meta, StoryObj } from '@storybook/react-vite'
import { GameMenu } from './index'
import { mockGames } from 'frontend/shell/mock'
const games = mockGames()

const meta = {
  title: 'Components/GameMenu',
  component: GameMenu,
  tags: ['autodocs'],
  parameters: {
    layout: 'centered',
    docs: {
      description: {
        component:
          'The same menu is available from cards, rows and game details. Commands depend on the provider and the installation state.'
      }
    }
  },
  args: { game: games[0] }
} satisfies Meta<typeof GameMenu>
export default meta
type Story = StoryObj<typeof meta>

export const Installed: Story = {}
export const NotOwned: Story = { args: { game: games[1] } }
export const ReadOnly: Story = { args: { game: games[2] } }
export const Small: Story = { args: { size: 'sm' } }
