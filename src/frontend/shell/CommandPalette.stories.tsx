import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState } from 'react'
import { Button } from 'frontend/components/ember'
import { CommandPalette, type CommandPaletteProps } from './CommandPalette'
import './shell.css'

function Example({
  initiallyOpen,
  onClose,
  initialQuery
}: CommandPaletteProps & { initiallyOpen: boolean }) {
  const [open, setOpen] = useState(initiallyOpen)
  return open ? (
    <CommandPalette
      initialQuery={initialQuery}
      onClose={() => {
        setOpen(false)
        onClose()
      }}
    />
  ) : (
    <Button variant="secondary" onClick={() => setOpen(true)}>
      Open command palette
    </Button>
  )
}

const meta = {
  title: 'Components/CommandPalette',
  component: CommandPalette,
  tags: ['autodocs'],
  parameters: {
    layout: 'centered',
    docs: {
      description: {
        component:
          'Search connected games, common actions, settings or stores. Up and Down move the selection. Enter opens a result, Shift+Enter runs a supported game action, and Ctrl+Enter opens the results grid.'
      }
    }
  },
  args: { initialQuery: '', onClose: () => undefined },
  render: (args, context) => (
    <Example
      key={args.initialQuery}
      initiallyOpen={context.viewMode === 'story'}
      {...args}
    />
  )
} satisfies Meta<typeof CommandPalette>
export default meta
type Story = StoryObj<typeof meta>
export const Actions: Story = {}
export const Games: Story = { args: { initialQuery: 'Hades' } }
export const Settings: Story = { args: { initialQuery: 'theme' } }
export const Stores: Story = { args: { initialQuery: 'Epic' } }
export const Loading: Story = { ...Games, parameters: { state: 'loading' } }
export const Empty: Story = {
  ...Games,
  parameters: { state: 'empty', demo: 'none' }
}
export const Offline: Story = { ...Games, parameters: { state: 'offline' } }
export const Failed: Story = { ...Games, parameters: { state: 'error' } }
