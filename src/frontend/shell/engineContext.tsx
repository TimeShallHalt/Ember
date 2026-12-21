import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from 'react'
import type {
  EmberBridge,
  EmberSnapshot,
  GameDetail,
  GameSummary,
  Settings
} from 'common/types/ember'
import { Toast, ToastStack } from 'frontend/components/ember'
import {
  EmberContext,
  type EmberState,
  type ViewState,
  gameKey
} from './useEmber'
import {
  emptySnapshot,
  emptyPreferences,
  defaultSettings,
  indexLibrary,
  type Preferences
} from './engine'

interface Notice {
  id: number
  message: string
  error: boolean
}
function loadPreferences(key: string) {
  try {
    const value = JSON.parse(
      localStorage.getItem(key) || '{}'
    ) as Partial<Preferences>
    return { ...emptyPreferences, ...value }
  } catch {
    return emptyPreferences
  }
}
export function EmberProvider({
  children,
  bridge,
  mode,
  preview,
  onRetry
}: {
  children: ReactNode
  bridge: EmberBridge
  mode: 'mock' | 'native'
  preview?: ViewState
  onRetry?: () => void
}) {
  const [snapshot, setSnapshot] = useState<EmberSnapshot>()
  const [failed, setFailed] = useState(false)
  const [notices, setNotices] = useState<Notice[]>([])
  const [offline, setOffline] = useState(!navigator.onLine)
  const serial = useRef(0)
  const previousErrors = useRef(new Set<string>())
  const storageKey = 'ember:collections:v1:' + mode
  const [prefs, setPrefs] = useState(() => loadPreferences(storageKey))
  const details = useRef(
    new Map<string, { expires: number; value: Promise<GameDetail> }>()
  )
  const toast = useCallback((message: string, error = false) => {
    const id = ++serial.current
    setNotices((items) =>
      [
        ...items.filter((t) => t.message !== message),
        { id, message, error }
      ].slice(-3)
    )
  }, [])
  const receive = useCallback((next: EmberSnapshot) => {
    setSnapshot(next)
    setFailed(false)
  }, [])
  const load = useCallback(
    () =>
      bridge
        .snapshot()
        .then(receive)
        .catch(() => setFailed(true)),
    [bridge, receive]
  )
  useEffect(() => {
    let valid = true
    const unsubscribe = bridge.onChange((next) => {
      valid = false
      receive(next)
    })
    void bridge
      .snapshot()
      .then((next) => {
        if (valid) receive(next)
      })
      .catch(() => {
        if (valid) setFailed(true)
      })
    const connection = () => setOffline(!navigator.onLine)
    window.addEventListener('online', connection)
    window.addEventListener('offline', connection)
    return () => {
      valid = false
      unsubscribe()
      window.removeEventListener('online', connection)
      window.removeEventListener('offline', connection)
    }
  }, [bridge, receive])
  useEffect(() => {
    const current = new Set(snapshot?.errors)
    for (const error of current)
      if (!previousErrors.current.has(error)) toast(error, true)
    previousErrors.current = current
  }, [snapshot?.errors, toast])
  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(prefs))
    } catch {
      toast('Could not save library preferences.', true)
    }
  }, [prefs, storageKey, toast])
  const data = snapshot ?? emptySnapshot
  const settings = useMemo(
    () => ({ ...defaultSettings, ...data.settings }),
    [data.settings]
  )
  useLayoutEffect(() => {
    const root = document.documentElement
    root.dataset.theme = settings.theme
    root.dataset.accent = settings.accent
    root.dataset.cardSize = settings.cardSize
    root.dataset.reduceMotion = String(settings.reduceMotion)
    root.style.zoom = String(settings.uiScale / 100)
  }, [settings])
  const library = useMemo(() => indexLibrary(data, prefs), [data, prefs])
  const report = useCallback(
    async (operation: Promise<void>, message: string) => {
      try {
        await operation
      } catch (error) {
        const reason =
          error instanceof Error
            ? error.message.replace(
                /^Error invoking remote method '[^']+': (?:Error: )?/,
                ''
              )
            : ''
        toast(reason && reason.length < 200 ? reason : message, true)
      }
    },
    [toast]
  )
  const online = !(offline || data.offline || preview === 'offline')
  const detail = useCallback<EmberState['detail']>(
    (game) => {
      // Local detail is assembled in memory and can change as a lookup finishes.
      if (game.provider === 'local') return bridge.detail('local', game.id)
      const key = gameKey(game)
      const cached = details.current.get(key)
      if (cached && cached.expires > Date.now()) return cached.value
      const pending = bridge
        .detail(game.provider, game.id)
        .catch((e: unknown) => {
          details.current.delete(key)
          throw e
        })
      if (details.current.size >= 100)
        details.current.delete([...details.current.keys()][0])
      details.current.set(key, {
        value: pending,
        expires: Date.now() + 5 * 60_000
      })
      return pending
    },
    [bridge]
  )
  const services = useMemo(() => {
    const action: EmberState['action'] = (game, verb) => {
      if (mode === 'mock' && verb === 'show-folder') {
        toast('Folders are available in the desktop app.')
        return Promise.resolve()
      }
      details.current.delete(gameKey(game))
      return report(
        bridge.action(game.provider, game.id, verb),
        'Unable to ' + verb + ' this game.'
      )
    }
    const download: EmberState['download'] = (id, verb) => {
      if (mode === 'mock' && verb === 'open') {
        toast('Folders are available in the desktop app.')
        return Promise.resolve()
      }
      return report(
        bridge.download(id, verb),
        'Unable to change this download.'
      )
    }
    const clear = () => details.current.clear()
    return {
      toast,
      action,
      download,
      detail,
      localCandidates: (id, query) => bridge.localCandidates(id, query),
      localMatch: (id, choice) => bridge.localMatch(id, choice),
      localSource: async (id, link) => {
        if (mode === 'mock') {
          toast('Source links open in the desktop app.')
          return
        }
        await bridge.localSource(id, link)
      },
      prefetch: (game) => {
        void detail(game).catch(() => undefined)
      },
      search: async (query, signal, provider) => {
        signal?.throwIfAborted()
        const result = await bridge.search(query, provider)
        signal?.throwIfAborted()
        return result
      },
      updateSettings: async (patch: Partial<Settings>) => {
        const { steamApiKey, ...safe } = patch
        if (steamApiKey === undefined)
          setSnapshot((prev) =>
            prev ? { ...prev, settings: { ...prev.settings, ...safe } } : prev
          )
        try {
          await bridge.settings(patch)
        } catch {
          // The key form owns the inline error and clears its input on success.
          if (steamApiKey !== undefined) {
            await load()
            throw new Error('Could not update the Steam Web API key.')
          }
          toast('Could not save settings. Check the value and try again.', true)
          await load()
        }
      },
      connect: async (provider) => {
        clear()
        await bridge.connect(provider)
      },
      disconnect: (provider) => {
        clear()
        return report(bridge.disconnect(provider), 'Could not sign out.')
      },
      refresh: async (provider) => {
        clear()
        onRetry?.()
        const message = 'This store is unreachable right now.'
        if (
          provider &&
          provider !== 'steam' &&
          provider !== 'epic' &&
          !provider.startsWith('plugin-')
        )
          return report(bridge.refresh(provider), message)
        // Account sync failures are reported inline. A rejected IPC call can
        // contain sensitive details, including when refreshing every account.
        try {
          await bridge.refresh(provider)
        } catch {
          toast(message, true)
        }
      },
      native: async (op) => {
        const result = await bridge.native(op)
        if (mode === 'mock' && op === 'open-downloads' && result) toast(result)
        return result
      },
      scan: (paths) => bridge.scan(paths),
      info: () => bridge.info(),
      pickFolder: () => bridge.pickFolder(),
      gameSettings: (g) => bridge.gameSettings(g.provider, g.id),
      saveGameSettings: (g, patch) =>
        bridge.saveGameSettings(g.provider, g.id, patch)
    } satisfies Partial<EmberState>
  }, [bridge, detail, load, mode, onRetry, report, toast])
  const primary = useCallback<EmberState['primary']>(
    async (game) => {
      const state = library.installState(game)
      const job = library.task(game)
      if (
        (state === 'downloading' ||
          state === 'updating' ||
          state === 'paused') &&
        job
      )
        return services.download(
          job.id,
          state === 'paused' ? 'resume' : 'pause'
        )
      if (state === 'error' && job) return services.download(job.id, 'retry')
      const verbs = {
        owned: 'install',
        installed: 'play',
        running: 'focus',
        'not-owned': 'buy',
        'update-available': 'update',
        error: 'retry'
      } as const
      if (Object.hasOwn(verbs, state))
        await services.action(game, verbs[state as keyof typeof verbs])
    },
    [library, services]
  )
  function changeMembership(game: GameSummary, name: string, include: boolean) {
    const id = gameKey(game)
    setPrefs((p) => {
      const names = new Set(
        p.membership[id] ?? library.entry(game)?.collections
      )
      if (include) names.add(name)
      else names.delete(name)
      return { ...p, membership: { ...p.membership, [id]: [...names] } }
    })
  }

  const state: EmberState = {
    ...library,
    ...services,
    edits: (game) => prefs.edits?.[gameKey(game)],
    editGame(game, patch) {
      setPrefs((previous) => {
        const edits = { ...previous.edits }
        if (Object.keys(patch).length) edits[gameKey(game)] = patch
        else delete edits[gameKey(game)]
        return { ...previous, edits }
      })
    },
    appUpdate: data.appUpdate,
    databaseUpdate: data.databaseUpdate,
    primary,
    settings,
    isDemo: mode === 'mock',
    offline: !online,
    status:
      preview && preview !== 'ready' ? preview : !online ? 'offline' : 'ready',
    toggleFavorite(game) {
      const id = gameKey(game)
      setPrefs((p) => ({
        ...p,
        favorites: {
          ...p.favorites,
          [id]: !(p.favorites[id] ?? library.entry(game)?.favorite)
        }
      }))
    },
    toggleWishlist(game) {
      const id = gameKey(game)
      setPrefs((p) => ({
        ...p,
        wishlist: p.wishlist.includes(id)
          ? p.wishlist.filter((k) => k !== id)
          : [...p.wishlist, id]
      }))
    },
    createCollection(name) {
      const value = name.trim()
      if (value)
        setPrefs((p) => ({
          ...p,
          collections: [...new Set([...p.collections, value])]
        }))
    },
    setCollection: changeMembership
  }

  if (!snapshot)
    return (
      <main className="ember-boot">
        {failed ? (
          <div role="alert">
            Could not load your library. <button onClick={load}>Retry</button>
          </div>
        ) : (
          <img src="./ember.svg" width="64" height="64" alt="Loading Ember" />
        )}
      </main>
    )
  return (
    <EmberContext.Provider value={state}>
      {children}
      <ToastStack>
        {notices.map((t) => (
          <Toast
            key={t.id}
            message={t.message}
            error={t.error}
            onClose={() =>
              setNotices((items) => items.filter((n) => n.id !== t.id))
            }
          />
        ))}
      </ToastStack>
    </EmberContext.Provider>
  )
}
