import type { Meta, StoryObj } from '@storybook/react-vite'
import type { DownloadState } from 'common/types/ember'
import { mockGames, mockDownloads } from 'frontend/shell/mock'
import { DownloadRow } from './DownloadRow'

const [task] = mockDownloads()
const game = mockGames().find(
  (item) => item.provider === task.provider && item.id === task.gameId
)

const meta = {
  title: 'Components/DownloadRow',
  component: DownloadRow,
  tags: ['autodocs'],
  parameters: {
    layout: 'centered',
    docs: {
      description: {
        component:
          'A queue entry with a full-width selection button. Hover or focus to reveal controls for the current transfer phase.'
      }
    }
  },
  args: {
    game,
    task,
    selected: false,
    onSelect: () => undefined,
    onAction: () => undefined
  },
  decorators: [
    (Story) => (
      <div className="download-queue" style={{ width: 360 }}>
        <Story />
      </div>
    )
  ]
} satisfies Meta<typeof DownloadRow>
export default meta
type Story = StoryObj<typeof meta>

function phase(state: DownloadState, percent: number): Story {
  return {
    args: {
      task: {
        ...task,
        state,
        queuePosition: 2,
        bytesDone: Math.ceil((task.bytesTotal * percent) / 100),
        speedBps: 0,
        etaSeconds: undefined
      }
    }
  }
}

export const Queued = phase('queued', 0)
export const Preparing = phase('preparing', 0)
export const Downloading: Story = { args: { selected: true } }
export const Verifying = phase('verifying', 100)
export const Installing = phase('installing', 100)
export const Extracting = phase('extracting', 100)
export const Complete = phase('complete', 100)
export const Paused = phase('paused', 65)
export const Failed = phase('error', 18)
export const Cancelled = phase('cancelled', 24)
