import type { Meta, StoryObj } from '@storybook/react-vite'
import { Toast, ToastStack, Button } from './index'
import { useState } from 'react'

const meta = {
  title: 'Components/Toast',
  component: Toast,
  tags: ['autodocs'],
  parameters: {
    layout: 'centered',
    docs: {
      description: {
        component:
          'Notifications dismiss after four seconds. Hover or focus to pause dismissal. The stack keeps the three most recent messages.'
      }
    }
  },
  args: { message: 'Launch settings saved.', onClose: () => undefined },
  render: function Preview(args, context) {
    const [messages, setMessages] = useState(
      context.viewMode === 'story' ? [1] : []
    )
    return (
      <>
        <Button
          onClick={() =>
            setMessages((items) =>
              [...items, (items.at(-1) ?? 0) + 1].slice(-3)
            )
          }
        >
          Show message
        </Button>
        <ToastStack>
          {messages.map((id) => (
            <Toast
              key={id}
              {...args}
              onClose={() =>
                setMessages((items) => items.filter((item) => item !== id))
              }
            />
          ))}
        </ToastStack>
      </>
    )
  }
} satisfies Meta<typeof Toast>
export default meta
type Story = StoryObj<typeof meta>

export const Status: Story = {}
export const Error: Story = {
  args: {
    error: true,
    message: 'Install failed. Check your connection and try again.'
  }
}
export const WithAction: Story = {
  args: {
    message: 'Your connection is back.',
    action: (
      <Button size="sm" variant="secondary">
        Refresh library
      </Button>
    )
  }
}
