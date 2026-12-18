import type { Meta, StoryObj } from '@storybook/react-vite'
import { ErrorState } from './index'

const meta = {
  title: 'Components/ErrorState',
  component: ErrorState,
  tags: ['autodocs'],
  parameters: {
    layout: 'centered',
    docs: {
      description: {
        component:
          'An assertive alert with a danger icon and optional retry action.'
      }
    }
  },
  args: { onRetry: () => undefined }
} satisfies Meta<typeof ErrorState>
export default meta
type Story = StoryObj<typeof meta>

export const StoreUnavailable: Story = {}
export const InstallFailed: Story = {
  args: { title: 'Install failed. Check your connection and try again.' }
}
export const AuthFailed: Story = {
  args: {
    title: "Couldn't connect. Try again, or check the account settings.",
    onRetry: undefined
  }
}
