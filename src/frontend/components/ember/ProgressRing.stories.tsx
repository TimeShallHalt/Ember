import type { Meta, StoryObj } from '@storybook/react-vite'
import { ProgressRing } from './index'
import { Download } from 'lucide-react'

const meta = {
  title: 'Components/ProgressRing',
  component: ProgressRing,
  tags: ['autodocs'],
  parameters: {
    layout: 'centered',
    docs: {
      description: {
        component:
          'A percentage ring with a replaceable central label. Sizes below 60 pixels omit the default numeral.'
      }
    }
  },
  args: { label: 'Download progress', value: 42 }
} satisfies Meta<typeof ProgressRing>
export default meta
type Story = StoryObj<typeof meta>

export const Downloading: Story = {}
export const Empty: Story = { args: { value: 0 } }
export const Complete: Story = { args: { value: 100 } }
export const Toolbar: Story = {
  args: { size: 32, children: <Download size={16} /> }
}
