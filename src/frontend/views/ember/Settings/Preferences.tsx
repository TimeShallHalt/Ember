import { useEffect, useId, useMemo, useState } from 'react'
import { Check, FolderOpen, Minus, Plus, RotateCcw } from 'lucide-react'
import {
  Button,
  ProviderMark,
  SegmentedControl
} from 'frontend/components/ember'
import type { ProviderId, Settings } from 'common/types/ember'
import { supportedLanguages } from 'common/languages'
import { useEmber } from 'frontend/shell/useEmber'
import { Row, Select, Toggle } from './Controls'
import { ThemePicker } from './ThemePicker'

// Keep the original locale identifiers for the packaged translations.
// Only Intl.DisplayNames needs their BCP 47 representation.
function languageOptions() {
  return Object.fromEntries(
    supportedLanguages.map((language) => {
      const locale = language.replaceAll('_', '-')
      const name =
        new Intl.DisplayNames(locale, { type: 'language' }).of(locale) ?? locale
      return [language, name[0].toLocaleUpperCase(locale) + name.slice(1)]
    })
  )
}

export function General() {
  const { settings, updateSettings } = useEmber()
  const languages = useMemo(languageOptions, [])
  return (
    <>
      <div className="pref-group">
        <Row
          field="language"
          description="Applies to supported desktop dialogs and store details. Launcher menus stay in English."
        >
          <Select
            field="language"
            options={languages}
            value={settings.language ?? 'en'}
            onChange={(language) => updateSettings({ language })}
          />
        </Row>
        <Row field="defaultView" description="Choose where Ember opens.">
          <SegmentedControl
            label="Default view"
            value={settings.defaultView ?? 'home'}
            options={[
              { value: 'home', label: 'Home' },
              { value: 'library', label: 'Library' }
            ]}
            onChange={(defaultView) => updateSettings({ defaultView })}
          />
        </Row>
      </div>
      <div className="pref-group">
        <Row
          field="startup"
          description="Open Ember when you sign in to this computer."
        >
          <Toggle
            field="startup"
            checked={!!settings.startOnBoot}
            onChange={(startOnBoot) => updateSettings({ startOnBoot })}
          />
        </Row>
        <Row
          field="tray"
          description="Hide the window in the system tray when minimised."
        >
          <Toggle
            field="tray"
            checked={!!settings.minimiseToTray}
            onChange={(minimiseToTray) => updateSettings({ minimiseToTray })}
          />
        </Row>
        <Row
          field="close"
          description="Choose what happens when you close the window."
        >
          <Select
            field="close"
            options={{ quit: 'Quit Ember', minimise: 'Minimise to tray' }}
            value={settings.closeBehaviour ?? 'quit'}
            onChange={(closeBehaviour) => updateSettings({ closeBehaviour })}
          />
        </Row>
      </div>
    </>
  )
}

const accents: Settings['accent'][] = [
  'ember',
  'mint',
  'azure',
  'magenta',
  'amber'
]
const sizes = ['compact', 'standard', 'large'] as const
const scales = Object.fromEntries(
  Array.from({ length: 8 }, (_, i) => [90 + i * 5, 90 + i * 5 + '%'])
)

export function Appearance() {
  const { settings, updateSettings } = useEmber()
  const name = useId()
  const [forced, setForced] = useState(false)
  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    const read = () => setForced(media.matches)
    read()
    media.addEventListener('change', read)
    return () => media.removeEventListener('change', read)
  }, [])
  return (
    <>
      <div className="pref-group">
        <Row field="theme" stacked>
          <ThemePicker
            value={settings.theme}
            onChange={(theme) => updateSettings({ theme })}
          />
        </Row>
        <Row field="accent">
          <div
            role="radiogroup"
            aria-label="Accent colour"
            className="pref-colours"
          >
            {accents.map((accent) => (
              <label
                key={accent}
                title={accent[0].toUpperCase() + accent.slice(1)}
              >
                <input
                  type="radio"
                  name={name}
                  aria-label={accent}
                  value={accent}
                  checked={settings.accent === accent}
                  onChange={() => updateSettings({ accent })}
                />
                <span style={{ background: `var(--accent-${accent})` }}>
                  {settings.accent === accent && (
                    <Check size={18} aria-hidden="true" />
                  )}
                </span>
              </label>
            ))}
          </div>
        </Row>
      </div>
      <div className="pref-group">
        <Row field="cardSize">
          <SegmentedControl
            label="Card size"
            value={settings.cardSize}
            options={sizes.map((value) => ({
              value,
              label: value[0].toUpperCase() + value.slice(1)
            }))}
            onChange={(cardSize) => updateSettings({ cardSize })}
          />
        </Row>
        <Row
          field="reduceMotion"
          description={
            forced
              ? 'Enabled in your system preferences.'
              : 'Turn off transitions and motion effects.'
          }
        >
          <Toggle
            field="reduceMotion"
            checked={forced || settings.reduceMotion}
            disabled={forced}
            onChange={(reduceMotion) => updateSettings({ reduceMotion })}
          />
        </Row>
        <Row
          field="uiScale"
          description="Adjust the size of text and controls."
        >
          <Select
            field="uiScale"
            value={String(settings.uiScale)}
            options={scales}
            onChange={(value) => updateSettings({ uiScale: Number(value) })}
          />
        </Row>
      </div>
    </>
  )
}

