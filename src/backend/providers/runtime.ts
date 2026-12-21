import { BrowserWindow, dialog, net, shell } from 'electron'
import type {
  Account,
  Capability,
  DownloadAction,
  EmberSnapshot,
  GameAction,
  GameSummary,
  LaunchSettings,
  LibraryEntry,
  LocalMatchChoice,
  LocalSource,
  NativeAction,
  ProviderId,
  Settings
} from 'common/types/ember'
import { isOnline, onConnectivityChange } from 'backend/online_monitor'
import { appFolder, publicDir } from 'backend/constants/paths'
import { AppUpdates } from 'backend/updates/appUpdates'
import { GameDatabase } from 'backend/updates/gameDatabase'
import { isUpdateRestarting } from 'backend/updates/restart'
import { NativeActivity } from './nativeActivity'
import { LocalMetadata } from './localMetadata'
import { LocalDetection } from './localDetection'
import type { LocalIdentity } from './localIdentity'
import { allProviders, getProvider } from './registry'
import type { Provider } from './types'
import {
  controlTask,
  hasActiveTransfers,
  hasRunningLaunches,
  listTasks,
  registerBuiltins,
  setDownloadLimit,
  subscribeTasks
} from './official'
import { NativeSettings } from './native'
import { focusInstalledGame } from './nativeFocus'
import { readLaunchSettings, writeLaunchSettings } from './nativeGame'
import { scanLibrary, showFolder } from './nativeLibrary'
import { gameId, searchText } from './nativeValidation'
import { catalogErrorMessage } from './astralCatalogError'
import { SteamSignInError } from './steamAuth'
import { steamSyncMessage } from './steamErrors'

type ProviderState = {
  account: Account
  games: GameSummary[]
  entries: LibraryEntry[]
  catalog: GameSummary[]
}

function requireCapability(provider: Provider, capability: Capability) {
  if (!provider.capabilities.has(capability)) {
    throw new Error('This action is not supported by this provider.')
  }
}

function emptyState(provider: Provider): ProviderState {
  return {
    account: {
      provider: provider.id,
      providerName: provider.displayName,
      capabilities: [...provider.capabilities],
      connected: false
    },
    games: [],
    entries: [],
    catalog: []
  }
}

export class EmberRuntime {
  private readonly state = new Map<ProviderId, ProviderState>()
  private readonly settings: NativeSettings
  private readonly metadata: LocalMetadata
  private readonly database: GameDatabase = new GameDatabase(
    appFolder,
    publicDir,
    () => this.notify(),
    (rows, persist) => this.detection.applyIndex(rows, persist),
    () => this.revisitLocal()
  )
  private readonly detection: LocalDetection = new LocalDetection(
    appFolder,
    publicDir,
    () => this.database.readCached()
  )
  private readonly updates = new AppUpdates(
    () => this.notify(),
    () => this.updateBlocked()
  )
  private localGeneration = 0
  private readonly jobs = new Set<string>()
  private readonly busy = new Set<ProviderId>()
  private readonly running = new Map<string, EmberSnapshot['running'][number]>()
  private readonly errors = new Map<ProviderId, string>()
  private readonly syncErrors = new Map<ProviderId, string>()
  private readonly catalogErrors = new Map<ProviderId, string>()
  private steamKeyChanged = false
  private readonly knownResults = new Map<string, GameSummary>()
  private readonly started: Promise<void>
  private online = net.isOnline()
  private initialized = false
  private storesReady = false
  private searchRequest?: AbortController
  private pending?: NodeJS.Timeout

