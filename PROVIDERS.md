# Ember providers

Ember registers providers once in the Electron main process. The renderer receives normalized account, library, detail and download records through the typed preload bridge. No renderer code imports a store manager.

| ID       | Source                                        | Supported operations                                                                     |
| -------- | --------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `epic`   | Legendary                                     | Library, store, search, install, update, launch, uninstall and cloud saves               |
| `gog`    | GOG manager                                   | Library, store, search, install, update, launch, uninstall, cloud saves and achievements |
| `amazon` | Nile                                          | Library, search, install, update, launch and uninstall                                   |
| `steam`  | Steam OpenID, owned games and local discovery | Library, search and launch via the Steam client                                          |
| `local`  | Sideload manager                              | Search, add, launch and remove a library entry. Removal preserves the game's files.      |

The pinned release has no itch.io or Humble account manager. Their reserved IDs are available in test fixtures. No production adapter simulates these accounts.

## Data flow

1. [Shared contracts](src/common/types/ember.ts) define public records. A game key combines the provider ID and that provider's game ID. Keep credentials, session data and raw manager objects in the main process.
2. [The provider interface](src/backend/providers/types.ts) defines the required operations. The [registry](src/backend/providers/registry.ts) rejects duplicate and unknown IDs. [Built-in registration](src/backend/providers/official.ts) constructs adapters at startup.
3. [The runtime](src/backend/providers/runtime.ts) reads account state and cached libraries first. For a connected provider it then refreshes data in the background. The optional `listCachedLibrary()` avoids network access at startup. The optional `listEntries()` supplies all installation records in one pass.
4. `search('', 1)` returns featured products for a provider with the `store` capability. Searches can accept an abort signal. Epic and GOG use their public catalogues and derive their product links from validated store slugs. The main process opens the selected store in an isolated Electron window. The customer completes checkout on that store's site. Sync the library after purchase.
5. Managers own installation, launch and removal. [The queue bridge](src/backend/providers/officialQueue.ts) translates manager progress, handles pause, resume, cancellation and ordering, and yields `InstallEvent` records. The queue can use independent stores concurrently. It allows one active worker per manager because workers share writable store data. The external helpers have no shared bandwidth limiter.
6. The shell builds its actions from each account's capabilities. The runtime checks capabilities again and restricts game actions to known IDs. A store result never grants ownership.

## Worked example

To add a supported library source, first give it an ID in the shared `ProviderId` union. The following example uses the reserved `itchio` ID to show where a future official account client would fit. It is documentation only. The pinned release supplies no such client.

A read-only provider can expose the library and search without advertising purchase, installation, updates, removal or launch. It must return the same provider ID on every record. Keep the implementation in `src/backend/providers/`.

```ts
import type {
  Account,
  GameSummary,
  GameDetail,
  LibraryEntry
} from 'common/types/ember'
import type { Provider } from './types'

interface LibraryClient {
  signIn(): Promise<Account>
  account(): Promise<Account>
  signOut(): Promise<void>
  refresh(): Promise<void>
  cachedGames(): Promise<GameSummary[]>
  details(id: string): Promise<GameDetail>
  entry(id: string): Promise<LibraryEntry | undefined>
}

function unavailable(): never {
  throw new Error('This action is unavailable for this library.')
}

export function createLibraryProvider(client: LibraryClient): Provider {
  return {
    id: 'itchio',
    displayName: 'itch.io',
    capabilities: new Set(['library', 'search']),
    authenticate: () => client.signIn(),
    refreshAccount: () => client.account(),
    disconnect: () => client.signOut(),
    sync: () => client.refresh(),
    listLibrary: () => client.cachedGames(),
    getLibraryEntry: (id) => client.entry(id),
    getDetail: (id) => client.details(id),
    async search(query, page = 1, signal) {
      const games = await client.cachedGames()
      signal?.throwIfAborted()
      const start = Math.max(0, page - 1) * 50
      return games
        .filter((game) =>
          game.title.toLowerCase().includes(query.toLowerCase())
        )
        .slice(start, start + 50)
    },
    install: unavailable,
    update: unavailable,
    uninstall: unavailable,
    launch: unavailable
  }
}
```

With the official client in place, import this factory into `official.ts` and call `registerProvider(createLibraryProvider(client))` inside `registerBuiltins()`. Registration happens before the first snapshot. Settings lists the new account, the library can filter its games and search includes its results. The account has no store route or game actions for unsupported capabilities. No renderer changes are needed.

## Testing

Run `pnpm exec jest --runInBand src/backend/providers` to exercise registry isolation, normalization, checkout URL validation, queue lifecycle, native validation and Steam behavior. These tests use local fixtures and mocks. Verify interactive sign-in and checkout separately with an authorized account.
