import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState } from 'react'
import { Sidebar, type SidebarProps } from './Sidebar'
import './shell.css'

function Navigation({ collapsed, onToggle }: SidebarProps) {
  const [compact, setCompact] = useState(collapsed)
  return (
    <div style={{ width: compact ? 72 : 248, height: '100vh' }}>
      <Sidebar
        collapsed={compact}
        onToggle={() => {
          setCompact(!compact)
          onToggle()
        }}
      />
    </div>
  )
}

const meta = {
  title: 'Components/Sidebar',
  component: Sidebar,
  tags: ['autodocs'],
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'Use the panel button to collapse the sidebar. Up and Down move focus through available links. Select Library to reveal collections and filters. Stores appear only when connected and browsable.'
      }
    }
  },
  args: { collapsed: false, onToggle: () => undefined },
  render: (args) => <Navigation key={String(args.collapsed)} {...args} />
} satisfies Meta<typeof Sidebar>
export default meta
type Story = StoryObj<typeof meta>
export const Expanded: Story = {}
export const Collapsed: Story = { args: { collapsed: true } }
export const Loading: Story = { parameters: { state: 'loading' } }
export const Empty: Story = { parameters: { state: 'empty', demo: 'none' } }
export const OneStore: Story = { parameters: { demo: 'one' } }
export const Offline: Story = { parameters: { state: 'offline' } }
export const Failed: Story = { parameters: { state: 'error' } }
