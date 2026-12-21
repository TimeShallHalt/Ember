# Ember fork notes

[TimeShallHalt/Ember](https://github.com/TimeShallHalt/Ember) is an independent desktop launcher based on [Heroic Games Launcher v2.22.4](https://github.com/Heroic-Games-Launcher/HeroicGamesLauncher/releases/tag/v2.22.4). The upstream remote is [Heroic-Games-Launcher/HeroicGamesLauncher](https://github.com/Heroic-Games-Launcher/HeroicGamesLauncher.git), pinned at [59fd6cc39418415dec5c99339d63fd4d62f1d584](https://github.com/Heroic-Games-Launcher/HeroicGamesLauncher/commit/59fd6cc39418415dec5c99339d63fd4d62f1d584).

The project retains [COPYING](COPYING) verbatim under GPL-3.0-only. See [NOTICE](NOTICE) for credits and changes dated 2026-12-18. The [helper inventory](public/licenses/HELPERS.txt) lists source tags and licenses for the external programs. Their licenses and the two font licenses travel with each build. The desktop product uses Ember branding. Attribution, historical code, translation resources, internal manager identifiers and upstream URLs still identify their original projects.

## Build

Use Node.js 22.12 or newer and pnpm 12.5.1 as pinned in `package.json`. The build machine ran Node.js 24.18.0. If Corepack has no pnpm shim, prefix each pnpm command with `corepack`.

```sh
corepack pnpm install --frozen-lockfile
pnpm start
```

The first run needs network access. The start and build hooks check ten binary downloads against [pinned SHA-256 hashes](meta/ember-helpers.json). A mismatched download fails the build. The helper cache lives under `public/bin/x64`. The Linux graphics probe comes from the pinned source tree.

[The index builder](meta/ember-game-index.cjs) checks the source and generated hashes of a [pinned Ludusavi catalog](https://github.com/mtkennerly/ludusavi-manifest/tree/c9b4bd461eabb9d153d082c86f1d845ae76f97d3). It writes `public/game-index.json` and bundles a local parser in `public/ember-index-worker.js`. The desktop build includes both files and the [MIT license](public/licenses/ludusavi.LICENSE). Only public app IDs, folder names and executable names enter the index. Build it separately with `node meta/ember-game-index.cjs` and test it with `node --test meta/ember-game-index.test.cjs`. The bundled index remains available offline when a [game database update](PROVIDERS.md#game-database-updates) fails.

```sh
pnpm run build
pnpm run dist:appimage
pnpm run dist:linux
pnpm run dist:win
```

Choose the target you need. Build the AppImage on Linux and the NSIS installer on Windows. Run the package commands sequentially in each checkout. Each prepares a clean `build/` directory, compiles the desktop application and stages the resources. The standalone build command is optional before packaging. The scripts leave publishing to the maintainer. In the table, `X.Y.Z` is the version in [package.json](package.json).

| Target | Output under `dist/` |
| --- | --- |
| Linux x86-64 AppImage | `Ember-X.Y.Z-linux-x64.AppImage`, `latest-linux.yml` |
| Linux x86-64 manual archive | `Ember-X.Y.Z-linux-x64.tar.gz` |
| Windows 10/11 x64 NSIS | `Ember-X.Y.Z-Setup-x64.exe`, its `.blockmap` and `latest.yml` |
| Windows unpacked | `win-unpacked/Ember.exe` with its adjacent files |

The Windows installer is per-machine and unsigned by default. The unpacked application can run directly from its directory. Only installed Windows x64 builds and writable Linux x64 AppImages can update the launcher through GitHub. Store managers handle game updates separately. See [UPDATES.md](UPDATES.md) for package verification, release steps and recovery.

## Linux

Run as a normal user on a desktop that supports Electron and its sandbox. To enable automatic updates, place the AppImage in a writable directory you own. Rename your local copy to `Ember.AppImage` so updates replace it in place and shortcuts keep working. Keep the versioned filename on GitHub.

```sh
chmod +x Ember.AppImage
./Ember.AppImage
```

For manual updates, extract the tar archive into a user-owned directory. From the project root, run the following for your build.

```sh
version=$(node -p "require('./package.json').version")
tar -xzf "dist/Ember-$version-linux-x64.tar.gz"
cd "Ember-$version-linux-x64"
./ember
```

The packager checks the ELF architecture and restores executable permissions in the archive. For desktop integration, put `ember` on PATH or edit the supplied desktop entry to use its absolute path. Install the desktop entry and matching PNG with the desktop environment's normal tools.

Use a compatible Wine or Proton installation for Windows games. On Linux, Ember downloads the default Wine and Proton tooling on first start unless `--no-setup-compatibility` is passed. GOG selects a native Linux build when one is available. Epic and Amazon use Windows builds. Gamescope handles the resolution and fullscreen overrides. On X11, switching back to a game requires `/usr/bin/wmctrl` and a matching game process. If window activation fails, Ember minimizes.

## Architecture

- The active renderer starts at [main.tsx](src/frontend/shell/main.tsx). [Tokens](src/frontend/tokens), [components](src/frontend/components/ember) and [views](src/frontend/views/ember) implement the themes, game pages, virtualized library, downloads, search, accounts and onboarding. The previous renderer remains in source for reference.
- [Shared contracts](src/common/types/ember.ts) connect the sandboxed [preload](src/preload/index.ts) to the [provider registry](src/backend/providers/registry.ts). The main process validates privileged requests. External stores open in separate sandboxed windows without this bridge.
- [PROVIDERS.md](PROVIDERS.md) documents the supported operations and how to register a provider. The complete `src/backend/storeManagers` tree matches the pin. Integration changes outside the new directories include the main window, download queue, logging, isolated profiles, shortcuts, packaging and tests.
- The application ID is `games.ember.launcher`. The protocol is `ember://`. Ember uses its own Electron user-data directory and leaves earlier profiles in place. Settings under **Advanced** can open the active directory. Startup skips diagnostic probes and optional compatibility downloads.
- The build removes upstream CI, funding and issue templates. The test harness remains. Development artwork, fixtures, F8 controls and capture outputs stay outside the release renderer.

## Check the build

```sh
pnpm run codecheck
pnpm run lint
pnpm run lint:ember
pnpm run test:ci
node --test meta/ember-game-index.test.cjs meta/verify-update-release.test.cjs
pnpm exec playwright install chromium --only-shell
pnpm run demo:artwork
pnpm run test:ui
pnpm run build-storybook
pnpm run test:stories
pnpm run screenshots
pnpm run test:e2e
```

Run `pnpm run demo` for the local browser preview or `pnpm run storybook` for interactive component examples. See the [preview data](src/frontend/shell/mock/README.md) and [screenshot matrix](screenshots/README.md). With a Git checkout, `git diff --exit-code v2.22.4 -- COPYING src/backend/storeManagers` verifies the upstream boundary.

To exercise the packaged Windows application from PowerShell, use a disposable profile through the desktop test.

```powershell
$env:EMBER_EXECUTABLE = (Resolve-Path 'dist/win-unpacked/Ember.exe').Path
pnpm exec playwright test --config=playwright.ember.config.ts
Remove-Item Env:EMBER_EXECUTABLE
```

On Linux, `python3 meta/smoke-linux.py` extracts the tar archive, checks the helpers and runs the same test as an unprivileged user. It needs the project's dependencies, Python with tar extraction filters, Electron desktop libraries, Xvfb, xauth and dbus-run-session. The optional `--measure 3` mode also uses python3-xlib. The unpacked Windows and tar smoke tests do not exercise installation of launcher updates.

## Initial fork verification and limits

The Windows unpacked app and the Linux archive on Debian 13 under WSL2 passed isolated startup, onboarding, local import, offline browsing and removal. The tests used inert files and confirmed their contents survived removal. Store sign-in, payment, game installation and native game launch were not exercised with live accounts. The keyboard install, play, exit and uninstall walkthrough uses simulated providers.

- Strict TypeScript passed. Jest passed 264 tests with 11 skipped. All 58 browser tests passed, including 25 automated accessibility scenarios. These checks do not establish full WCAG conformance.
- The Storybook check rendered 184 stories and 28 documentation pages. Primary-button text met a minimum 5.35:1 contrast ratio in 45 combinations. The gallery contains 180 captures.
- ESLint reported zero errors and 952 warnings across the repository. The new shell, views, components, provider modules, shared Ember types and test tools also passed a separate zero-warning check.
- With 10,000 fixture games, headless Chromium at 1440 × 960 measured 60 fps in grid and list views during an eight-second scroll. The test counts animation frames. Native compositor performance and every route's latency remain unverified.
- Three fresh-profile Linux runs responded to a native click after 888, 930 and 814 ms. A separate run took 3,787 ms. The 2.5-second target is inconsistent. The runs used Xvfb with OS file caches retained, before the final compact-card adjustment. After eight seconds on empty Home, process-tree proportional memory was 378–380 MB, private memory about 221 MB and summed RSS about 756 MB including shared pages. Chromium's disk cache budget is 500 MiB.

## Store and settings limits

- Connected Epic and GOG stores supply featured listings and search. The initial feed samples up to 24 results per store. Prices depend on region and availability. **Buy** opens the store product page. Refresh the library after checkout. Store challenges and flows that require pop-ups can prevent completion.
- The pinned release has no native itch.io or Humble account managers. These accounts appear only in development fixtures. Amazon supplies a library. Details, cloud support, DLC and achievement coverage depend on each provider. A cloud badge indicates availability, not active synchronization.
- Steam discovery reads local installations without signing in. OpenID establishes identity. Remote ownership requires a personal Web API key and public game details. Key storage uses the system keyring when available and otherwise lasts one session. Public details are cached for 24 hours. Steam manages launches via `steam://rungameid/`, so Ember gets no direct process handle or session duration for those games.
- One transfer can run per store manager. Independent stores can run concurrently. The bundled helpers expose no common bandwidth cap. Speed limits and scheduled caps work in the development preview only.
- A folder scan searches two levels beneath each selected root, with limits of 5,000 entries and 100 candidates per root. Use **Add game** for missed executables. Removing a local entry preserves the files. Settings exports exclude credentials. Imports preserve startup and folder selections.
- Launcher menus are English. Language preferences affect supported desktop dialogs, tray labels and store details. Debug adds verbose logging. Other log levels share the standard backend mode. Start on boot requires a packaged application.
