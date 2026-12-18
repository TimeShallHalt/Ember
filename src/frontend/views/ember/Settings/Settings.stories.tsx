import { Route, Routes, useLocation } from 'react-router-dom'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { Settings } from './Settings'
import type { Section } from './fields'

function Example({ section }: { section: Section }) {
  const location = useLocation()
  return (
    <div style={{ overflow: 'auto', height: '100vh' }}>
      <Routes
        location={
          location.pathname.startsWith('/settings/')
            ? location
            : '/settings/' + section
        }
      >
        <Route path="/settings/:tab" element={<Settings />} />
      </Routes>
    </div>
  )
}

const meta = {
  title: 'Screens/Settings',
  component: Example,
  args: { section: 'general' },
  parameters: { layout: 'fullscreen' }
} satisfies Meta<typeof Example>
export default meta
type Story = StoryObj<typeof meta>

export const General: Story = {}
export const Appearance: Story = { args: { section: 'appearance' } }
export const Downloads: Story = { args: { section: 'downloads' } }
export const Storage: Story = { args: { section: 'storage' } }
export const Integrations: Story = { args: { section: 'integrations' } }
export const Advanced: Story = { args: { section: 'advanced' } }
export const About: Story = { args: { section: 'about' } }
export const Loading: Story = { parameters: { state: 'loading' } }
export const Empty: Story = {
  args: { section: 'storage' },
  parameters: { demo: 'none', state: 'empty' }
}
export const Error: Story = { parameters: { state: 'error' } }
export const Offline: Story = {
  args: { section: 'integrations' },
  parameters: { state: 'offline' }
}
