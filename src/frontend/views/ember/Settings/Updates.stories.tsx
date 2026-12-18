import { findByRole } from '@testing-library/dom'
import type { Meta, StoryObj } from '@storybook/react-vite'
import {
  EmberContext,
  type EmberState,
  useEmber
} from 'frontend/shell/useEmber'
import { GameDatabase, LauncherUpdate } from './Updates'
import './settings.css'

type Props = Pick<EmberState, 'appUpdate' | 'databaseUpdate'>

function Updates({ appUpdate, databaseUpdate }: Props) {
  const state = useEmber()
  // A click starts the same in-memory check used in the app preview.
  const value = {
    ...state,
    appUpdate:
      state.appUpdate?.phase === 'idle' && appUpdate
        ? appUpdate
        : state.appUpdate,
    databaseUpdate:
      state.databaseUpdate?.phase === 'idle' && databaseUpdate
        ? databaseUpdate
        : state.databaseUpdate
  }
  return (
    <EmberContext.Provider value={value}>
      <div className="pref-pane">
        <div className="pref-group">
          <LauncherUpdate />
          <GameDatabase busy={false} />
        </div>
      </div>
    </EmberContext.Provider>
  )
}

const meta = {
  title: 'Components/Updates',
  component: Updates,
  tags: ['autodocs'],
  parameters: {
    demo: 'clean',
    docs: {
      description: {
        component:
          'The launcher and the public game database update separately. The preview simulates downloads and restarts without touching installed files.'
      }
    }
  }
} satisfies Meta<typeof Updates>
export default meta
type Story = StoryObj<typeof meta>

const checkedAt = Date.UTC(2026, 11, 18, 12)
const version = '2.22.5'
const index = { count: 55160, updatedAt: checkedAt - 86400000 }

export const Idle: Story = {}
export const Downloading: Story = {
  args: {
    appUpdate: { phase: 'downloading', version, percent: 55, checkedAt },
    databaseUpdate: { phase: 'downloading', ...index }
  }
}
export const Ready: Story = {
  play: async ({ canvasElement }) => {
    const check = await findByRole(canvasElement, 'button', {
      name: 'Check now'
    })
    check.click()
    await findByRole(
      canvasElement,
      'button',
      { name: 'Restart to update' },
      { timeout: 6500 }
    )
  }
}
export const Applying: Story = {
  args: { appUpdate: { phase: 'installing', version, checkedAt } }
}
export const Current: Story = {
  args: {
    appUpdate: { phase: 'current', checkedAt },
    databaseUpdate: { phase: 'current', checkedAt, ...index }
  }
}
export const Unavailable: Story = {
  args: {
    appUpdate: { phase: 'unsupported' },
    databaseUpdate: { phase: 'disabled', ...index }
  }
}
export const Retry: Story = {
  args: {
    appUpdate: { phase: 'error', checkedAt },
    databaseUpdate: { phase: 'error', checkedAt, ...index }
  }
}
export const Offline: Story = { parameters: { state: 'offline' } }
