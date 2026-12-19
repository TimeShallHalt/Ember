import type { Account, GameSummary } from 'common/types/ember'
import {
  emptyPreferences,
  emptySnapshot,
  indexLibrary,
  isLibraryGame
} from 'frontend/shell/engine'
import { catalogMatches, storeSections } from '../storefront'

const account: Account = {
  provider: 'astral',
  connected: true,
  disconnectable: false,
  capabilities: ['library', 'install', 'launch', 'search', 'store']
}
const listing: GameSummary = {
  provider: 'astral',
  id: 'orbit',
  title: 'Second Orbit',
  tags: [],
  owned: true,
  installed: false
}
const installed: GameSummary = {
  ...listing,
  id: 'garden',
  title: 'Hidden Garden',
  installed: true,
  lastPlayed: 10
}
const purchase: GameSummary = { ...listing, provider: 'gog' }

describe('public store catalog', () => {
  it('keeps install actions without inventing a library entry or an owned game count', () => {
    const games = [listing, installed, purchase]
    const accounts: Account[] = [account, { ...account, provider: 'gog' }]
    const state = indexLibrary(
      { ...emptySnapshot, accounts, games },
      emptyPreferences
    )
    expect(state.installState(listing)).toBe('owned')
    expect(state.entry(listing)).toBeUndefined()
    expect(state.installState(installed)).toBe('installed')
    expect(state.entry(installed)?.installed).toBe(true)
    expect(state.entry(purchase)?.installed).toBe(false)
    expect(games.filter(isLibraryGame)).toEqual([installed, purchase])
    const home = storeSections(accounts, games, state.entries)
    expect(home.owned.get('astral')).toBe(1)
    expect(home.owned.get('gog')).toBe(1)
    expect(home.history).toEqual([installed])
    expect(home.libraryGames).toEqual([installed, purchase])
  })

  it('keeps every loaded discovery row while syncing and after a failed refresh', () => {
    const page = Array.from({ length: 24 }, (_, index) => ({
      ...listing,
      id: String(index),
      title: 'Game ' + index
    }))
    for (const status of [
      { syncing: true },
      { catalogError: 'Store unavailable.' }
    ]) {
      const store = storeSections(
        [{ ...account, ...status }],
        [purchase, installed, ...page],
        [],
        account.provider
      )
      expect(store.libraryGames).toEqual([installed])
      expect(catalogMatches(account.provider, store.games, '')).toEqual(page)
      expect(
        catalogMatches(account.provider, store.games, '  gAme 23  ')
      ).toEqual([page[23]])
      expect(store.connected[0]).toMatchObject(status)
    }
  })

  it('merges search hits for this store only and honors a newer install state', () => {
    const extra = { ...listing, id: 'other', title: 'Another Garden' }
    const stale = { ...installed, installed: false }
    expect(
      catalogMatches('astral', [listing, installed, purchase], 'garden', [
        { ...extra, provider: 'gog' },
        stale,
        purchase,
        extra,
        extra
      ])
    ).toEqual([installed, extra])
    expect(catalogMatches('astral', [listing], ' ', [extra])).toEqual([listing])
    expect(catalogMatches('astral', [listing], 'missing', [purchase])).toEqual(
      []
    )
  })

  it('retains normal uninstalled purchases and locally installed Steam games', () => {
    const localInstall: GameSummary = {
      ...installed,
      provider: 'steam',
      owned: false
    }
    expect(isLibraryGame(localInstall)).toBe(true)
    expect(isLibraryGame(purchase)).toBe(true)
    expect(isLibraryGame({ ...purchase, owned: false })).toBe(false)
    const disconnected = storeSections(
      [{ ...account, connected: false }],
      [listing],
      [],
      account.provider
    )
    expect(disconnected.games).toEqual([])
  })
})
