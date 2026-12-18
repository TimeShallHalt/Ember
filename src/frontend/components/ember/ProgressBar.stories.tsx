import type { Meta, StoryObj } from '@storybook/react-vite'
import { ProgressBar } from './index'

const meta = {
  title: 'Components/ProgressBar',
  component: ProgressBar,
  tags: ['autodocs'],
  parameters: {
    layout: 'padded',
    docs: {
      description: {
        component:
          'A four-pixel progress bar. Pass percentages in the range 0–100. Omit the value while the total is unknown.'
      }
    }
  },
  args: { label: 'Download progress' }
} satisfies Meta<typeof ProgressBar>
export default meta
type Story = StoryObj<typeof meta>

export const Indeterminate: Story = {}
export const Empty: Story = { args: { value: 0 } }
export const Downloading: Story = { args: { value: 42 } }
export const Complete: Story = { args: { value: 100 } }
