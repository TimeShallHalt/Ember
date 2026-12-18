import { findByRole } from '@testing-library/dom'
import type { Meta, StoryObj } from '@storybook/react-vite'
import type { LocalGameInfo } from 'common/types/ember'
import { mockCandidate, mockLocalInfo } from 'frontend/shell/mock/localInfo'
import { LocalInfo } from './LocalInfo'

const local = { id: '413150', title: 'Stardew Valley' }
const native = mockLocalInfo(mockCandidate(local))
const meta = {
  title: 'Components/LocalInfo',
  component: LocalInfo,
  tags: ['autodocs'],
  parameters: {
    docs: {
      description: {
        component:
          'Catalog details describe a specific store edition. The player can review the sources, correct the match or remove it without removing the game. Missing DRM notices stay unknown.'
      }
    }
  },
  args: { game: { ...local, localInfo: native } },
  decorators: [
    (Story) => (
      <div style={{ maxWidth: 740 }}>
        <Story />
      </div>
    )
  ]
} satisfies Meta<typeof LocalInfo>
export default meta
type Story = StoryObj<typeof meta>

function example(info: LocalGameInfo): Story {
  return { args: { game: { ...local, localInfo: info } } }
}

export const NativeLinux: Story = {}
export const CommunityReports = example({
  ...mockLocalInfo(
    mockCandidate({ id: '653530', title: 'Return of the Obra Dinn' })
  ),
  manual: true
})
export const ReportedDrm = example(
  mockLocalInfo(mockCandidate({ id: '2358720', title: 'Black Myth: Wukong' }))
)
export const DrmFreeEdition = example(
  mockLocalInfo({
    source: 'gog',
    id: 'example',
    title: local.title,
    linux: true,
    url: 'https://www.gog.com/en/game/stardew_valley'
  })
)
export const Pending = example({ status: 'pending', revision: 1 })
export const Unmatched = example({ status: 'unmatched', revision: 1 })
export const LookupOff = example({ status: 'disabled', revision: 1 })
export const Cleared = example({ status: 'ignored', revision: 2 })
export const ErrorWithCache = example({ ...native, status: 'error' })
export const Offline: Story = { parameters: { state: 'offline' } }
export const ChangeMatch: Story = {
  play: async ({ canvasElement }) => {
    const button = await findByRole(canvasElement, 'button', {
      name: 'Change match'
    })
    button.click()
  }
}
