import type { Provider, InstallEvent } from 'backend/providers/types'
import type {
  DownloadTask,
  EmberBridge,
  EmberSnapshot,
  GameSummary,
  LaunchSettings,
  LocalGameCandidate,
  ProviderId,
  Settings
} from 'common/types/ember'
import { names } from '../engine'
import { gameKey } from '../useEmber'
import { mockAccounts, mockDownloads, mockEntries, mockGames } from './index'
import { applyMockInfo, mockEditions } from './localInfo'
import { mockUpdates } from './updates'

export type Scenario = 'all' | 'one' | 'none' | 'large' | 'clean'
const delay = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms))
const prefsKey = 'ember:demo:preferences'

/** Fixture providers have no native bridge or access to credentials. Changes
 * to ownership, installs, and account state are scoped to a single preview. */
export function createDemo(
  scenario: Scenario = 'all',
  onboarding = false,
  empty = false
): EmberBridge {
  const accounts = mockAccounts()
  const catalog = empty ? [] : mockGames()
  const editions = catalog.flatMap(mockEditions)
  const games = catalog.map((game) => ({ ...game }))
  const localTemplate = catalog.find((game) => game.provider === 'local')
  const entries = empty ? [] : mockEntries()
  const downloads = empty || scenario === 'clean' ? [] : mockDownloads()
  const settings: Partial<Settings> = {
    ...(JSON.parse(
      localStorage.getItem(prefsKey) || '{}'
    ) as Partial<Settings>),
    onboardingComplete: !onboarding
  }
  if (scenario === 'none' || scenario === 'one')
    accounts.forEach((a, i) => {
      a.connected = scenario === 'one' && i === 0
    })
  if (!empty && scenario === 'large') {
    const base = games.filter((g) => g.owned)
    const size = 10000 - games.filter((g) => g.owned || g.installed).length
    for (let i = 0; i < size; i++) {
      const g = base[i % base.length]
      games.push({
        ...g,
        id: 'large-' + i,
        title: g.title + ' ' + (i + 1),
        featured: false,
        trending: false,
        lastPlayed: undefined
      })
    }
  }
  const allGames: GameSummary[] = games.flatMap((g) => [g, ...(g.dlc ?? [])])
  const originalMatches = new Map(
    games.flatMap((game) =>
      game.localInfo?.match ? [[game.id, game.localInfo.match] as const] : []
    )
  )
  function edition(choice?: Pick<LocalGameCandidate, 'source' | 'id'>) {
    return editions.find(
      ({ match }) => match.id === choice?.id && match.source === choice.source
    )
  }
  function localGame(id: string) {
    const game = games.find((g) => g.id === id && g.provider === 'local')
    if (!game) throw new Error('Local game unavailable.')
    return game
  }
  function lookupAllowed() {
    if (settings.localMetadata === false)
      throw new Error('Online game info is off.')
  }
  const find = (provider: ProviderId, id: string) => {
    const g = allGames.find(
      (item) => item.id === id && item.provider === provider
    )
    if (!g) throw new Error('Game unavailable.')
    return g
  }
  const running = new Set<string>()
  const listeners = new Set<(data: EmberSnapshot) => void>()
  const updates = mockUpdates(
    notify,
    settings.localMetadata !== false,
    new URLSearchParams(globalThis.location?.search).get('update')
  )
  const launchPrefs = new Map<string, Partial<LaunchSettings>>()
  const pausedAt = new Map<string, number>()
  for (const task of downloads) {
    if (task.state === 'paused') pausedAt.set(task.id, Date.now())
    if (task.state === 'complete' || task.state === 'error')
      task.finishedAt = Date.now()
  }

  const transferRate = (speed: number) =>
    Math.min(speed, settings.speedLimitBps || Infinity)
  function visibleTask(task: DownloadTask): DownloadTask {
    const speedBps =
      task.state === 'downloading' ? transferRate(task.speedBps) : 0
    const etaSeconds =
      speedBps > 0
        ? Math.ceil((task.bytesTotal - task.bytesDone) / speedBps)
        : undefined
    // Adjust the displayed start time so a paused transfer keeps its elapsed time.
    const paused = pausedAt.get(task.id)
    const startedAt =
      task.startedAt && paused
        ? task.startedAt + Date.now() - paused
        : task.startedAt
    return { ...task, speedBps, etaSeconds, startedAt }
  }
  function view(): EmberSnapshot {
    const connected = new Set(
      accounts.filter((a) => a.connected).map((a) => a.provider)
    )
    const visible = (g: { provider: ProviderId }) => connected.has(g.provider)
    return {
      ...updates.snapshot(),
      accounts: accounts.map((a) => ({ ...a })),
      games: games.filter(visible).map((g) => ({ ...g })),
      entries: entries.filter(visible).map((e) => ({ ...e })),
      downloads: downloads.filter(visible).map(visibleTask),
      settings: { ...settings },
      running: games
        .filter((g) => running.has(gameKey(g)))
        .map((g) => ({ provider: g.provider, gameId: g.id }))
    }
  }
  function notify() {
    if (listeners.size) {
      const snapshot = view()
      listeners.forEach((fn) => fn(snapshot))
    }
  }
  function setInstalled(game: GameSummary, installed: boolean) {
    game.installed = installed
    const entry = entries.find(
      (e) => e.gameId === game.id && e.provider === game.provider
    )
    if (entry)
      Object.assign(entry, {
        installed,
        updateAvailable: false,
        sizeOnDisk: installed ? game.sizeBytes : 0,
        installPath: installed ? '~/Games/' + game.title : undefined
      })
    notify()
  }
  // Each scripted installation is driven by the same async event contract as the native managers.
  async function* install(game: GameSummary): AsyncIterable<InstallEvent> {
    const task = downloads.find(
      (t) => t.gameId === game.id && t.provider === game.provider
    )
    const bytesTotal = task?.bytesTotal || game.sizeBytes || 1e9
    const speedBps = task?.speedBps || 24_000_000
    let bytesDone = task?.bytesDone ?? 0
    if (!bytesDone) {
      yield { type: 'phase', phase: 'queued' }
      await delay(300)
      yield { type: 'phase', phase: 'preparing' }
      await delay(450)
      yield { type: 'phase', phase: 'downloading' }
    }
    // The fixture advances a full uncapped installation in 15 ticks. Resume
    // starts at the last byte received, and rate changes apply on the next tick.
    while (bytesDone < bytesTotal) {
      await delay(220)
      const step = Math.ceil(
        (bytesTotal * transferRate(speedBps)) / speedBps / 15
      )
      bytesDone = Math.min(bytesTotal, bytesDone + step)
      yield { type: 'progress', bytesTotal, bytesDone, speedBps }
    }
    for (const phase of ['verifying', 'installing'] as const) {
      yield { type: 'phase', phase }
      await delay(600)
    }
    yield { type: 'done', installPath: '~/Games/' + game.title }
  }
  const providers = new Map<ProviderId, Provider>()
  for (const account of accounts) {
    const provider = account.provider
    const local = (id: string) => find(provider, id)
    const accountGames = () =>
      games.filter((g) => g.provider === provider && account.connected)
    providers.set(provider, {
      id: provider,
      displayName: account.providerName ?? names[provider] ?? provider,
      capabilities: new Set(account.capabilities),
      authenticate: () => {
        account.connected = true
        account.lastSync = Date.now()
        notify()
        return Promise.resolve(account)
      },
      refreshAccount: () => Promise.resolve(account),
      disconnect: () => {
        account.connected = false
        notify()
        return Promise.resolve()
      },
      listLibrary: () =>
        Promise.resolve(accountGames().filter((g) => g.owned || g.installed)),
      search: (q) =>
        Promise.resolve(
          accountGames().filter((g) =>
            g.title.toLowerCase().includes(q.toLowerCase())
          )
        ),
      getDetail: (id) => {
        const game = games.find((g) => g.id === id && g.provider === provider)
        return game && account.connected
          ? Promise.resolve({ ...game })
          : Promise.reject(new Error('No game found.'))
      },
      buy: (id) => {
        local(id).owned = true
        notify()
        return Promise.resolve()
      },
      install: (id) => install(local(id)),
      update: (id) => install(local(id)),
      uninstall: (id) => {
        const game = local(id)
        if (provider === 'local') {
          // Local removal only forgets the shortcut, even in the preview.
          const index = games.findIndex((item) => item === game)
          if (index < 0) return Promise.reject(new Error('Game unavailable.'))
          games.splice(index, 1)
          allGames.splice(allGames.indexOf(game), 1)
          const entry = entries.findIndex(
            (item) => item.provider === provider && item.gameId === id
          )
          if (entry >= 0) entries.splice(entry, 1)
          originalMatches.delete(id)
          launchPrefs.delete(gameKey(game))
          notify()
        } else {
          setInstalled(game, false)
        }
        return Promise.resolve()
      },
      launch: (id) => {
        const g = local(id)
        running.add(gameKey(g))
        g.lastPlayed = Date.now()
        notify()
        return delay(4500).then(() => {
          running.delete(gameKey(g))
          notify()
          return 0
        })
      },
      getLibraryEntry: (id) =>
        Promise.resolve(
          entries.find((e) => e.gameId === id && e.provider === provider)
        )
    })
  }
  function get(id: ProviderId) {
    const provider = providers.get(id)
    if (!provider) throw new Error('Store unavailable.')
    return provider
  }
  const active = new Set<string>()
  async function run(task: DownloadTask) {
    if (active.has(task.id)) return
    active.add(task.id)
    try {
      const provider = get(task.provider)
      const source = task.updating
        ? provider.update(task.gameId)
        : provider.install(task.gameId, { path: '~/Games', platform: 'linux' })
      for await (const event of source) {
        while (task.state === 'paused' && listeners.size) await delay(100)
        if (!listeners.size || task.state === 'cancelled') break
        if (event.type === 'phase') {
          task.state = event.phase
          task.log = [...(task.log ?? []), event.phase]
        } else if (event.type === 'progress') {
          task.bytesDone = event.bytesDone
          task.bytesTotal = event.bytesTotal
          task.speedBps = event.speedBps
        } else if (event.type === 'done') {
          task.state = 'complete'
          task.speedBps = 0
          task.finishedAt = Date.now()
          setInstalled(find(task.provider, task.gameId), true)
        }
        notify()
      }
    } finally {
      active.delete(task.id)
    }
  }
  function top(task: DownloadTask) {
    const index = downloads.indexOf(task)
    if (index >= 0) downloads.splice(index, 1)
    downloads.unshift(task)
    downloads.forEach((t, i) => {
      t.queuePosition = i + 1
    })
  }
  return {
    snapshot: () => Promise.resolve(view()),
    onChange(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    async refresh(id) {
      const subset = accounts.filter(
        (a) => a.connected && (!id || id === a.provider)
      )
      subset.forEach((a) => {
        a.syncing = true
      })
      notify()
      await delay(500)
      subset.forEach((a) => {
        a.syncing = false
        a.lastSync = Date.now()
      })
      notify()
    },
    async connect(id) {
      await get(id).authenticate()
    },
    disconnect: (id) => get(id).disconnect(),
    detail: (provider, id) => get(provider).getDetail(id),
    async localCandidates(id, query) {
      await delay(100)
      localGame(id)
      lookupAllowed()
      const term = query.trim().toLowerCase()
      return editions
        .filter(({ match }) => term && match.title.toLowerCase().includes(term))
        .slice(0, 8)
        .map(({ match }) => match)
    },
    async localMatch(id, choice) {
      await delay(100)
      const game = localGame(id)
      if (choice === 'clear') {
        applyMockInfo(game, 'ignored')
      } else {
        lookupAllowed()
        const current = game.localInfo
        const manual = choice !== 'retry' || current?.manual === true
        const result = edition(
          choice === 'retry'
            ? (current?.match ?? originalMatches.get(id))
            : choice
        )
        if (!result) throw new Error('No game found.')
        applyMockInfo(game, result, manual)
      }
      notify()
    },
    localSource: () => Promise.resolve(),
    async search(query, provider) {
      if (provider !== undefined) return get(provider).search(query)
      return (
        await Promise.all([...providers.values()].map((p) => p.search(query)))
      ).flat()
    },
    async action(provider, id, verb) {
      const p = get(provider)
      const game = find(provider, id)
      if (verb === 'buy') return p.buy?.(id)
      if (verb === 'uninstall') return p.uninstall(id)
      if (verb === 'play') {
        void p.launch(id)
        return
      }
      if (verb === 'show-folder' || verb === 'focus') return
      const old = downloads.find(
        (t) => t.provider === provider && t.gameId === id
      )
      if (old) downloads.splice(downloads.indexOf(old), 1)
      const task: DownloadTask = {
        id: crypto.randomUUID(),
        gameId: id,
        provider,
        state: 'queued',
        speedBps: 0,
        startedAt: Date.now(),
        bytesDone: 0,
        bytesTotal: game.sizeBytes || 1e9,
        queuePosition: 1,
        updating: verb === 'update'
      }
      top(task)
      void run(task)
    },
    download(id, verb) {
      const task = downloads.find((t) => t.id === id)
      if (task) {
        if (verb === 'pause') {
          pausedAt.set(id, Date.now())
          task.state = 'paused'
          task.log = [...(task.log ?? []), 'Paused by user']
        }
        if (verb === 'top') top(task)
        if (verb === 'resume' || verb === 'retry' || verb === 'cancel') {
          const now = Date.now()
          const paused = pausedAt.get(id)
          if (task.startedAt && paused) task.startedAt += now - paused
          pausedAt.delete(id)
          if (verb === 'cancel') {
            task.state = 'cancelled'
            task.finishedAt = now
            task.log = [...(task.log ?? []), 'Cancelled by user']
          } else {
            if (verb === 'retry') {
              task.startedAt = now
              task.bytesDone = 0
              delete task.error
              delete task.finishedAt
            }
            task.state =
              task.bytesDone || active.has(task.id) ? 'downloading' : 'queued'
            task.startedAt ??= now
            task.speedBps ||= 24_000_000
            task.log = [
              ...(task.log ?? []),
              verb === 'resume' ? 'Resumed' : 'Retrying installation'
            ]
            void run(task)
          }
        }
        notify()
      }
      return Promise.resolve()
    },
    settings(patch) {
      const { steamApiKey, ...safe } = patch
      if (steamApiKey !== undefined) safe.steamApiKeySaved = !!steamApiKey
      Object.assign(settings, safe)
      if (safe.localMetadata !== undefined)
        updates.enableDatabase(safe.localMetadata)
      if (safe.localMetadata === true) {
        for (const game of games) {
          if (game.localInfo?.status !== 'disabled') continue
          const source = edition(originalMatches.get(game.id))
          if (source) applyMockInfo(game, source)
        }
      }
      localStorage.setItem(prefsKey, JSON.stringify(settings))
      notify()
      return Promise.resolve()
    },
    gameSettings: (provider, id) =>
      Promise.resolve(launchPrefs.get(provider + ':' + id) ?? {}),
    saveGameSettings: (provider, id, patch) => {
      const key = provider + ':' + id
      launchPrefs.set(key, { ...launchPrefs.get(key), ...patch })
      return Promise.resolve()
    },
    info: () =>
      Promise.resolve({
        folders: ['~/Games', '~/.local/share/Steam', '/mnt/Games'],
        diskFreeBytes: 384e9,
        diskTotalBytes: 1e12,
        orphans: ['~/Games/Unfinished download'],
        version: updates.version,
        platform: 'linux'
      }),
    scan: async (paths) => {
      await delay(650)
      return Object.fromEntries(paths.map((p, i) => [p, i + 2]))
    },
    pickFolder: () => Promise.resolve('~/Games/Indie'),
    native(op) {
      if (op === 'check-updates') return updates.check()
      if (op === 'refresh-database') return updates.refreshDatabase()
      if (op === 'restart-update') {
        const inProgress = downloads.some(
          (task) =>
            !['cancelled', 'complete', 'error', 'paused'].includes(
              task.state
            ) &&
            accounts.some((a) => a.provider === task.provider && a.connected)
        )
        return updates.restart(running.size > 0 || inProgress)
      }
      if (op === 'add-local') {
        const local = accounts.find((a) => a.provider === 'local')
        if (local) local.connected = true
        const source = localTemplate
        if (!source) return Promise.resolve(undefined)
        const game = {
          ...source,
          id: crypto.randomUUID(),
          title: source.title + ' (local copy)',
          installed: true,
          owned: true,
          addedAt: Date.now()
        }
        if (source.localInfo?.match)
          originalMatches.set(game.id, source.localInfo.match)
        if (settings.localMetadata === false) applyMockInfo(game, 'disabled')
        games.push(game)
        allGames.push(game)
        notify()
        return Promise.resolve(game.title)
      }
      return Promise.resolve('Available in the desktop app.')
    }
  }
}