  constructor(
    private readonly window: BrowserWindow,
    private readonly changed: (snapshot: EmberSnapshot) => void,
    private readonly managersReady: Promise<unknown> = Promise.resolve()
  ) {
    registerBuiltins()
    this.settings = new NativeSettings(window)
    this.metadata = new LocalMetadata(appFolder, () => this.notify(120))
    this.updates.start(this.online)
    this.updateLookups()
    setDownloadLimit(this.settings.current.concurrentDownloads ?? 1)
    for (const provider of allProviders())
      this.state.set(provider.id, emptyState(provider))
    this.started = this.start()
    // Steam and the public catalog have no dependency on the store CLI
    // processes. A slow external manager should not prevent their first sync.
    void this.started.then(() => {
      if (!window.isDestroyed() && isOnline()) this.warm('independent')
    })
    void Promise.all([this.started, this.managersReady]).then(() => {
      this.storesReady = true
      if (!window.isDestroyed() && isOnline()) this.warm('managed')
    })
    const unsubscribe = subscribeTasks(() => this.notify(300))
    window.once('closed', () => {
      unsubscribe()
      this.updates.close()
      this.database.close()
      this.metadata.close()
      this.searchRequest?.abort()
      clearTimeout(this.pending)
    })
    onConnectivityChange((status) => {
      if (window.isDestroyed() || status === 'check-online') return
      this.online = status === 'online'
      this.updates.setOnline(this.online)
      this.updateLookups()
      this.notify()
      if (this.online && this.initialized)
        this.warm(this.storesReady ? 'all' : 'independent')
    })
  }

  private updateLookups() {
    const enabled = this.settings.current.localMetadata !== false
    this.metadata.configure(enabled, this.online)
    this.database.configure(enabled, this.online && process.env.CI !== 'e2e')
  }

  private updateBlocked() {
    if (this.running.size || hasRunningLaunches() || hasActiveTransfers())
      return true
    // Paused downloads have a pending async iterator but no running worker.
    const paused = new Set(
      listTasks()
        .filter((task) => task.state === 'paused')
        .map((task) => task.provider + ':' + task.gameId)
    )
    return [...this.jobs].some((key) => !paused.has(key))
  }

  private async start() {
    await Promise.all([
      this.settings.refreshKey(),
      ...allProviders().map((provider) =>
        this.readLibrary(provider).catch(() => {
          this.errors.set(
            provider.id,
            `Could not read the ${provider.displayName} library.`
          )
        })
      )
    ])
    this.initialized = true
  }

  private warm(group: 'all' | 'managed' | 'independent') {
    for (const provider of allProviders()) {
      const independent = provider.id === 'steam' || provider.id === 'astral'
      if (group !== 'all' && (group === 'independent') !== independent) continue
      const current = this.state.get(provider.id)
      if (
        (!current?.account.connected && provider.id !== 'steam') ||
        this.busy.has(provider.id)
      )
        continue
      void this.sync(provider, true).catch(() => undefined)
    }
  }

  private notify(delay = 20) {
    if (!this.initialized || this.pending || this.window.isDestroyed()) return
    this.pending = setTimeout(() => {
      this.pending = undefined
      if (!this.window.isDestroyed()) this.changed(this.view())
    }, delay)
  }

  private view(): EmberSnapshot {
    const stores = [...this.state.values()]
    return {
      appUpdate: this.updates.state,
      databaseUpdate: this.database.state,
      accounts: stores.map(({ account }) => ({
        ...account,
        syncError: this.syncErrors.get(account.provider),
        catalogError: this.catalogErrors.get(account.provider),
        syncing: this.busy.has(account.provider)
      })),
      games: stores.flatMap(({ account, games, catalog }) =>
        account.provider === 'local'
          ? games.map((game) => this.metadata.summary(game))
          : [...games, ...catalog]
      ),
      entries: stores.flatMap((store) => store.entries),
      downloads: listTasks(),
      settings: this.settings.current,
      running: [...this.running.values()],
      offline: !this.online,
      errors: [...this.errors.values()]
    }
  }

  async snapshot() {
    await this.started
    return this.view()
  }

  /** Read only local caches on startup, and never clear a good library on network failure. */
  private async readLibrary(provider: Provider, remote = false) {
    const account = await provider.refreshAccount()
    const canRead =
      account.connected || provider.id === 'steam' || provider.id === 'local'
    const games =
      !canRead || !provider.capabilities.has('library')
        ? []
        : !remote && provider.listCachedLibrary
          ? await provider.listCachedLibrary()
          : await provider.listLibrary()
    let entries: LibraryEntry[] = []
    if (games.length) {
      entries = provider.listEntries
        ? await provider.listEntries()
        : (
            await Promise.all(
              games.map((game) => provider.getLibraryEntry(game.id))
            )
          ).filter((entry): entry is LibraryEntry => !!entry)
    }
    const refreshed = remote ? await provider.refreshAccount() : account
    const previous = this.state.get(provider.id)
    const ids = new Set(games.map(({ id }) => id))
    const catalog =
      refreshed.connected || provider.id === 'steam'
        ? (previous?.catalog || []).filter((game) => !ids.has(game.id))
        : []
    this.state.set(provider.id, {
      account: {
        ...refreshed,
        // The public store has no remote account to report a sync time.
        ...(provider.id === 'astral' && {
          lastSync: previous?.account.lastSync
        }),
        providerName: provider.displayName,
        capabilities: [...provider.capabilities]
      },
      games,
      entries,
      catalog
    })
    if (provider.id === 'local') {
      // Hydration and lookup are independent of library and launch availability.
      void this.identifyLocal(provider, games, entries).catch(() => {
        this.errors.set('local', 'Could not load saved game information.')
        this.notify()
      })
    }
  }

