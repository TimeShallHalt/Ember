import type { Meta, StoryObj } from '@storybook/react-vite'
import { within } from '@testing-library/dom'
import { AccountSwitcher } from './TopBar'
import './shell.css'

const meta = {
  title: 'Components/AccountSwitcher',
  component: AccountSwitcher,
  tags: ['autodocs'],
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'Select the avatar to inspect connected accounts. Selecting a provider opens its store or filters the library to its games. Signing out of all accounts asks for confirmation.'
      }
    }
  },
  decorators: [
    (Story) => (
      <div
        style={{
          display: 'flex',
          justifyContent: 'flex-end',
          padding: 24,
          height: '100vh'
        }}
      >
        <div>
          <Story />
        </div>
      </div>
    )
  ]
} satisfies Meta<typeof AccountSwitcher>
export default meta
type Story = StoryObj<typeof meta>
const opened: Story['play'] = async ({ canvasElement }) => {
  const button = await within(canvasElement).findByRole('button', {
    name: 'Account switcher'
  })
  button.click()
}
export const Closed: Story = {}
export const Connected: Story = { play: opened }
export const SingleAccount: Story = {
  play: opened,
  parameters: { demo: 'one' }
}
export const Loading: Story = { play: opened, parameters: { state: 'loading' } }
export const Empty: Story = {
  play: opened,
  parameters: { state: 'empty', demo: 'none' }
}
export const Offline: Story = { play: opened, parameters: { state: 'offline' } }
export const Failed: Story = { play: opened, parameters: { state: 'error' } }
