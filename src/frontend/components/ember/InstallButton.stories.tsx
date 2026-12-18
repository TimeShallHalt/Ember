import type { Meta, StoryObj } from '@storybook/react-vite'
import { InstallButton } from './index'
import { mockGames } from 'frontend/shell/mock'
import {
  useEmber,
  EmberContext,
  type InstallState
} from 'frontend/shell/useEmber'
import type { DownloadTask } from 'common/types/ember'
import type { InstallButtonProps } from './InstallButton'
const games = mockGames()

function Pinned({
  state,
  ...props
}: InstallButtonProps & { state: InstallState }) {
  const app = useEmber()
  const task: DownloadTask = {
    id: 'example',
    gameId: props.game.id,
    provider: props.game.provider,
    state:
      state === 'updating'
        ? 'downloading'
        : state === 'error'
          ? 'error'
          : state === 'paused'
            ? 'paused'
            : 'queued',
    queuePosition: 2,
    bytesDone: 42000000,
    bytesTotal: 100000000,
    speedBps: 8400000
  }
  const idle = () => Promise.resolve()
  return (
    <EmberContext.Provider
      value={{
        ...app,
        installState: () => state,
        task: () => task,
        primary: idle,
        download: idle,
        action: idle
      }}
    >
      <InstallButton {...props} />
    </EmberContext.Provider>
  )
}

const meta = {
  title: 'Components/InstallButton',
  component: InstallButton,
  tags: ['autodocs'],
  parameters: {
    layout: 'centered',
    docs: {
      description: {
        component:
          'All surfaces share one install state. The interactive example drives the mock provider. The remaining stories pin a single state for visual comparison.'
      }
    }
  },
  args: { game: games[7], size: 'lg' }
} satisfies Meta<typeof InstallButton>
export default meta
type Story = StoryObj<typeof meta>

function fixture(state: InstallState, game = games[7]): Story {
  return {
    args: { game },
    render: (args) => <Pinned {...args} state={state} />
  }
}

export const Interactive: Story = {
  parameters: { demo: 'clean' },
  render: function Preview(args) {
    const app = useEmber()
    const game = app.games.find((item) => item.id === args.game.id)
    return <InstallButton {...args} game={game ?? args.game} />
  }
}
export const Unavailable = fixture('unavailable')
export const NotOwned = fixture('not-owned', games[1])
export const Owned = fixture('owned')
export const Queued = fixture('queued')
export const Preparing = fixture('preparing')
export const Downloading = fixture('downloading')
export const Verifying = fixture('verifying')
export const Installing = fixture('installing')
export const Installed = fixture('installed', games[0])
export const UpdateAvailable = fixture('update-available', games[0])
export const Updating = fixture('updating', games[0])
export const Running = fixture('running', games[0])
export const Failed = fixture('error')
export const Paused = fixture('paused')
export const Compact: Story = { args: { size: 'sm' } }
export const Row: Story = { args: { size: 'md' } }