  private revisitLocal() {
    const local = this.state.get('local')
    if (!local || this.window.isDestroyed()) return
    void this.identifyLocal(
      getProvider('local'),
      local.games,
      local.entries
    ).catch(() => {
      this.errors.set('local', 'Could not refresh local game information.')
      this.notify()
    })
  }

  private async identifyLocal(
    provider: Provider,
    games: GameSummary[],
    entries: LibraryEntry[]
  ) {
    const epoch = ++this.localGeneration
    const hints = new Map<string, LocalIdentity>()
    if (games.length) {
      await this.detection.ready()
      if (epoch !== this.localGeneration || this.window.isDestroyed()) return
      for (const game of games) {
        const executable = provider.localExecutable?.(game.id)
        const hint = executable && this.detection.identify(executable)
        if (hint) hints.set(game.id, hint)
      }
    }
    await this.metadata.reconcile(games, entries, hints)
  }

  private async catalog(provider: Provider) {
    const current = this.state.get(provider.id)
    if (
      !current ||
      !this.online ||
      (provider.id === 'astral' && process.env.CI === 'e2e') ||
      (!current.account.connected && provider.id !== 'steam') ||
      !provider.capabilities.has('store')
    )
      return
    try {
      const games = await provider.search('', 1)
      if (this.state.get(provider.id) !== current) return
      const ids = new Set(current.games.map((game) => game.id))
      // An installable public listing can be marked owned without having a
      // library record. Only the installed rows belong to the saved library.
      current.catalog = games.filter((game) => {
        if (game.provider !== provider.id || ids.has(game.id)) return false
        if (game.owned && provider.id !== 'astral') return false
        ids.add(game.id)
        return true
      })
      this.catalogErrors.delete(provider.id)
    } catch (error) {
      if (provider.id !== 'astral' && provider.id !== 'steam') throw error
      if (this.state.get(provider.id) === current)
        this.catalogErrors.set(provider.id, catalogErrorMessage(error))
    }
  }

  private async sync(provider: Provider, explicit: boolean) {
    if (this.busy.has(provider.id)) return
    this.busy.add(provider.id)
    this.errors.delete(provider.id)
    this.notify()
    try {
      const connected = this.state.get(provider.id)?.account.connected
      if (
        explicit &&
        connected &&
        provider.sync &&
        (this.online || provider.id === 'astral')
      ) {
        if (provider.id !== 'astral' && provider.id !== 'steam')
          await this.managersReady
        await provider.sync()
      }
      await this.readLibrary(provider, this.online)
      this.syncErrors.delete(provider.id)
      if (provider.id === 'astral' && explicit && connected) {
        const current = this.state.get(provider.id)
        if (current?.account.connected) current.account.lastSync = Date.now()
      }
      if (
        this.online &&
        this.settings.current.autoUpdatePolicy === 'auto' &&
        provider.capabilities.has('update')
      ) {
        for (const game of this.state.get(provider.id)?.entries || []) {
          const token = provider.id + ':' + game.gameId
          if (
            !game.installed ||
            !game.updateAvailable ||
            this.running.has(token) ||
            this.jobs.has(token)
          )
            continue
          void this.action(provider.id, game.gameId, 'update').catch(() => {
            this.errors.set(
              provider.id,
              'An automatic update failed. Check Downloads.'
            )
            this.notify()
          })
        }
      }
      this.notify()
      await this.catalog(provider)
    } catch (error) {
      if (provider.id === 'steam') {
        // A remote API outage must not hide newly installed Steam games.
        if (provider.listCachedLibrary)
          await this.readLibrary(provider).catch(() => undefined)
        this.syncErrors.set(
          'steam',
          steamSyncMessage(error) ??
            'Could not refresh Steam. Check your connection and try again.'
        )
        return
      }
      if (provider.id === 'astral') {
        this.syncErrors.set(
          'astral',
          'Could not refresh the saved AstralGames library. Check your storage and try again.'
        )
        // A broken local profile should still allow browsing the catalog.
        this.notify()
        await this.catalog(provider)
        return
      }
      this.errors.set(
        provider.id,
        `Could not refresh ${provider.displayName}. Showing cached games.`
      )
      throw error
    } finally {
      this.busy.delete(provider.id)
      if (provider.id === 'steam' && this.steamKeyChanged) {
        this.steamKeyChanged = false
        if (this.settings.current.steamApiKeySaved === false)
          this.syncErrors.delete('steam')
        else if (!this.window.isDestroyed()) void this.sync(provider, true)
      }
      this.notify()
    }
  }

