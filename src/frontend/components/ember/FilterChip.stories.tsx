import type { Meta, StoryObj } from '@storybook/react-vite'
import { FilterChip } from './index'
import { useState } from 'react'

const meta = {
  title: 'Components/FilterChip',
  component: FilterChip,
  tags: ['autodocs'],
  parameters: {
    layout: 'centered',
    docs: {
      description: {
        component:
          'A toggle with an optional count. The pressed state is exposed to assistive technology.'
      }
    }
  },
  args: { active: false, children: 'Installed' },
  render: function Toggle(args) {
    const [active, setActive] = useState(args.active)
    return (
      <FilterChip
        {...args}
        active={active}
        onClick={() => setActive(!active)}
      />
    )
  }
} satisfies Meta<typeof FilterChip>
export default meta
type Story = StoryObj<typeof meta>

export const Unselected: Story = {}
export const Selected: Story = { args: { active: true } }
export const WithCount: Story = { args: { count: 34 } }
export const Disabled: Story = { args: { disabled: true, count: 0 } }
