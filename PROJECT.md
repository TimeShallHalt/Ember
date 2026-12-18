# Ember project map

Start with [README.md](README.md) for the desktop app, [FORK.md](FORK.md) for the upstream pin and verification notes, [PROVIDERS.md](PROVIDERS.md) for store operations and [UPDATES.md](UPDATES.md) for releases. Check [published releases](https://github.com/TimeShallHalt/Ember/releases) for shipped versions and [open pull requests](https://github.com/TimeShallHalt/Ember/pulls) for work under review.

## Where to change things

| Area | Start here |
| --- | --- |
| Desktop startup and windows | [main.ts](src/backend/main.ts), [main_window.ts](src/backend/main_window.ts) |
| Typed renderer API | [types](src/common/types/ember.ts), [preload](src/preload/index.ts), [IPC](src/backend/providers/ipc.ts) |
| Library and accounts | [runtime](src/backend/providers/runtime.ts), [registry](src/backend/providers/registry.ts), [manager adapters](src/backend/providers/official.ts) |
| Local identification and game details | [data flow](PROVIDERS.md#local-game-information), [executable matching](src/backend/providers/localIdentity.ts), [metadata service](src/backend/providers/localMetadata.ts), [detail panel](src/frontend/views/ember/Store/LocalInfo.tsx) |
| Game database updates | [data flow](PROVIDERS.md#game-database-updates), [scheduler](src/backend/updates/gameDatabase.ts), [source](src/backend/updates/databaseSource.ts), [worker](src/backend/updates/databaseWorker.ts), [cache](src/backend/updates/databaseCache.ts), [shared parser](meta/lib/ember-index.cjs), [detection](src/backend/providers/localDetection.ts) |
| Launcher updates | [scheduler](src/backend/updates/appUpdates.ts), [installation checks](src/backend/updates/installer.ts), [settings controls](src/frontend/views/ember/Settings/Updates.tsx) |
| Downloads, discovery and permissions | [queue](src/backend/providers/officialQueue.ts), [local files](src/backend/providers/nativeLibrary.ts), [validation](src/backend/providers/nativeValidation.ts) |
| Settings and launch options | [preferences](src/backend/providers/native.ts), [game settings](src/backend/providers/nativeGame.ts) |
| Navigation and state | [shell](src/frontend/shell), [renderer state](src/frontend/shell/engineContext.tsx), [view contracts](src/frontend/shell/useEmber.tsx) |
| Screens, controls and styling | [views](src/frontend/views/ember), [components](src/frontend/components/ember), [design tokens](src/frontend/tokens) |
| Preview and tests | [fixtures](src/frontend/shell/mock/README.md), [browser tests](e2e/ember-ui), [desktop test](e2e/ember-live.spec.ts), [screenshots](screenshots/README.md) |
| Packaging | [scripts](package.json), [Electron builder](electron-builder.yml), [helper checksums](meta/ember-helpers.json), [release verifier](meta/verify-update-release.cjs) |

The Electron main process owns local files, credentials, provider requests and launch decisions. Keep the original store managers and [COPYING](COPYING) aligned with the upstream tag. Preserve game identity across views and actions by pairing provider and game ID.

## Parallel development

Use one Git worktree per feature with its own branch based on `main`. Review open branches for overlap before changing shared types, the runtime or the preload. Each worktree has separate dependencies and build outputs. Choose a separate preview port with `pnpm run demo --port 5180`. Set `EMBER_TEST_PORT` to another free port for browser tests. Run `pnpm run codecheck`, `pnpm run lint:ember`, `pnpm run test:ci` and the relevant platform checks in [FORK.md](FORK.md). Open a draft pull request against this fork's `main` for review. Keep private notes, credentials, downloaded art and packaged binaries outside commits.