  async refresh(id?: ProviderId) {
    await this.started
    if (id !== undefined) return this.sync(getProvider(id), true)
    await Promise.all(
      allProviders().map((provider) => this.sync(provider, true))
    )
  }

  async account(id: ProviderId, connect: boolean) {
    await this.started
    if (id === 'local') {
      if (connect) await this.native('add-local')
      return
    }
    if (this.busy.has(id)) {
      if (id === 'steam') throw new SteamSignInError('busy')
      throw new Error('Wait for the current sync to finish.')
    }
    const provider = getProvider(id)
    this.busy.add(id)
    this.notify()
    try {
      if (connect) await provider.authenticate()
      else await provider.disconnect()
      this.searchRequest?.abort()
      this.knownResults.clear()
      this.state.set(id, emptyState(provider))
      this.errors.delete(id)
      this.syncErrors.delete(id)
      this.catalogErrors.delete(id)
      await this.settings.refreshKey()
      await this.readLibrary(provider)
    } catch (error) {
      if (id === 'steam' && connect && !(error instanceof SteamSignInError)) {
        throw new SteamSignInError('storage')
      }
      throw error
    } finally {
      this.busy.delete(id)
      this.notify()
    }
    if (connect) void this.sync(provider, false).catch(() => undefined)
  }

  async search(input: string, scope?: ProviderId) {
    const term = searchText.parse(input).trim()
    this.searchRequest?.abort()
    if (!term) return []
    const { signal } = (this.searchRequest = new AbortController())
    await this.started
    // A store-specific query stays with that store. Global search can still
    // show results from the other providers if one of them is unreachable.
    const providers =
      scope === undefined ? allProviders() : [getProvider(scope)]
    const results = await Promise.all(
      providers.map(async (provider) => {
        if (
          signal.aborted ||
          (provider.id === 'astral' && process.env.CI === 'e2e') ||
          (!this.state.get(provider.id)?.account.connected &&
            provider.id !== 'steam') ||
          !provider.capabilities.has('search')
        )
          return []
        if (provider.capabilities.has('store') && !this.online) return []
        try {
          return await provider.search(term, 1, signal)
        } catch {
          if (scope !== undefined && !signal.aborted)
            throw new Error('Could not search this store. Try again.')
          return []
        }
      })
    )
    if (signal.aborted) return []
    const games = results.flat().map((game) => this.metadata.summary(game))
    this.remember(games)
    return games
  }

  private remember(games: GameSummary[]) {
    for (const game of games) {
      this.knownResults.set(game.provider + ':' + game.id, game)
    }
    while (this.knownResults.size > 1000) {
      const key = this.knownResults.keys().next().value
      if (key !== undefined) this.knownResults.delete(key)
    }
  }

  private game(id: ProviderId, key: string) {
    gameId.parse(key)
    const provider = getProvider(id)
    const state = this.state.get(id)
    const libraryGame = state?.games.find((game) => game.id === key)
    const game =
      libraryGame ??
      state?.catalog.find((game) => game.id === key) ??
      this.knownResults.get(id + ':' + key)
    if (!game) throw new Error('Game unavailable. Refresh your library.')
    const entry = state?.entries.find((item) => item.gameId === key)
    const activity = new NativeActivity(
      appFolder,
      id,
      state?.account.displayName,
      key
    )
    return { provider, game, entry, inLibrary: !!libraryGame, activity }
  }

