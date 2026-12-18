import { useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowLeft, ArrowRight, Check } from 'lucide-react'
import { Button } from 'frontend/components/ember'
import { useEmber } from 'frontend/shell/useEmber'
import { Accounts } from './AccountCard'
import { Scanner } from './Scanner'
import { ThemePicker } from './ThemePicker'
import './settings.css'
import './onboarding.css'

// Each point is a peak along the lower edge of the first-run illustration.
// A fixed subdivision keeps the silhouette identical across renders and sizes.
function ridge(heights: number[], seed: number) {
  let state = seed
  const jitter = () => {
    state = (state * 16807) % 2147483647
    return state / 2147483647 - 0.5
  }
  let path = 'M0 400'
  function subdivide(x: number, y: number, width: number, end: number) {
    if (width <= 3) {
      path += ` L${Math.round(x)} ${Math.round(y)}`
      return
    }
    const midpoint = (y + end) / 2 + jitter() * width * 0.33
    subdivide(x, y, width / 2, midpoint)
    subdivide(x + width / 2, midpoint, width / 2, end)
  }
  const width = 1600 / (heights.length - 1)
  heights
    .slice(1)
    .forEach((end, i) => subdivide(i * width, heights[i], width, end))
  return path + ` L1600 ${heights.at(-1)} L1600 400Z`
}

const farRidge = ridge(
  [
    74, 98, 80, 150, 174, 188, 225, 205, 243, 263, 239, 255, 199, 215, 151, 164,
    127, 146, 52, 86, 32
  ],
  317
)
const middleRidge = ridge(
  [
    81, 158, 199, 183, 226, 239, 279, 267, 280, 293, 296, 287, 272, 281, 229,
    243, 201, 171, 149, 173, 100
  ],
  52
)
const nearRidge = ridge(
  [
    181, 211, 237, 252, 263, 292, 308, 302, 319, 326, 337, 320, 322, 306, 269,
    285, 258, 227, 234, 192, 177
  ],
  16
)

function Landscape() {
  return (
    <svg
      className="ember-welcome-landscape"
      viewBox="0 0 1600 400"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <g fill="var(--accent)" opacity=".6">
        <path d="m93 25 3 11-5-2zM365 38l3 7-4 1zM479 122l3 13-6-3zM1393 6l4 13-5 1zM1132 87l1 7-4 1zM1280 59l4 10-6 2z" />
        <path d="m37 17 1 2-3 1zM246 49l2 5-4-1zM321 134l2 4h-4zM411 149l1 3h-3zM1216 127l2 3h-5zM1104 164l2 4-3 1zM1515 13l3 5-5-1z" />
      </g>
      <path d={farRidge} className="ember-welcome-far" />
      <path d={middleRidge} className="ember-welcome-middle" />
      <path d={nearRidge} fill="var(--bg-inset)" />
    </svg>
  )
}

const steps = [
  'Ember',
  'Connect accounts',
  'Find what’s installed',
  'Appearance'
]

export function Onboarding({ initialStep }: { initialStep?: 1 | 2 | 3 | 4 }) {
  const { isDemo, settings, updateSettings } = useEmber()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const preview = Number(initialStep ?? params.get('step')) - 1
  const [step, setStep] = useState(isDemo && steps[preview] ? preview : 0)
  const [busy, setBusy] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const initial = useRef(step)
  useEffect(() => {
    if (isDemo && steps[preview]) {
      initial.current = preview
      setStep(preview)
    }
  }, [isDemo, preview])
  useEffect(() => {
    if (step !== initial.current) heading.current?.focus()
    initial.current = step
  }, [step])

  async function finish() {
    setBusy(true)
    try {
      await updateSettings({ onboardingComplete: true })
      navigate(settings.defaultView === 'library' ? '/library' : '/', {
        replace: true
      })
    } finally {
      setBusy(false)
    }
  }

  return (
    <main
      className="ember-welcome"
      data-step={step + 1}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && step > 0) {
          event.preventDefault()
          if (!busy) setStep(step - 1)
        }
      }}
    >
      {step === 0 && <Landscape />}
      <header>
        {step > 0 && (
          <>
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => setStep(step - 1)}
            >
              <ArrowLeft size={17} aria-hidden="true" /> Back
            </Button>
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => (step < 3 ? setStep(step + 1) : finish())}
            >
              Skip
            </Button>
          </>
        )}
      </header>
      <section
        className="ember-welcome-main"
        aria-labelledby="ember-step-title"
        key={step}
      >
        <h1 tabIndex={-1} id="ember-step-title" ref={heading}>
          {step === 0 && (
            <img alt="" src="./ember.svg" width={80} height={80} />
          )}
          {steps[step]}
        </h1>
        {step === 0 && (
          <>
            <p>Every game you own, in one place.</p>
            <Button size="lg" onClick={() => setStep(1)}>
              Get started <ArrowRight size={18} aria-hidden="true" />
            </Button>
          </>
        )}
        {step === 1 && (
          <>
            <p>Choose your stores. You can add more in Settings.</p>
            <Accounts compact onBusy={setBusy} />
            <Button size="lg" disabled={busy} onClick={() => setStep(2)}>
              Continue <ArrowRight size={18} aria-hidden="true" />
            </Button>
          </>
        )}
        {step === 2 && (
          <>
            <p>Scan for installed games</p>
            <Scanner onBusy={setBusy} onDone={() => setStep(3)} onboarding />
          </>
        )}
        {step === 3 && (
          <>
            <p>Choose a theme for your library.</p>
            <ThemePicker
              value={settings.theme}
              onChange={(theme) => updateSettings({ theme })}
            />
            <Button size="lg" disabled={busy} onClick={finish}>
              Finish <Check size={18} aria-hidden="true" />
            </Button>
          </>
        )}
      </section>
      <footer aria-live="polite">
        <span aria-label={`Step ${step + 1} of ${steps.length}`} role="img">
          {steps.map((title, i) => (
            <span key={title} aria-current={step === i ? 'step' : undefined} />
          ))}
        </span>
      </footer>
    </main>
  )
}
