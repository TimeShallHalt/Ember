# Ember providers

See [Store plugins](STORE_PLUGINS.md) to add a catalog and [AstralGames](ASTRALGAMES.md) for the retired integration.

Ember registers providers once in the Electron main process. The renderer receives normalized account, library, detail and download records through the typed preload bridge. No renderer code imports a store manager.

| ID       | Source                                        | Supported operations                                                                     |
| -------- | --------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `epic`   | Legendary                                     | Library, store, search, install, update, launch, uninstall and cloud saves               |
| `gog`    | GOG manager                                   | Library, store, search, install, update, launch, uninstall, cloud saves and achievements |
| `amazon` | Nile                                          | Library, search, install, update, launch and uninstall                                   |
| `steam`  | Steam OpenID, owned games and local discovery | Library, store, search and launch via the Steam client                                          |
| `manifests` | SteamTools.games manifest API and Steam | Library, store, search, free manifest provisioning and launch via the Steam client            |
| `local`  | Sideload manager                              | Search, add, launch and remove a library entry. Removal preserves the game's files.      |

The pinned release has no itch.io or Humble account manager. Their reserved IDs are available in test fixtures. No production adapter simulates these accounts.

## Data flow

1. [Shared contracts](src/common/types/ember.ts) define public records. A game key combines the provider ID and that provider's game ID. Keep credentials, session data and raw manager objects in the main process.
2. [The provider interface](src/backend/providers/types.ts) defines the required operations. The [registry](src/backend/providers/registry.ts) rejects duplicate and unknown IDs. [Built-in registration](src/backend/providers/official.ts) constructs adapters at startup.
3. [The runtime](src/backend/providers/runtime.ts) reads account state and cached libraries first. For a connected provider it then refreshes data in the background. The optional `listCachedLibrary()` avoids network access at startup. The optional `listEntries()` supplies all installation records in one pass.
4. `search('', 1)` returns featured products for a provider with the `store` capability. Searches can accept an abort signal. Steam builds product URLs from numeric app IDs. Epic and GOG use their public catalogues and derive their product links from validated store slugs. The main process opens the selected store in an isolated Electron window. The customer completes checkout on that store's site. Sync the library after purchase.
5. Managers own installation, launch and removal. [The queue bridge](src/backend/providers/officialQueue.ts) translates manager progress, handles pause, resume, cancellation and ordering, and yields `InstallEvent` records. The queue can use independent stores concurrently. It allows one active worker per manager because workers share writable store data. The external helpers have no shared bandwidth limiter.
6. The shell builds its actions from each account's capabilities. The runtime checks capabilities again and restricts game actions to known IDs. A store result never grants ownership.

## Steam manifests storefront

The `manifests` provider is a public, accountless storefront that browses the Steam catalog through the same public Steam endpoints as the `steam` provider and treats every result as free. It reads the Steam manifest service at `https://steamtools.games` to provision unlock files for SteamTools instead of downloading game content itself.

- **Free claim.** Choosing **Get for free** calls `POST /api/generate`, fetches the matching `/api/files/<appId>/lua`, and records the game as owned with a zero price. The **Install** action provisions the same file if needed, writes `<appId>.lua` into the Steam installation's `config/stplug-in` directory, and asks Steam to open the install dialog for that App ID. Launching and removal stay in the Steam client.
- **Steam root.** The provider uses [Steam library folders](src/backend/providers/steamLibrary.ts) to find the Steam installation that contains a `config` directory. If none exists, it asks for Steam to be started once before retrying.
- **Validation.** A Lua file is accepted only when every non-empty line is an `addappid(...)` or `setManifestid(...)` declaration with valid numeric IDs and a 64-character hex key, and when it contains an `addappid` for the requested App ID. The file is written atomically and never executed by Ember. The generated file is intentionally rejected if the service returns anything else.
- **Pacing and failures.** Requests originate from `steamtools.games` only, follow `Retry-After` on HTTP 429, and keep a minimum spacing of 1.5 seconds between generate calls and 300 ms between search or file calls. A 404 message from the service is shown as-is; other failures keep the cached library available.
- **Storage.** Provisioned records live in `providers/manifests/provisioned.json` in Ember's profile. Listing the library merges those records with a Steam installation scan so installed titles reflect the Steam client. The provider has no `update` or `uninstall` capability; those actions stay unavailable by design.
- **Account.** The store has no account or sign-in. Its account record is always connected and not disconnectable, and account connect or disconnect calls are rejected. It is grouped with Steam for the early public sync so its catalog does not wait for external store managers.

## Local game information

