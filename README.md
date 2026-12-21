# Ember

A desktop launcher, storefront and game library for Linux x86-64 and Windows 10/11 x64. Connect Epic Games, GOG or Amazon Games, import your Steam library, or add local games. Each store controls purchases, account access and available actions.

## Run the desktop application

- On Windows, [download the latest release](https://github.com/TimeShallHalt/Ember/releases/latest) and run the file ending in `-Setup-x64.exe` to enable automatic updates. For local builds, you can also run `dist/win-unpacked/Ember.exe` directly and update it manually. Local builds are unsigned by default.
- On Linux, [download the x64 AppImage](https://github.com/TimeShallHalt/Ember/releases/latest) and save it as `Ember.AppImage` in a writable directory you own. Run `chmod +x Ember.AppImage` and then `./Ember.AppImage`. For manual updates, use the [Linux tar archive](FORK.md#linux).
- Select **Get started**. Account connection and folder scans are optional. You can revisit them in **Settings**, under **Integrations** and **Storage**.
- **Add game** opens a local file picker. Removing a local title from the library leaves its files in place. Official store uninstalls use the store manager.
- Ember detects installed Steam games without a key or sign-in. For an extra library, select its root, `steamapps` or `steamapps/common` when scanning. Steam handles launching.
- Connect Steam to sync owned games using your Steam Store session. If you connected before this update, disconnect and reconnect once. A Steam Web API key in **Settings → Integrations** remains optional for playtime and game history. If you use a key, Steam must allow access to your profile and game details.
- Browse Steam and Epic Games without connecting an account. Purchases open in a separate Electron window that shares the selected store’s Ember sign-in session. Sign in there if the session expired and check the account before paying. Refresh your library after checkout. If Epic blocks catalog access, Ember shows available promotions. Use **Open Epic Games Store** to browse the full site.
- Open the **Manifests** store to browse and search the Steam catalog and claim games through Steam manifest files. Choosing **Get for free** writes a SteamTools unlock file into the Steam installation's `config/stplug-in` folder; install and play the game from your Steam client. This store needs no account. Direct downloads stay on the Steam side.
- In a library game’s menu, choose **Edit game info** to customize its title, tags, cover, wide cover, banner and logo. Images use HTTPS URLs. Changes stay on this device. Choose **Restore defaults** to remove them.

## Identify local games

Add a game or scan a folder. Ember compares the executable name and installation folder with a local game database. Clear matches get cover art, descriptions, ratings where available, Linux compatibility and the matched edition’s DRM disclosures. Matching runs in the background for existing games too.

Open the game’s **Overview** and find **Game information**. Use **Find a match** to search for an unrecognized game, **Change match** to choose a different edition, or **Remove match** to keep a game unlinked. A missing DRM notice means **Unknown**. Your installed copy can differ from the catalog edition.

Ember includes a game database and checks for new detection rules daily. No manual JSON import is needed. To check immediately, go to **Settings → Integrations → Game database** and choose **Refresh database**.

**Look up local game info** is on by default. Switch it off during setup or under **Settings → Integrations** to pause both online lookups and database updates. Saved information stays available. For [catalog lookups](PROVIDERS.md#local-game-information), Ember sends a public game ID or a cleaned game title. File paths, executable contents and account credentials stay local.

## Update Ember

Installed Windows x64 copies and writable Linux x64 AppImages check for stable releases on GitHub. A verified update downloads in the background and installs when you quit Ember. Closing to the tray keeps Ember running.

Open **Settings → About** and choose **Check now**. Once an update is ready, close running games and finish or pause downloads to **Restart to update**. Older builds without the updater need one manual installation. See [launcher updates and recovery](UPDATES.md#runtime-behavior).

## Try the interface without an account

[Open the local screenshot gallery](screenshots/index.html) after generating it, or run the development preview. Its games, downloads and purchases are simulated. The packaged app starts with your own library.

```sh
corepack pnpm install --frozen-lockfile
pnpm demo:artwork
pnpm demo
```

Open [the local preview](http://127.0.0.1:5173/?demo=all#/). Press **F8** to switch accounts, loading, empty, error and offline states. Try the [10,000-game library](http://127.0.0.1:5173/?demo=large#/library), [first run](http://127.0.0.1:5173/?demo=none&onboarding=1#/) or [an empty download queue](http://127.0.0.1:5173/?demo=clean#/downloads).

## Navigate

| Action | Keyboard | Standard controller |
| --- | --- | --- |
| Move | Tab or arrows | D-pad or left stick |
| Activate | Enter | A |
| Close / back | Escape | B |
| Game actions | Shift+F10 | X |
| Search | Ctrl+K or Ctrl+F | Y |
| Settings | Ctrl+, | Start |
| Back / forward | Alt+Left or Alt+Right | Shoulder buttons |
| Primary game action | Space on a card, Shift+Enter in search | Select the action with A |

## Project

- [Project map for contributors and parallel work](PROJECT.md)
- [Build instructions, architecture, verification and limitations](FORK.md)
- [Launcher updates and release verification](UPDATES.md)
- [Provider capabilities and integration example](PROVIDERS.md)
- [Screenshot coverage](screenshots/README.md) and [development artwork sources](src/frontend/shell/mock/README.md)
- [Changes and attribution](NOTICE), [GPL-3.0-only](COPYING), [helper programs](public/licenses/HELPERS.txt)

Ember is an independent fork of [Heroic Games Launcher v2.22.4](https://github.com/Heroic-Games-Launcher/HeroicGamesLauncher/releases/tag/v2.22.4).

## Store extensions

[Add a store plugin](STORE_PLUGINS.md) or [read about the retired AstralGames provider](ASTRALGAMES.md).
