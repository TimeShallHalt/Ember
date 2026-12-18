import type { Meta, StoryObj } from '@storybook/react-vite'
import { Sheet, Button, FilterChip } from './index'
import { useState } from 'react'

const meta = {
  title: 'Components/Sheet',
  component: Sheet,
  tags: ['autodocs'],
  parameters: {
    layout: 'centered',
    docs: {
      description: {
        component:
          'A 480-pixel modal panel aligned to the right edge. The same focus and dismissal rules apply as for a dialog.'
      }
    }
  },
  args: {
    open: false,
    title: 'Filters',
    children: 'Installed',
    onClose: () => undefined
  },
  render: function Preview(args, context) {
    const [open, setOpen] = useState(args.open && context.viewMode === 'story')
    const [installed, setInstalled] = useState(true)
    return (
      <>
        <Button onClick={() => setOpen(true)}>Open filters</Button>
        <Sheet {...args} open={open} onClose={() => setOpen(false)}>
          <FilterChip
            active={installed}
            onClick={() => setInstalled(!installed)}
          >
            {args.children}
          </FilterChip>
          <div className="e-modal__actions">
            <Button onClick={() => setOpen(false)}>Done</Button>
          </div>
        </Sheet>
      </>
    )
  }
} satisfies Meta<typeof Sheet>
export default meta
type Story = StoryObj<typeof meta>

export const Closed: Story = {}
export const Open: Story = { args: { open: true } }
