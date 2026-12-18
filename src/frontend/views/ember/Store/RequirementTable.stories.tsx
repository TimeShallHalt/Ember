import type { Meta, StoryObj } from '@storybook/react-vite'
import { mockGames } from 'frontend/shell/mock'
import { RequirementTable } from './RequirementTable'

const { requirements } = mockGames()[0]
const meta = {
  title: 'Components/RequirementTable',
  component: RequirementTable,
  tags: ['autodocs'],
  parameters: {
    docs: {
      description: {
        component:
          'Each operating system lists only tiers supplied by the provider. Use arrow keys to switch between platforms. Missing requirements omit the table.'
      }
    }
  },
  args: { requirements },
  decorators: [
    (Story) => (
      <div style={{ maxWidth: 780 }}>
        <Story />
      </div>
    )
  ]
} satisfies Meta<typeof RequirementTable>
export default meta
type Story = StoryObj<typeof meta>

export const BothPlatforms: Story = {}
export const LinuxOnly: Story = {
  args: { requirements: { linux: requirements?.linux } }
}
export const WindowsOnly: Story = {
  args: { requirements: { windows: requirements?.windows } }
}
export const MinimumOnly: Story = {
  args: { requirements: { windows: requirements?.windows?.slice(0, 1) } }
}
export const Empty: Story = { args: { requirements: undefined } }
