import type { Account, GameSummary } from 'common/types/ember'
import {
  canBrowseStore,
  emptyPreferences,
  emptySnapshot,
  indexLibrary,
  isLibraryGame,
  resolveInstallState
} from 'frontend/shell/engine'
import { catalogMatches, storeSections } from '../storefront'

const account: Account = {
  provider: 'plugin-arcade',
  connected: true,
  disconnectable: false,
  capabilities: ['library', 'install', 'launch', 'search', 'store']
}
const listing: GameSummary = {
  provider: 'plugin-arcade',
  id: 'orbit',
  title: 'Second Orbit',
  tags: [],
  owned: false,
  installed: false
}
const installed: GameSummary = {
  ...listing,
  id: 'garden',
  owned: true,
  title: 'Hidden Garden',
  installed: true,
  lastPlayed: 10
}
const purchase: GameSummary = { ...listing, owned: true, provider: 'gog' }

describe('public store catalog', () => {
  it('keeps store offers without inventing a library entry or an owned game count', () => {
    const games = [listing, installed, purchase]
    const accounts: Account[] = [account, { ...account, provider: 'gog' }]
    const state = indexLibrary(
      { ...emptySnapshot, accounts, games },
      emptyPreferences
    )
    expect(state.installState(listing)).toBe('not-owned')
    expect(state.entry(listing)).toBeUndefined()
    expect(state.installState(installed)).toBe('installed')
    expect(state.entry(installed)?.installed).toBe(true)
    expect(state.entry(purchase)?.installed).toBe(false)
    expect(games.filter(isLibraryGame)).toEqual([installed, purchase])
    const home = storeSections(accounts, games, state.entries)
    expect(home.owned.get('plugin-arcade')).toBe(1)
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
      catalogMatches(
        'plugin-arcade',
        [listing, installed, purchase],
        'garden',
        [{ ...extra, provider: 'gog' }, stale, purchase, extra, extra]
      )
    ).toEqual([installed, extra])
    expect(catalogMatches('plugin-arcade', [listing], ' ', [extra])).toEqual([
      listing
    ])
    expect(
      catalogMatches('plugin-arcade', [listing], 'missing', [purchase])
    ).toEqual([])
  })

  it('browses the Steam store publicly without treating the account as connected', () => {
    const steam: Account = {
      provider: 'steam',
      connected: false,
      capabilities: ['library', 'launch', 'search', 'store']
    }
    const offer: GameSummary = {
      provider: 'steam',
      id: '1145350',
      title: 'Hades II',
      tags: [],
      owned: false,
      installed: false,
      featured: true
    }
    const sections = storeSections([steam], [offer], [], 'steam')
    expect(sections.connected).toEqual([steam])
    expect(sections.games).toEqual([offer])
    expect(sections.slides).toEqual([offer])
    expect(canBrowseStore(steam)).toBe(true)
    expect(resolveInstallState(offer, steam, undefined, undefined, false)).toBe(
      'not-owned'
    )
    // Accounts without a public storefront stay hidden until connected.
    expect(
      canBrowseStore({ ...account, provider: 'gog', connected: false })
    ).toBe(false)
  })

  it('browses the manifest storefront without an account and offers free manifests', () => {
    const manifests: Account = {
      provider: 'manifests',
      connected: true,
      disconnectable: false,
      capabilities: ['library', 'store', 'search', 'install', 'launch']
    }
    const offer: GameSummary = {
      provider: 'manifests',
      id: '400',
      title: 'Portal',
      tags: [],
      owned: false,
      installed: false,
      price: {
        currency: 'USD',
        finalCents: 0,
        originalCents: 0,
        discountPercent: 0,
        available: true
      }
    }
    const sections = storeSections([manifests], [offer], [], 'manifests')
    expect(canBrowseStore(manifests)).toBe(true)
    expect(sections.connected).toEqual([manifests])
    expect(sections.games).toEqual([offer])
    expect(
      resolveInstallState(offer, manifests, undefined, undefined, false)
    ).toBe('not-owned')
    const owned: GameSummary = { ...offer, owned: true }
    expect(
      resolveInstallState(owned, manifests, undefined, undefined, false)
    ).toBe('owned')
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
