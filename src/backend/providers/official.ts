import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { access, realpath, stat } from 'node:fs/promises'
import { normalize } from 'node:path'
import { app } from 'electron'
import { tsStore } from 'backend/constants/key_value_stores'
import { launchEventCallback } from 'backend/launcher'
import { isOnline } from 'backend/online_monitor'
import { libraryManagerMap } from 'backend/storeManagers'
import { GOGUser } from 'backend/storeManagers/gog/user'
import {
  configStore as gogConfig,
  installedGamesStore,
  libraryStore as gogLibrary
} from 'backend/storeManagers/gog/electronStores'
import { LegendaryUser } from 'backend/storeManagers/legendary/user'
import { libraryStore as epicLibrary } from 'backend/storeManagers/legendary/electronStores'
import { NileUser } from 'backend/storeManagers/nile/user'
import { libraryStore as amazonLibrary } from 'backend/storeManagers/nile/electronStores'
import { libraryStore as localLibrary } from 'backend/storeManagers/sideload/electronStores'
import type { GameInfo } from 'common/types'
import type { Account, Capability, GameSummary } from 'common/types/ember'
import type { Game } from 'common/types/game_manager'
import type { InstallOptions, Provider } from './types'
import { registerProvider } from './registry'
import { createSteamProvider } from './steam'
import { createSteamManifestsProvider } from './steamManifests'
import { authenticate, checkout } from './officialWindows'
import { Catalogue } from './officialCatalog'
import {
  libraryDetail,
  libraryEntry,
  libraryGame,
  plainText,
  runners,
  type ManagedId
} from './officialData'
import { queueInstall } from './officialQueue'
import { loadStorePlugins } from './storePlugins'
import { pathIsLocal, steamManaged } from './nativeValidation'

export { hasRunningLaunches } from 'backend/launcher'

export {
  controlTask,
  hasActiveTransfers,
  listTasks,
  subscribeTasks,
  setDownloadLimit
} from './officialQueue'

const common: Capability[] = ['library', 'search', 'launch', 'uninstall']
const downloadable: Capability[] = [...common, 'install', 'update']
const names = {
  epic: 'Epic Games',
  gog: 'GOG',
  amazon: 'Amazon Games',
  local: 'Local'
}
const capabilities: Record<ManagedId, Capability[]> = {
  epic: [...downloadable, 'store', 'cloud-saves'],
  gog: [...downloadable, 'store', 'cloud-saves', 'achievements'],
  amazon: downloadable,
  local: common
}

function identity(id: ManagedId) {
  switch (id) {
    case 'epic':
      return {
        connected: LegendaryUser.isLoggedIn(),
        displayName: LegendaryUser.getUserInfo()?.displayName
      }
    case 'gog': {
      const user = gogConfig.get_nodefault('userData')
      return {
        connected: GOGUser.isLoggedIn(),
        displayName: user?.username,
        avatarUrl: user?.avatar?.medium
      }
    }
    case 'amazon': {
      const user = NileUser.isLoggedIn()
      return {
        connected: Boolean(user),
        displayName: user ? user.name : undefined
      }
    }
    case 'local':
      return {
        connected: localLibrary.get('games', []).length > 0,
        displayName: 'This computer'
      }
  }
}

function cachedGames(id: ManagedId) {
  switch (id) {
    case 'local':
      return localLibrary.get('games', []).filter((game) => {
        const file = game.install.executable
        return (
          file && pathIsLocal(file) && !steamManaged(file) && !game.browserUrl
        )
      })
    case 'epic':
      return LegendaryUser.isLoggedIn() ? epicLibrary.get('library', []) : []
    case 'amazon':
      return NileUser.isLoggedIn() ? amazonLibrary.get('library', []) : []
    case 'gog': {
      if (!GOGUser.isLoggedIn()) return []
      // The GOG library and installed metadata are intentionally stored separately.
      const installs = new Map(
        installedGamesStore
          .get('installed', [])
          .map((item) => [item.appName, item])
      )
      return gogLibrary.get('games', []).map((info) => {
        const install = installs.get(info.app_name)
        return install ? { ...info, is_installed: true, install } : info
      })
    }
  }
}

function executableKey(file: string) {
  return process.platform === 'win32'
    ? normalize(file).toLowerCase()
    : normalize(file)
}

/** Called only after native selection or explicit scan review in the main process. */
export async function addLocalGame(
  path: string,
  title: string
): Promise<GameSummary> {
  if (!pathIsLocal(path) || steamManaged(path))
    throw new Error('Choose a local game file.')
  const file = await realpath(path)
  if (
    !pathIsLocal(file) ||
    steamManaged(file) ||
    !(await stat(file)).isFile() ||
    !title.trim()
  ) {
    throw new Error('Choose a local game file.')
  }
  const windows = /\.exe$/i.test(file)
  if (!windows) {
    if (process.platform === 'win32')
      throw new Error('Choose a Windows game executable.')
    await access(file, constants.X_OK)
  }
  const key = executableKey(file)
  if (
    localLibrary
      .get('games', [])
      .some(
        ({ install }) =>
          install.executable && executableKey(install.executable) === key
      )
  )
    throw new Error('This game is already in your library.')

  const info: GameInfo = {
    app_name: randomUUID(),
    runner: 'sideload',
    title: title.trim(),
    install: { executable: file, platform: windows ? 'Windows' : 'linux' },
    art_cover: '',
    art_square: '',
    is_installed: true,
    canRunOffline: true
  }
  libraryManagerMap.sideload.addNewApp(info)
  return libraryGame('local', info)
}