  async detail(id: ProviderId, key: string) {
    await this.started
    const { provider, inLibrary, activity } = this.game(id, key)
    const detail = this.metadata.detail(await provider.getDetail(key))
    if (detail.dlc)
      this.remember(detail.dlc.filter((game) => game.provider === id))
    return inLibrary ? activity.include(detail) : detail
  }

  private async localGame(key: string) {
    await this.started
    if (!this.game('local', key).inLibrary)
      throw new Error('Local game unavailable.')
  }

  async localCandidates(key: string, query: string) {
    await this.localGame(key)
    return this.metadata.candidates(key, query)
  }

  async localMatch(key: string, choice: LocalMatchChoice) {
    await this.localGame(key)
    return this.metadata.choose(key, choice)
  }

  async localSource(key: string, link: LocalSource) {
    await this.localGame(key)
    // Only validated, edition-specific HTTPS links can leave the application.
    await shell.openExternal(this.metadata.source(key, link))
  }

  async action(id: ProviderId, key: string, action: GameAction) {
    await this.started
    const { provider, game, entry, inLibrary, activity } = this.game(id, key)
    const historyError = () => {
      this.errors.set(
        id,
        'Could not save activity. Check storage and folder permissions.'
      )
      this.notify()
    }
    const token = id + ':' + key
    if (action === 'buy') {
      requireCapability(provider, 'store')
      if (!provider.buy || game.owned)
        throw new Error('Store checkout unavailable.')
      return provider.buy(key)
    }
    // Some managers surface owned DLC only inside its parent's detail.
    if (!inLibrary) {
      const addon =
        game.owned && (action === 'install' || action === 'retry')
          ? await provider.getLibraryEntry(key)
          : undefined
      if (
        !addon ||
        addon.installed ||
        addon.gameId !== key ||
        addon.provider !== id
      )
        throw new Error('Game unavailable. Refresh your library.')
    }
    if (action === 'show-folder') return showFolder(entry?.installPath)
    if (action === 'focus' || (action === 'play' && this.running.has(token))) {
      if (
        this.running.has(token) &&
        !(await focusInstalledGame(entry?.installPath)) &&
        this.running.has(token) &&
        !this.window.isDestroyed()
      )
        this.window.minimize()
      return
    }
    if (this.running.has(token))
      throw new Error('Close this game before changing its installation.')
    if (this.jobs.has(token)) return
    if (isUpdateRestarting()) throw new Error('Ember is restarting to update.')
    if (action === 'play') {
      requireCapability(provider, 'launch')
      if (!game.installed) throw new Error('This game is not installed.')
      this.running.set(token, { provider: id, gameId: key })
      this.notify()
      try {
        const startedAt = Date.now()
        const code = await provider.launch(key)
        // Steam supplies no process handle or session duration.
        if (code === 0)
          await activity
            .log(id === 'steam' ? { label: 'Opened in Steam' } : { startedAt })
            .catch(historyError)
      } finally {
        this.running.delete(token)
        this.notify()
        await this.readLibrary(provider)
        this.notify()
      }
      return
    }
    this.jobs.add(token)
    try {
      if (action === 'uninstall') {
        requireCapability(provider, 'uninstall')
        if (!entry?.installed) throw new Error('This game is not installed.')
        await provider.uninstall(key)
        await activity.log({ label: 'Uninstalled' }).catch(historyError)
      } else {
        if (!['install', 'update', 'retry'].includes(action))
          throw new Error('Unknown game action.')
        const update =
          action === 'update' || (action === 'retry' && game.installed)
        requireCapability(provider, update ? 'update' : 'install')
        if (!game.owned || update !== game.installed)
          throw new Error('Game state changed. Refresh your library.')
        const task = update
          ? provider.update(key)
          : provider.install(key, {
              path: this.settings.installPath(provider.id),
              platform: process.platform === 'linux' ? 'linux' : 'windows'
            })
        for await (const event of task) {
          if (event.type === 'error') throw new Error(event.message)
          if (event.type === 'done')
            await activity
              .log({ label: update ? 'Updated' : 'Installed' })
              .catch(historyError)
          this.notify(300)
        }
      }
      await this.readLibrary(provider)
    } finally {
      this.jobs.delete(token)
      this.notify()
    }
  }

