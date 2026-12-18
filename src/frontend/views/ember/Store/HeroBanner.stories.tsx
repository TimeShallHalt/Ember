import type { Meta, StoryObj } from '@storybook/react-vite'
import { mockGames } from 'frontend/shell/mock'
import { HeroBanner } from './HeroBanner'
import { Home } from './Home'

const slides = mockGames().filter((game) => game.featured)
const meta = {
  title: 'Components/HeroBanner',
  component: HeroBanner,
  tags: ['autodocs'],
  parameters: {
    docs: {
      description: {
        component:
          'The featured title links to its detail page. Rotation pauses on hover, focus or when the window is hidden. With reduced motion enabled, use the dots or arrow keys to select a game.'
      }
    }
  },
  args: { games: slides },
  decorators: [
    (Story) => (
      <div style={{ containerType: 'inline-size', maxWidth: 1120 }}>
        <Story />
      </div>
    )
  ]
} satisfies Meta<typeof HeroBanner>
export default meta
type Story = StoryObj<typeof meta>

export const Carousel: Story = {}
export const Installed: Story = { args: { games: [slides[0]] } }
export const Unowned: Story = { args: { games: [slides[1]] } }
export const TextTitle: Story = { args: { games: [slides[2]] } }
export const NoArt: Story = {
  args: {
    games: [
      {
        ...slides[0],
        heroUrl: undefined,
        coverUrl: undefined,
        capsuleUrl: undefined,
        logoUrl: undefined
      }
    ]
  }
}
export const Loading: Story = {
  render: () => <Home />,
  parameters: { state: 'loading' }
}
export const Empty: Story = {
  render: () => <Home />,
  parameters: { state: 'empty', demo: 'none' }
}
export const Error: Story = {
  render: () => <Home />,
  parameters: { state: 'error' }
}
export const Offline: Story = { parameters: { state: 'offline' } }
