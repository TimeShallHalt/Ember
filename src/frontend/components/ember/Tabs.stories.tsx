import type { Meta, StoryObj } from '@storybook/react-vite'
import { Tabs } from './index'
import { useState } from 'react'
const items = [
  { value: 'overview', label: 'Overview' },
  { value: 'dlc', label: 'DLC' },
  { value: 'achievements', label: 'Achievements' },
  { value: 'activity', label: 'Activity' }
]

const meta = {
  title: 'Components/Tabs',
  component: Tabs,
  tags: ['autodocs'],
  parameters: {
    layout: 'centered',
    docs: {
      description: {
        component:
          'A single tab stop. Left and right arrows, Home and End move focus and choose an enabled tab.'
      }
    }
  },
  args: {
    value: 'overview',
    label: 'Game details',
    items,
    onChange: () => undefined
  },
  render: function Preview(args) {
    const [selected, setSelected] = useState(args.value)
    return <Tabs {...args} value={selected} onChange={setSelected} />
  }
} satisfies Meta<typeof Tabs>
export default meta
type Story = StoryObj<typeof meta>

export const Overview: Story = {}
export const Activity: Story = { args: { value: 'activity' } }
export const DisabledOption: Story = {
  args: {
    items: items.map((item) => ({ ...item, disabled: item.value === 'dlc' }))
  }
}
