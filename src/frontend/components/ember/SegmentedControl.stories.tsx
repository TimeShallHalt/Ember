import type { Meta, StoryObj } from '@storybook/react-vite'
import { SegmentedControl } from './index'
import { useState } from 'react'
import { LayoutGrid, List } from 'lucide-react'
const options = [
  { value: 'grid', label: 'Grid', icon: <LayoutGrid size={16} /> },
  { value: 'list', label: 'List', icon: <List size={16} /> }
]

const meta = {
  title: 'Components/SegmentedControl',
  component: SegmentedControl,
  tags: ['autodocs'],
  parameters: {
    layout: 'centered',
    docs: {
      description: {
        component:
          'A compact radio group. Left and right cycle available choices without adding tab stops. Up and down leave the row for controller navigation.'
      }
    }
  },
  args: { value: 'grid', label: 'View', options, onChange: () => undefined },
  render: function Preview(args) {
    const [selected, setSelected] = useState(args.value)
    return (
      <SegmentedControl {...args} value={selected} onChange={setSelected} />
    )
  }
} satisfies Meta<typeof SegmentedControl>
export default meta
type Story = StoryObj<typeof meta>

export const Grid: Story = {}
export const ListView: Story = { args: { value: 'list' } }
export const DisabledOption: Story = {
  args: { options: [options[0], { ...options[1], disabled: true }] }
}
