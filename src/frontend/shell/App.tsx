import { useLayoutEffect, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Onboarding } from 'frontend/views/ember/Settings'
import { useController } from './useController'
import { Shell } from './Shell'
import { useEmber } from './useEmber'

export function App() {
  const { settings } = useEmber()
  const location = useLocation()
  const navigate = useNavigate()
  const first = useRef(true)
  useController()
  useLayoutEffect(() => {
    if (
      first.current &&
      settings.onboardingComplete &&
      settings.defaultView === 'library' &&
      location.pathname === '/'
    )
      navigate('/library', { replace: true })
    first.current = false
  }, [
    settings.defaultView,
    settings.onboardingComplete,
    location.pathname,
    navigate
  ])
  return settings.onboardingComplete ? <Shell /> : <Onboarding />
}
