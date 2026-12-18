import type { Preview } from '@storybook/react-vite'
import { themes } from 'storybook/theming'
import { HashRouter } from 'react-router-dom'
import '../src/frontend/tokens/ember.css'
import { EmberProvider } from '../src/frontend/shell/engineContext'
import { createDemo, type Scenario } from '../src/frontend/shell/mock/bridge'
import type { ViewState } from '../src/frontend/shell/useEmber'
import { useMemo, type ReactNode } from 'react'

function Example({
  children,
  demo,
  state
}: {
  children: ReactNode
  demo: Scenario
  state: ViewState
}) {
  const bridge = useMemo(() => createDemo(demo), [demo])
  return (
    <HashRouter
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <EmberProvider bridge={bridge} mode="mock" preview={state}>
        {children}
      </EmberProvider>
    </HashRouter>
  )
}
const preview: Preview = {
  decorators: [
    (Story, context) => (
      <Example
        key={context.id}
        demo={(context.parameters.demo as Scenario) ?? 'all'}
        state={(context.parameters.state as ViewState) ?? 'ready'}
      >
        <Story />
      </Example>
    )
  ],
  parameters: {
    layout: 'padded',
    docs: {
      theme: {
        ...themes.dark,
        appPreviewBg: 'var(--bg-base)',
        fontBase: 'var(--font-body)'
      }
    }
  }
}
export default preview
