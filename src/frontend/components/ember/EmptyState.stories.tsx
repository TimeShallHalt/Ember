import type { Meta, StoryObj } from '@storybook/react-vite'
import { EmptyState, Button } from './index'
import { WifiOff } from 'lucide-react'

const meta = {
  title: 'Components/EmptyState',
  component: EmptyState,
  tags: ['autodocs'],
  parameters: {
    layout: 'centered',
    docs: {
      description: {
        component:
          'Explain why no content is present. Offer one relevant action if the user can resolve it.'
      }
    }
  },
  args: {
    title: 'Your library is empty.',
    body: 'Connect an account to get started.',
    action: <Button>Connect an account</Button>
  }
} satisfies Meta<typeof EmptyState>
export default meta
type Story = StoryObj<typeof meta>

export const NoGames: Story = {}
export const NoMatches: Story = {
  args: {
    title: 'No games match these filters.',
    body: undefined,
    action: <Button variant="secondary">Clear filters</Button>
  }
}
export const NoDownloads: Story = {
  args: {
    title: 'Nothing downloading right now.',
    body: undefined,
    action: <Button>Browse store</Button>
  }
}
export const Offline: Story = {
  args: {
    title: 'No cached games available.',
    body: undefined,
    icon: <WifiOff />,
    action: undefined
  }
}
