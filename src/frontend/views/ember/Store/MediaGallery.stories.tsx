import { findByRole } from '@testing-library/dom'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { mockGames } from 'frontend/shell/mock'
import { MediaGallery } from './MediaGallery'

const [game] = mockGames()
const meta = {
  title: 'Components/MediaGallery',
  component: MediaGallery,
  tags: ['autodocs'],
  parameters: {
    docs: {
      description: {
        component:
          'The media strip reserves 16:9 thumbnails. Open a screenshot, move with Left and Right, then press Escape to return to the initiating thumbnail. With no media the strip disappears.'
      }
    }
  },
  args: { title: game.title, items: game.gallery },
  decorators: [
    (Story) => (
      <div style={{ maxWidth: 780 }}>
        <Story />
      </div>
    )
  ]
} satisfies Meta<typeof MediaGallery>
export default meta
type Story = StoryObj<typeof meta>

export const Strip: Story = {}
export const SingleImage: Story = { args: { items: game.gallery.slice(0, 1) } }
export const Lightbox: Story = {
  play: async ({ canvasElement }) => {
    const thumb = await findByRole(canvasElement, 'button', {
      name: 'Open screenshot 1'
    })
    thumb.click()
  }
}
export const Unavailable: Story = {
  args: { items: [{ kind: 'image', url: 'data:image/png;base64,AA==' }] }
}
export const Empty: Story = { args: { items: [] } }
export const Offline: Story = { parameters: { state: 'offline' } }
