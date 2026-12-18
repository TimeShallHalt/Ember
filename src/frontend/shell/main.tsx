import 'frontend/tokens/ember.css'
import { createRoot } from 'react-dom/client'
import { HashRouter } from 'react-router-dom'
import { EmberProvider } from './engineContext'
import { App } from './App'

async function start() {
  const root = createRoot(document.getElementById('root')!)
  const bridge = window.ember
  const render = (element: React.ReactNode) =>
    root.render(
      <HashRouter
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      >
        {element}
      </HashRouter>
    )
  if (
    import.meta.env.DEV &&
    (!bridge || new URLSearchParams(location.search).has('demo'))
  ) {
    const { Preview } = await import('./dev')
    render(<Preview />)
  } else if (bridge) {
    render(
      <EmberProvider bridge={bridge} mode="native">
        <App />
      </EmberProvider>
    )
  } else {
    root.render(
      <main className="ember-boot" role="alert">
        Open Ember from its desktop application.
      </main>
    )
  }
}

void start()