/** Only library records returned by a manager are eligible for game operations. */
export function createManagedProvider(id: ManagedId): Provider {
  const runner = runners[id]
  const manager = libraryManagerMap[runner]
  const catalogue = new Catalogue()
  const changed = new Map<string, GameInfo>()
  let updates = new Set<string>()
  let lastSync: number | undefined
  let index = new Map<string, { info: GameInfo; summary: GameSummary }>()

  function readLibrary() {
    const history = tsStore.raw_store
    const records = new Map<string, { info: GameInfo; summary: GameSummary }>()
    for (const cached of cachedGames(id)) {
      if (
        !cached.app_name ||
        cached.runner !== runner ||
        cached.app_name === 'gog-redist'
      )
        continue
      const info = changed.get(cached.app_name) ?? cached
      const summary = libraryGame(id, info, history[info.app_name])
      records.set(info.app_name, { info, summary })
    }
    index = records
    return [...records.values()].flatMap(({ info, summary }) =>
      info.install.is_dlc ? [] : [summary]
    )
  }

  function account(): Account {
    return {
      provider: id,
      providerName: names[id],
      capabilities: [...capabilities[id]],
      lastSync,
      ...identity(id)
    }
  }

  function owned(gameId: string) {
    if (!index.has(gameId)) readLibrary()
    const record = index.get(gameId)
    if (!record) throw new Error('This game is missing from your library.')
    return record
  }

  async function sync(firstLogin = false) {
    if (id !== 'local' && account().connected) {
      if (id === 'amazon') {
        // Nile.refresh() starts its sync in the background. Wait for it here
        // before requesting the manager's disk snapshot after a fresh login.
        const result = await libraryManagerMap.nile.runRunnerCommand(
          ['library', 'sync'],
          { abortId: 'ember-amazon-sync' }
        )
        if (result.abort || result.error)
          throw new Error('Could not refresh your library.')
      }
      if (id === 'gog' && firstLogin) {
        // Startup skips GOG until there is a signed-in account.
        await libraryManagerMap.gog.init()
      } else {
        const result = await manager.refresh()
        if (result?.abort || result?.error)
          throw new Error('Could not refresh your library.')
      }
      changed.clear()
      updates = new Set(await manager.listUpdateableGames().catch(() => []))
    }
    lastSync = Date.now()
    readLibrary()
  }

  function reload(gameId: string) {
    if (id === 'epic' || id === 'amazon') {
      const info = libraryManagerMap[runners[id]].getGameInfo(gameId, true)
      if (info) changed.set(gameId, info)
    }
    updates.delete(gameId)
    readLibrary()
    return index.get(gameId)?.info
  }

  function install(gameId: string, options?: InstallOptions) {
    if (id === 'local') throw new Error('Local games are already installed.')
    const { info } = owned(gameId)
    const path = options?.path ?? info.install.install_path
    if (!path || !pathIsLocal(path) || steamManaged(path))
      throw new Error('Choose an installation folder.')
    if (info.installable === false || Boolean(options) === info.is_installed) {
      throw new Error('This operation is unavailable for this game.')
    }
    const platform =
      id === 'gog'
        ? options?.platform === 'linux' && info.is_linux_native
          ? 'linux'
          : 'windows'
        : 'Windows'
    return queueInstall(
      {
        type: options ? 'install' : 'update',
        params: {
          runner,
          appName: gameId,
          gameInfo: info,
          platformToInstall: options
            ? platform
            : (info.install.platform ?? platform),
          path,
          installLanguage:
            id === 'gog' ? info.install.language || app.getLocale() : undefined,
          sdlList: id === 'epic' ? options?.components : undefined
        },
        addToQueueTime: Date.now(),
        startTime: 0,
        endTime: 0
      },
      () => reload(gameId)
    )
  }

  return {
    id,
    displayName: names[id],
    capabilities: new Set(capabilities[id]),
    refreshAccount: () => Promise.resolve(account()),
    async authenticate() {
      const firstLogin = id !== 'local' && !account().connected
      if (firstLogin) {
        await authenticate(id)
        if (!account().connected)
          throw new Error(
            "Couldn't connect. Try again, or check the account settings."
          )
      }
      await sync(firstLogin)
      return account()
    },
    sync,
    async disconnect() {
      if (id === 'local') return
      if (id === 'epic') await LegendaryUser.logout()
      if (id === 'gog') GOGUser.logout()
      if (id === 'amazon') await NileUser.logout()
      if (account().connected)
        throw new Error('Could not disconnect this account.')
      index.clear()
      changed.clear()
      updates.clear()
      lastSync = undefined
    },
    listLibrary: () => Promise.resolve(readLibrary()),
    localExecutable:
      id === 'local'
        ? (key) => index.get(key)?.info.install.executable
        : undefined,
    listEntries() {
      if (!index.size) readLibrary()
      return Promise.resolve(
        [...index.values()].flatMap(({ summary, info }) =>
          info.install.is_dlc
            ? []
            : [libraryEntry(summary, info, updates.has(summary.id))]
        )
      )
    },
    getLibraryEntry(gameId) {
      if (!index.has(gameId)) readLibrary()
      const record = index.get(gameId)
      return Promise.resolve(
        record && libraryEntry(record.summary, record.info, updates.has(gameId))
      )
    },
    async search(query, page = 1, signal) {
      signal?.throwIfAborted()
      if (!index.size) readLibrary()
      const term = query.trim()
      const results = [...index.values()].filter(
        ({ summary, info }) =>
          !info.install.is_dlc &&
          summary.title.toLowerCase().includes(term.toLowerCase())
      )
      const local = results
        .slice((page - 1) * 50, page * 50)
        .map(({ summary }) => summary)
      if (id !== 'epic' && id !== 'gog') return local
      const country = app.getLocaleCountryCode()?.toUpperCase() || 'US'
      const offers = await catalogue.search(id, term, page, country, signal)
      const namespaces = new Set(
        [...index.values()]
          .filter(({ info }) => !info.install.is_dlc)
          .map(({ info }) => info.namespace)
          .filter(Boolean)
      )
      const remote = offers.flatMap(({ summary, namespace }, position) =>
        index.has(summary.id) || (namespace && namespaces.has(namespace))
          ? []
          : [
              {
                ...summary,
                featured: !term && position < 5,
                trending: !term
              }
            ]
      )
      return term ? [...local, ...remote] : remote
    },
    async getDetail(gameId) {
      if (!index.has(gameId)) {
        const offer = catalogue.get(gameId)
        if (offer) {
          if (id === 'gog' && isOnline() && !offer.detail.description) {
            const product = await libraryManagerMap.gog.getProductApi(gameId, [
              'description'
            ])
            if (product) {
              const { description, languages } = product.data
              offer.detail.description = plainText(
                description?.lead || description?.full
              )
              offer.detail.languages = Object.values(languages ?? {})
            }
          }
          return offer.detail
        }
      }
      const { info, summary } = owned(gameId)
      const game: Game = manager.getGame(gameId)
      const online = id !== 'local' && isOnline()
      const [extra, achievements] = await Promise.all([
        online ? game.getExtraInfo().catch(() => info.extra) : info.extra,
        online && game.getAchievements
          ? game.getAchievements('en-US').catch(() => [])
          : []
      ])
      const dlc = info.dlcList?.flatMap(
        (item) =>
          item.releaseInfo?.flatMap(({ appId }) => {
            const addon = index.get(appId)
            return addon ? [addon.summary] : []
          }) ?? []
      )
      return libraryDetail(summary, info, extra, achievements, dlc)
    },
    async buy(gameId) {
      const offer = catalogue.get(gameId)
      if (
        !offer ||
        (id !== 'gog' && id !== 'epic') ||
        index.has(gameId) ||
        (offer.namespace &&
          [...index.values()].some(
            ({ info }) =>
              info.namespace === offer.namespace && !info.install.is_dlc
          ))
      ) {
        throw new Error('This offer is unavailable.')
      }
      await checkout(id, offer.url)
    },
    install,
    update: (gameId) => install(gameId),
    async uninstall(gameId) {
      const { info } = owned(gameId)
      if (!info.is_installed) throw new Error('This game is not installed.')
      const game: Game = manager.getGame(gameId)
      const result = await game.uninstall({
        shouldRemovePrefix: false,
        deleteFiles: false
      })
      if (result.abort || result.error)
        throw new Error('Could not uninstall this game.')
      reload(gameId)
    },
    async launch(gameId, args) {
      const { info } = owned(gameId)
      if (!info.is_installed) throw new Error('This game is not installed.')
      if (id === 'local') {
        const file = info.install.executable
        if (!file || steamManaged(await realpath(file)))
          throw new Error('Invalid local game path.')
      }
      const { status } = await launchEventCallback({
        appName: gameId,
        runner,
        args
      })
      if (status !== 'done') throw new Error('This game could not be launched.')
      return 0
    }
  }
}

export function registerBuiltins(pluginRoot: string) {
  for (const id of ['epic', 'gog', 'amazon', 'local'] as const)
    registerProvider(createManagedProvider(id))
  registerProvider(createSteamProvider())
  registerProvider(createSteamManifestsProvider())
  loadStorePlugins(pluginRoot, registerProvider)
}
