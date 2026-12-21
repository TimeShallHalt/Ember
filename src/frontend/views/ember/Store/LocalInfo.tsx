import { useId, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import {
  ChevronRight,
  ExternalLink,
  Monitor,
  RefreshCw,
  Shield
} from 'lucide-react'
import type {
  GameSummary,
  LocalGameCandidate,
  LocalGameInfo,
  LocalMatchChoice,
  LocalSource
} from 'common/types/ember'
import { Button, Modal } from 'frontend/components/ember'
import { useEmber } from 'frontend/shell/useEmber'
import { Thumbnail } from '../Library/Shared'
import { dateLabel } from './storefront'
import './LocalInfo.css'

type LocalGame = Pick<GameSummary, 'id' | 'title' | 'localInfo'>
const stores = { steam: 'Steam', gog: 'GOG' }

function LinuxSupport({ info }: { info: LocalGameInfo }) {
  const data = info.compatibility
  const labels: string[] = []
  if (info.match?.linux) labels.push('Native Linux')
  if (data?.protonTier) {
    const tier = data.protonTier
    labels.push('ProtonDB ' + tier.charAt(0).toUpperCase() + tier.slice(1))
    if (data.protonReports)
      labels.push(
        data.protonReports.toLocaleString() +
          (data.protonReports === 1 ? ' report' : ' reports')
      )
  }
  if (data?.steamOs && data.steamOs !== 'unknown')
    labels.push('SteamOS ' + data.steamOs)
  if (data?.steamDeck && data.steamDeck !== 'unknown')
    labels.push('Steam Deck ' + data.steamDeck)
  const [summary, ...details] = labels
  return (
    <div>
      <dt>
        <Monitor size={16} aria-hidden />
        Linux compatibility
      </dt>
      <dd>
        <span>{summary ?? 'Unknown'}</span>
        {!!details.length && <small>{details.join(' · ')}</small>}
        {!summary && info.match?.linux === false && (
          <small>No native Linux build listed.</small>
        )}
      </dd>
    </div>
  )
}

function Evidence({ info }: { info: LocalGameInfo }) {
  const drm = info.drm
  const label =
    drm?.status === 'drm-free'
      ? 'DRM-free'
      : drm?.status === 'reported'
        ? 'Reported'
        : 'Unknown'
  return (
    <dl className="emb-local__facts">
      <LinuxSupport info={info} />
      <div>
        <dt>
          <Shield size={16} aria-hidden />
          DRM
        </dt>
        <dd>
          <span>{label}</span>
          {drm?.notice && <small>{drm.notice}</small>}
        </dd>
      </div>
    </dl>
  )
}

function Sources({ id, info }: { id: string; info: LocalGameInfo }) {
  const { localSource, toast, offline } = useEmber()
  const { match, ign } = info
  if (!match) return null
  const links: [LocalSource, string][] = [['store', stores[match.source]]]
  if (match.source === 'steam') links.push(['protondb', 'ProtonDB'])
  if (ign?.url) links.push(['ign', 'IGN'])
  if (ign?.reviewUrl) links.push(['review', 'IGN review'])
  if (ign?.wikidataUrl) links.push(['wikidata', 'Wikidata'])
  return (
    <div className="emb-local__sources">
      {ign?.score && <strong>IGN score {ign.score} via Wikidata</strong>}
      {links.map(([link, label]) => (
        <Button
          key={link}
          variant="ghost"
          size="sm"
          disabled={offline}
          onClick={() =>
            localSource(id, link).catch(() =>
              toast('Couldn’t open ' + label + '.', true)
            )
          }
        >
          {label} <ExternalLink aria-hidden />
        </Button>
      ))}
    </div>
  )
}

function MatchDialog({
  game,
  canSearch,
  close
}: {
  game: LocalGame
  canSearch: boolean
  close: () => void
}) {
  const { localCandidates, localMatch } = useEmber()
  const inputId = useId()
  const match = game.localInfo?.match
  const [query, setQuery] = useState(match?.title ?? '')
  const [results, setResults] = useState<LocalGameCandidate[]>()
  const [busy, setBusy] = useState<'search' | 'save'>()
  const [error, setError] = useState('')
  const searchText = query.trim()
  const valid = searchText.length >= 2 && searchText.length <= 120

  async function search(event: FormEvent) {
    event.preventDefault()
    if (busy || !valid || !canSearch) return
    setError('')
    setResults(undefined)
    setBusy('search')
    try {
      setResults(await localCandidates(game.id, searchText))
    } catch {
      setError('Couldn’t search the catalogs. Check the title and try again.')
    } finally {
      setBusy(undefined)
    }
  }

  async function apply(choice: LocalMatchChoice) {
    if (busy || (!canSearch && choice !== 'clear')) return
    setBusy('save')
    setError('')
    try {
      await localMatch(game.id, choice)
      close()
    } catch {
      setError('Couldn’t update the match. Try again.')
      setBusy(undefined)
    }
  }

  return (
    <Modal open onClose={close} title="Match local game" className="emb-match">
      {canSearch && (
        <>
          <form onSubmit={search}>
            <label htmlFor={inputId}>Game title</label>
            <input
              id={inputId}
              data-autofocus
              type="search"
              placeholder="Enter a game title"
              autoComplete="off"
              spellCheck={false}
              maxLength={120}
              value={query}
              readOnly={!!busy}
              onChange={(event) => {
                setQuery(event.target.value)
                setResults(undefined)
                setError('')
              }}
            />
            <Button type="submit" disabled={!valid || !!busy}>
              Search
            </Button>
          </form>
          <p role="status">
            {busy === 'search'
              ? 'Searching Steam and GOG…'
              : results?.length === 0
                ? 'No matches found. Try another title.'
                : results
                  ? 'Choose the matching edition.'
                  : 'Search Steam and GOG by title. Your game files stay on this device.'}
          </p>
          {!!results?.length && (
            <ul className="emb-match__list">
              {results.map((item) => (
                <li key={item.source + ':' + item.id}>
                  <button
                    type="button"
                    aria-label={
                      'Use ' + item.title + ' from ' + stores[item.source]
                    }
                    disabled={!!busy}
                    onClick={() => apply({ source: item.source, id: item.id })}
                  >
                    <Thumbnail src={item.coverUrl} />
                    <span>
                      {item.title}
                      <small>
                        {stores[item.source]} · ID {item.id}
                        {item.linux && ' · Native Linux'}
                      </small>
                    </span>
                    <ChevronRight size={18} aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {!canSearch && !match && !busy && <p>Search is unavailable right now.</p>}
      {busy === 'save' && <p role="status">Updating game info…</p>}
      {error && <p role="alert">{error}</p>}
      {match && (
        <div className="emb-match__remove">
          <p>
            Removing the match clears the catalog details. Your local game stays
            in the library.
          </p>
          <Button
            size="sm"
            variant="secondary"
            disabled={!!busy}
            onClick={() => apply('clear')}
          >
            Remove match
          </Button>
        </div>
      )}
    </Modal>
  )
}

export function LocalInfo({
  game,
  readOnly = false
}: {
  game: LocalGame
  readOnly?: boolean
}) {
  const { offline, settings, localMatch } = useEmber()
  const [editing, setEditing] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState(false)
  const heading = useId()
  const info = game.localInfo
  const match = info?.match
  const enabled =
    settings.localMetadata !== false && info?.status !== 'disabled'
  const pending =
    refreshing || (enabled && !offline && info?.status === 'pending')
  const canSearch = enabled && !offline && !refreshing
  const canManage = !refreshing && (canSearch || !!match)

  async function refresh() {
    if (!canSearch || pending) return
    setRefreshing(true)
    setError(false)
    try {
      await localMatch(game.id, 'retry')
    } catch {
      setError(true)
    } finally {
      setRefreshing(false)
    }
  }

  const unavailable = error || info?.status === 'error'
  const showCached = match && (!canSearch || unavailable)
  if (readOnly) {
    if (!info?.match) return null
    return (
      <section className="emb-local" aria-labelledby={heading}>
        <header className="emb-local__head">
          <h2 id={heading}>Game information</h2>
        </header>
        <Evidence info={info} />
        <p>
          {stores[info.match.source]} store listing. Linux compatibility comes
          from Steam and ProtonDB; DRM status comes from the publisher&rsquo;s
          Steam notice.
        </p>
      </section>
    )
  }
  return (
    <section className="emb-local" aria-labelledby={heading}>
      <header className="emb-local__head">
        <h2 id={heading}>Game information</h2>
        <div className="emb-local__actions">
          <Button
            size="sm"
            variant="secondary"
            aria-disabled={!canManage}
            tabIndex={canManage ? undefined : -1}
            onClick={() => {
              if (!canManage) return
              setError(false)
              setEditing(true)
            }}
          >
            {match ? 'Change match' : 'Find a match'}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            aria-label="Refresh game info"
            title="Refresh game info"
            disabled={!enabled || offline}
            aria-disabled={pending || undefined}
            aria-busy={pending}
            onClick={refresh}
          >
            <RefreshCw aria-hidden />
          </Button>
        </div>
      </header>
      <p role="status">
        {!enabled ? (
          <>
            Online game info is off.{' '}
            <Link to="/settings/integrations?focus=localMetadata">
              Manage settings
            </Link>
          </>
        ) : offline ? (
          'Offline. Reconnect to search or refresh game info.'
        ) : pending ? (
          'Looking up game information…'
        ) : unavailable ? (
          'Couldn’t refresh game info. Try again.'
        ) : match ? (
          (info.manual
            ? 'Matched manually'
            : info.identifiedBy === 'index'
              ? 'Matched by folder and executable'
              : info.identifiedBy === 'discord'
                ? 'Matched by your detection list'
                : 'Matched automatically') +
          ' to ' +
          match.title +
          '.'
        ) : info?.status === 'ignored' ? (
          'Match removed. Refresh to try automatic matching again.'
        ) : (
          'No exact match found. Search by title to choose an edition.'
        )}
        {showCached && ' Showing saved details for ' + match.title + '.'}
      </p>
      {match && (
        <>
          <Evidence info={info} />
          <p>
            Details apply to the {stores[match.source]} edition. Your local copy
            may differ.
            {!!info.updatedAt && ' Checked ' + dateLabel(info.updatedAt) + '.'}
          </p>
          <Sources id={game.id} info={info} />
        </>
      )}
      {editing && (
        <MatchDialog
          game={game}
          canSearch={canSearch}
          close={() => setEditing(false)}
        />
      )}
    </section>
  )
}