const limits: Record<string, string> = {
  1000000: '1 MB/s',
  5000000: '5 MB/s',
  10000000: '10 MB/s',
  25000000: '25 MB/s'
}
const defaultSchedule = {
  enabled: false,
  start: '09:00',
  end: '17:00',
  limitBps: 5000000
}

function Schedule() {
  const { settings, updateSettings, isDemo } = useEmber()
  const schedule = settings.bandwidthSchedule ?? defaultSchedule
  const patch = (values: Partial<typeof schedule>) =>
    updateSettings({ bandwidthSchedule: { ...schedule, ...values } })
  return (
    <>
      <Row
        field="schedule"
        description={
          isDemo
            ? 'Apply a different limit at set hours every day.'
            : 'Scheduled limits are unavailable for these stores.'
        }
      >
        <Toggle
          field="schedule"
          checked={isDemo && schedule.enabled}
          disabled={!isDemo}
          onChange={(enabled) => patch({ enabled })}
        />
      </Row>
      {isDemo && schedule.enabled && (
        <div className="pref-time">
          <label>
            Start
            <input
              type="time"
              value={schedule.start}
              onChange={(e) =>
                e.target.value && patch({ start: e.target.value })
              }
            />
          </label>
          <label>
            End
            <input
              type="time"
              value={schedule.end}
              onChange={(e) => e.target.value && patch({ end: e.target.value })}
            />
          </label>
          <div>
            Limit
            <Select
              field="schedule"
              label="Scheduled speed limit"
              value={String(schedule.limitBps)}
              options={limits}
              onChange={(value) => patch({ limitBps: Number(value) })}
            />
          </div>
        </div>
      )}
    </>
  )
}

function Locations() {
  const { accounts, settings, providerName, pickFolder, updateSettings } =
    useEmber()
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const providers = accounts.filter((account) =>
    account.capabilities.includes('install')
  )
  async function choose(provider: ProviderId, reset = false) {
    setFailed(false)
    setPending(true)
    try {
      const next = { ...settings.downloadPathByProvider }
      if (reset) delete next[provider]
      else {
        const folder = await pickFolder()
        if (!folder) return
        next[provider] = folder
      }
      await updateSettings({ downloadPathByProvider: next })
    } catch {
      setFailed(true)
    } finally {
      setPending(false)
    }
  }
  return (
    <Row field="locations" stacked>
      {providers.length ? (
        <table className="pref-folders" aria-label="Download folders">
          <tbody>
            {providers.map(({ provider }) => {
              const name = providerName(provider)
              const path = settings.downloadPathByProvider[provider]
              return (
                <tr key={provider}>
                  <th scope="row">
                    <span>
                      <ProviderMark provider={provider} size={18} />
                      {name}
                    </span>
                  </th>
                  <td>{path || 'Default folder'}</td>
                  <td>
                    <div className="pref-actions">
                      <Button
                        size="sm"
                        variant="secondary"
                        aria-label={`Change ${name} folder`}
                        disabled={pending}
                        onClick={() => choose(provider)}
                      >
                        <FolderOpen size={15} aria-hidden="true" /> Change
                      </Button>
                      {path && (
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={`Reset ${name} folder`}
                          disabled={pending}
                          onClick={() => choose(provider, true)}
                        >
                          <RotateCcw size={15} aria-hidden="true" />
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      ) : (
        <p className="pref-description">
          No stores support installing games yet.
        </p>
      )}
      {failed && (
        <div className="pref-error" role="alert">
          Could not change the folder. Choose a local game folder and try again.
        </div>
      )}
    </Row>
  )
}

export function DownloadPreferences() {
  const { settings, updateSettings, isDemo } = useEmber()
  const count = settings.concurrentDownloads
  return (
    <>
      <div className="pref-group">
        <Locations />
      </div>
      <div className="pref-group">
        <Row
          field="concurrent"
          description={
            isDemo ? undefined : 'Each store runs one download at a time.'
          }
        >
          <div className="pref-actions">
            <Button
              size="sm"
              variant="secondary"
              aria-label="Fewer concurrent downloads"
              disabled={count <= 1}
              onClick={() => updateSettings({ concurrentDownloads: count - 1 })}
            >
              <Minus size={14} aria-hidden="true" />
            </Button>
            <output>{count}</output>
            <Button
              size="sm"
              variant="secondary"
              aria-label="More concurrent downloads"
              disabled={count >= 6}
              onClick={() => updateSettings({ concurrentDownloads: count + 1 })}
            >
              <Plus size={14} aria-hidden="true" />
            </Button>
          </div>
        </Row>
        <Row
          field="speed"
          description={
            isDemo ? undefined : 'Connected stores manage their own bandwidth.'
          }
        >
          <Select
            field="speed"
            disabled={!isDemo}
            value={String((isDemo && settings.speedLimitBps) || 0)}
            options={{ 0: 'Unlimited', ...limits }}
            onChange={(value) =>
              updateSettings({ speedLimitBps: Number(value) || undefined })
            }
          />
        </Row>
        <Row field="updates">
          <Select
            field="updates"
            value={settings.autoUpdatePolicy}
            options={{ off: 'Off', notify: 'Notify me', auto: 'Automatic' }}
            onChange={(autoUpdatePolicy) =>
              updateSettings({ autoUpdatePolicy })
            }
          />
        </Row>
        <Schedule />
      </div>
    </>
  )
}
