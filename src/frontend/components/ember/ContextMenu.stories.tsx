import type { Meta, StoryObj } from '@storybook/react-vite'
import { ContextMenu, Button } from './index'
import { useState } from 'react'
import { Play, Settings, Trash2 } from 'lucide-react'
const items = [
  { label: 'Play', icon: <Play />, onClick: () => undefined },
  { label: 'Game settings', icon: <Settings />, onClick: () => undefined },
  {
    label: 'Uninstall',
    icon: <Trash2 />,
    danger: true,
    onClick: () => undefined
  }
]

const meta = {
  title: 'Components/ContextMenu',
  component: ContextMenu,
  tags: ['autodocs'],
  parameters: {
    layout: 'centered',
    docs: {
      description: {
        component:
          'Open at a pointer or keyboard location. Up and down arrows skip disabled items. Home and End jump directly to the limits. Escape restores focus.'
      }
    }
  },
  args: { x: 48, y: 48, items, onClose: () => undefined },
  render: function Preview(args, context) {
    const [open, setOpen] = useState(context.viewMode === 'story')
    return (
      <>
        <Button
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen(true)}
        >
          Show actions
        </Button>
        {open && <ContextMenu {...args} onClose={() => setOpen(false)} />}
      </>
    )
  }
} satisfies Meta<typeof ContextMenu>
export default meta
type Story = StoryObj<typeof meta>

export const Open: Story = {}
export const DisabledItem: Story = {
  args: {
    items: items.map((item, index) => ({ ...item, disabled: index === 1 }))
  }
}
export const BottomEdge: Story = { args: { x: 5000, y: 5000 } }