Ember can enrich an existing local entry without changing its title, game ID, launch settings, ownership, collections or play history. The main process applies a display overlay in [localMetadata.ts](src/backend/providers/localMetadata.ts). Import and launch remain available while a lookup is pending or offline.

1. The offline [identity resolver](src/backend/providers/localIdentity.ts) compares the installation folder and executable suffix with the latest verified [game database](#game-database-updates). A unique pair identifies a public Steam app ID without a remote title search. The resolver ignores ambiguous pairs and never executes index data.
2. If the database has no unique match, an optional local list can supply a game title for a recognized executable. Other games fall back to their [cleaned display title](src/backend/providers/localMatch.ts). Ember does not send installation paths or read executable contents.
3. For a title search, Ember requests the US English [Steam](https://store.steampowered.com/) and [GOG](https://www.gog.com/) catalogs. An automatic match requires a unique normalized title within the preferred store. Steam takes priority when both stores list the title. Unsupported or ambiguous matches can be corrected in **Game information**. Manual choices are limited to results the main process returned for that entry.
4. A confirmed Steam ID can retrieve [Valve compatibility ratings](https://partner.steamgames.com/doc/steamhardware/compat), [ProtonDB community reports](https://www.protondb.com/) and [IGN identifiers](https://www.wikidata.org/wiki/Property:P5385) and review scores from [Wikidata](https://www.wikidata.org/wiki/Wikidata:Licensing). For scores Ember prefers PC reviews, then unqualified reviews. It omits conflicting or missing scores. No IGN article text is copied.
5. Native Linux releases, SteamOS compatibility, Steam Deck status and ProtonDB ratings are separate signals. [Steam disclosures](https://partner.steamgames.com/doc/store/review_process) and [GOG's DRM-free policy](https://www.gog.com/en/about_gog) describe the listed edition only. Missing information stays unknown. Ember does not infer the protection of an installed binary.

Automatic catalog requests run one game at a time with at least 1.6 seconds between starts. The [cache](src/backend/providers/localCache.ts) stores validated records by hashed local ID under `providers/local` in Ember's profile. Saved matches work offline. On library refresh, entries older than 24 hours become eligible for a new request. A failure preserves the last good match. **Remove match** prevents automatic rematching until the user refreshes that game or chooses a result.

### Game database updates

Ember ships with an index derived from a [pinned Ludusavi catalog](https://github.com/mtkennerly/ludusavi-manifest/tree/c9b4bd461eabb9d153d082c86f1d845ae76f97d3) under the [MIT license](public/licenses/ludusavi.LICENSE). No account or JSON import is required.

While online, the [scheduler](src/backend/updates/gameDatabase.ts) checks for a new revision 30 seconds after startup if due, then every 24 hours. It retries a failed refresh after one hour. **Settings → Integrations → Game database** shows the entry count and last check. Choose **Refresh database** to check immediately. Turning off **Look up local game info** stops both database refreshes and online catalog lookups. [Launcher updates](UPDATES.md) run independently.

The [source client](src/backend/updates/databaseSource.ts) asks GitHub for the revision of `data/steam-game-cache.yaml` on the Ludusavi manifest’s `master` branch. This request sends no local game list or credentials. When the revision changes, Ember downloads that exact blob. A [worker](src/backend/updates/databaseWorker.ts) verifies its byte count and Git blob ID before the [parser](meta/lib/ember-index.cjs) extracts public app IDs, install folder names and relative executable names.

The [database cache](src/backend/updates/databaseCache.ts) stores the verified index and check times under `updates/` in Ember’s profile. A refresh replaces the active index only after validation. A failed refresh leaves the current lookup available. If a saved index is unreadable at startup, Ember uses the bundled copy.

### Optional Discord-format detection list

To supplement the automatic database with your own list, choose **Settings → Integrations → Game detection list → Import JSON**. Select a local UTF-8 JSON array up to 20 MiB that you are authorized to use. An example with fictional data follows.

```json
[
  {
    "name": "Star Meadow",
    "executables": [
      { "name": "bin/StarMeadow.exe", "os": "win32" },
      { "name": "StarMeadow.x86_64", "os": "linux" }
    ]
  }
]
```

The importer keeps game names, relative executable names and supported OS labels. It drops unrelated fields. **Replace JSON** and **Remove list** affect Ember's stored copy. The original file stays intact. Ember does not log in to Discord, scrape its game directory or collect activity data. See [Discord's developer policy](https://docs.discord.com/developers/policies-and-agreements/developer-policy).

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

Run `pnpm exec jest --runInBand src/backend/providers src/backend/updates` to exercise registry isolation, normalization, checkout URL validation, queue lifecycle, native validation, Steam behavior and update checks. These tests use local fixtures and mocks. Verify interactive sign-in and checkout separately with an authorized account.
