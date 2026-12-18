import type { Meta, StoryObj } from '@storybook/react-vite'
import { Modal, Button } from './index'
import { useState } from 'react'

const meta = {
  title: 'Components/Modal',
  component: Modal,
  tags: ['autodocs'],
  parameters: {
    layout: 'centered',
    docs: {
      description: {
        component:
          'Native modal dialog. Tab wraps within the dialog, Escape dismisses it and focus returns to its trigger. Use data-autofocus for an initial input.'
      }
    }
  },
  args: {
    open: false,
    title: 'Uninstall game?',
    children: 'This will remove the installed game files from this device.',
    onClose: () => undefined
  },
  render: function Preview(args, context) {
    const [open, setOpen] = useState(args.open && context.viewMode === 'story')
    return (
      <>
        <Button onClick={() => setOpen(true)}>Open dialog</Button>
        <Modal {...args} open={open} onClose={() => setOpen(false)}>
          <p>{args.children}</p>
          <div className="e-modal__actions">
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={() => setOpen(false)}>
              Uninstall
            </Button>
          </div>
        </Modal>
      </>
    )
  }
} satisfies Meta<typeof Modal>
export default meta
type Story = StoryObj<typeof meta>

export const Closed: Story = {}
export const Open: Story = { args: { open: true } }
