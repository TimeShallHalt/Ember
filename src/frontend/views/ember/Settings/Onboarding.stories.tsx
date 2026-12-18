import type { Meta, StoryObj } from '@storybook/react-vite'
import { Onboarding } from './Onboarding'

const meta = {
  title: 'Screens/Onboarding',
  component: Onboarding,
  args: { initialStep: 1 },
  decorators: [
    (Story) => (
      <div style={{ height: '100vh' }}>
        <Story />
      </div>
    )
  ],
  parameters: { layout: 'fullscreen', demo: 'none' }
} satisfies Meta<typeof Onboarding>
export default meta
type Story = StoryObj<typeof meta>

export const Welcome: Story = {}
export const Connect: Story = { args: { initialStep: 2 } }
export const OneAccount: Story = {
  args: { initialStep: 2 },
  parameters: { demo: 'one' }
}
export const AllAccounts: Story = {
  args: { initialStep: 2 },
  parameters: { demo: 'all' }
}
export const Loading: Story = {
  args: { initialStep: 2 },
  parameters: { state: 'loading' }
}
export const Error: Story = {
  args: { initialStep: 2 },
  parameters: { state: 'error' }
}
export const Offline: Story = {
  args: { initialStep: 2 },
  parameters: { state: 'offline' }
}
export const ScanFolders: Story = { args: { initialStep: 3 } }
export const Appearance: Story = { args: { initialStep: 4 } }
