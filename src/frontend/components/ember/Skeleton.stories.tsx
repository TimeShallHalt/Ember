import type { Meta, StoryObj } from '@storybook/react-vite'
import { Skeleton } from './index'

const meta = {
  title: 'Components/Skeleton',
  component: Skeleton,
  tags: ['autodocs'],
  parameters: {
    layout: 'padded',
    docs: {
      description: {
        component:
          'Reserve space while loading. Skeletons are decorative, so label the loading region with aria-busy.'
      }
    }
  }
} satisfies Meta<typeof Skeleton>
export default meta
type Story = StoryObj<typeof meta>

export const Text: Story = { args: { variant: 'text', style: { width: 240 } } }
export const Row: Story = { args: { variant: 'row' } }
export const Card: Story = { args: { variant: 'card', style: { width: 220 } } }
export const Hero: Story = { args: { variant: 'hero' } }
