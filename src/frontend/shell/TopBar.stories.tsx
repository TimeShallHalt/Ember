import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState } from 'react'
import { TopBar, type TopBarProps } from './TopBar'
import { CommandPalette } from './CommandPalette'
import './shell.css'

function Navigation(props: TopBarProps) {
  const [open, setOpen] = useState(false)
  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: '0 1fr',
        gridTemplateRows: '72px',
        height: '100vh'
      }}
    >
      <TopBar
        {...props}
        onSearch={() => {
          setOpen(true)
          props.onSearch()
        }}
      />
      {open && <CommandPalette onClose={() => setOpen(false)} />}
    </div>
  )
}

const meta = {
  title: 'Components/TopBar',
  component: TopBar,
  tags: ['autodocs'],
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'Includes guarded back and forward navigation, a search trigger, the aggregate queue progress and connected accounts. Focusing the search trigger opens the command palette.'
      }
    }
  },
  args: { canGoBack: false, canGoForward: false, onSearch: () => undefined },
  render: (args) => <Navigation {...args} />
} satisfies Meta<typeof TopBar>
export default meta
type Story = StoryObj<typeof meta>
export const Initial: Story = {}
export const History: Story = { args: { canGoBack: true, canGoForward: true } }
export const EmptyQueue: Story = { parameters: { demo: 'clean' } }
export const Loading: Story = { parameters: { state: 'loading' } }
export const Empty: Story = { parameters: { state: 'empty', demo: 'none' } }
export const Offline: Story = { parameters: { state: 'offline' } }
export const Failed: Story = { parameters: { state: 'error' } }
