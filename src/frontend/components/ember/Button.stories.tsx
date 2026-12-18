import type { Meta, StoryObj } from '@storybook/react-vite'
import { Button } from './index'
import { Play, X } from 'lucide-react'

const meta = {
  title: 'Components/Button',
  component: Button,
  tags: ['autodocs'],
  parameters: {
    layout: 'centered',
    docs: {
      description: {
        component:
          'Use the primary style for one main action. Ghost and secondary styles support it. A labelled icon alone receives a square hit target.'
      }
    }
  },
  args: { children: 'Install' }
} satisfies Meta<typeof Button>
export default meta
type Story = StoryObj<typeof meta>

export const Primary: Story = {}
export const Ghost: Story = { args: { variant: 'ghost', children: 'Cancel' } }
export const Secondary: Story = {
  args: { variant: 'secondary', children: 'Show in folder' }
}
export const Danger: Story = {
  args: { variant: 'danger', children: 'Uninstall' }
}
export const Disabled: Story = { args: { disabled: true } }
export const Small: Story = { args: { size: 'sm' } }
export const Large: Story = {
  args: {
    size: 'lg',
    children: (
      <>
        <Play fill="currentColor" /> Play
      </>
    )
  }
}
export const IconOnly: Story = {
  args: { variant: 'secondary', 'aria-label': 'Close', children: <X /> }
}
