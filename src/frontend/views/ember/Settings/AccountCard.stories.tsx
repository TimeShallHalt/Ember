import type { Meta, StoryObj } from '@storybook/react-vite'
import type { ComponentProps } from 'react'
import { mockAccounts } from 'frontend/shell/mock'
import { useEmber } from 'frontend/shell/useEmber'
import { AccountCard, Accounts } from './AccountCard'
import './settings.css'

const accounts = mockAccounts()
const epic = accounts[0]
const steam = accounts[2]

function Example(props: ComponentProps<typeof AccountCard>) {
  const { accounts } = useEmber()
  const account = accounts.find(
    (item) => item.provider === props.account.provider
  )
  return (
    <AccountCard
      {...props}
      account={account && !props.account.syncing ? account : props.account}
    />
  )
}

const meta = {
  title: 'Components/AccountCard',
  component: AccountCard,
  render: (args) => <Example {...args} />,
  args: { account: epic },
  decorators: [
    (Story) => (
      <div style={{ maxWidth: 820 }}>
        <Story />
      </div>
    )
  ],
  tags: ['autodocs'],
  parameters: {
    docs: {
      description: {
        component:
          'Connect a store, refresh its library or sign out. The compact variant is used in onboarding. The Steam form never reads a saved key back into the renderer.'
      }
    }
  }
} satisfies Meta<typeof AccountCard>
export default meta
type Story = StoryObj<typeof meta>

export const Connected: Story = {}
export const Disconnected: Story = { parameters: { demo: 'none' } }
export const Syncing: Story = { args: { account: { ...epic, syncing: true } } }
export const SteamKey: Story = { args: { account: steam } }
export const Onboarding: Story = {
  args: { compact: true },
  parameters: { demo: 'none' }
}
export const CompactConnected: Story = { args: { compact: true } }
export const Loading: Story = {
  render: () => <Accounts />,
  parameters: { state: 'loading' }
}
export const Empty: Story = {
  render: () => <Accounts />,
  parameters: { demo: 'none', state: 'empty' }
}
export const Error: Story = {
  render: () => <Accounts />,
  parameters: { state: 'error' }
}
export const Offline: Story = { parameters: { state: 'offline' } }