  async download(id: string, action: DownloadAction) {
    if (isUpdateRestarting()) throw new Error('Ember is restarting to update.')
    const task = listTasks().find((item) => item.id === id)
    if (!task) throw new Error('Download no longer available.')
    if (action === 'open') {
      if (task.state !== 'complete')
        throw new Error('Game is still installing.')
      return this.action(task.provider, task.gameId, 'show-folder')
    }
    if (action === 'retry') {
      if (task.state !== 'error')
        throw new Error('This download cannot be retried.')
      return this.action(task.provider, task.gameId, 'retry')
    }
    if (!['pause', 'resume', 'cancel', 'top'].includes(action))
      throw new Error('Unknown download action.')
    await controlTask(id, action === 'top' ? 'prioritize' : action)
    this.notify()
  }

  async updateSettings(patch: Partial<Settings>) {
    await this.settings.save(patch)
    this.updateLookups()
    if (patch.steamApiKey !== undefined) {
      this.syncErrors.delete('steam')
      if (this.state.get('steam')?.account.connected) {
        if (this.busy.has('steam')) this.steamKeyChanged = true
        else if (patch.steamApiKey) void this.sync(getProvider('steam'), true)
      }
    }
    setDownloadLimit(this.settings.current.concurrentDownloads ?? 1)
    this.notify()
  }

  async gameSettings(id: ProviderId, key: string) {
    await this.started
    return readLaunchSettings(this.game(id, key).entry)
  }

  async saveGameSettings(
    id: ProviderId,
    key: string,
    patch: Partial<LaunchSettings>
  ) {
    await this.started
    return writeLaunchSettings(this.window, this.game(id, key).entry, patch)
  }

  pickFolder() {
    return this.settings.pickFolder()
  }

  async info() {
    const [info] = await Promise.all([
      this.settings.info(),
      this.detection.ready()
    ])
    return { ...info, detectionCount: this.detection.count }
  }

  async scan(paths: string[]) {
    await this.started
    const result = await scanLibrary(
      this.window,
      paths,
      this.settings.folders,
      this.view().entries
    )
    await Promise.all(
      ['local', 'steam'].map((id) =>
        this.readLibrary(getProvider(id as ProviderId))
      )
    )
    this.notify()
    return result
  }

  async native(action: NativeAction) {
    if (action === 'check-updates') return this.updates.check()
    if (action === 'restart-update') return this.updates.restart()
    if (action === 'refresh-database') return this.database.refresh()
    if (action === 'import-detection' || action === 'remove-detection') {
      await this.detection.ready()
      const importing = action === 'import-detection'
      let path: string | undefined
      if (importing) {
        const file = await dialog.showOpenDialog(this.window, {
          title: 'Choose a game detection list',
          properties: ['openFile'],
          filters: [{ name: 'Game detection JSON', extensions: ['json'] }]
        })
        if (file.canceled || !file.filePaths[0]) return
        path = file.filePaths[0]
      }
      if (this.detection.count) {
        const decision = await dialog.showMessageBox(this.window, {
          type: 'question',
          message: importing
            ? 'Replace your game detection list?'
            : 'Remove your game detection list?',
          detail:
            'This changes local matching rules. Games and their files stay in place.',
          buttons: [importing ? 'Replace' : 'Remove', 'Cancel'],
          defaultId: 1,
          cancelId: 1
        })
        if (decision.response !== 0) return
      }
      if (path) await this.detection.importFile(path)
      else await this.detection.remove()
      await this.readLibrary(getProvider('local'))
      this.notify()
      return importing
        ? 'Game detection list imported.'
        : 'Game detection list removed.'
    }
    const message = await this.settings.run(action)
    if (action === 'add-local' || action === 'import-heroic')
      await this.readLibrary(getProvider('local'))
    if (action === 'import') {
      this.updateLookups()
      setDownloadLimit(this.settings.current.concurrentDownloads ?? 1)
    }
    this.notify()
    return message
  }
}
