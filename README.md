# Ember

A desktop launcher, storefront and game library for Linux x86-64 and Windows 10/11 x64. Connect Epic Games, GOG or Amazon Games, import your Steam library, or add local games. Each store controls purchases, account access and available actions.

## Run the desktop application

- On Windows, open `dist/Ember-2.22.4-Setup-x64.exe` to install, or run `dist/win-unpacked/Ember.exe` directly. The local build is unsigned.
- On Linux, extract `dist/Ember-2.22.4-linux-x64.tar.gz` into a user-owned directory. Run `./ember` inside the extracted directory. The included desktop entry expects the executable on your PATH. See [Linux notes](FORK.md#linux).
- Select **Get started**. Account connection and folder scans are optional. You can revisit them in **Settings**, under **Integrations** and **Storage**.
- **Add game** opens a local file picker. Removing a local title from the library leaves its files in place. Official store uninstalls use the store manager.
- Steam uses OpenID for identity. To import remote ownership, add your own Web API key in **Settings**, under **Integrations**. Your profile and game details must be public. Installed Steam games open through the Steam client.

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
- [Provider capabilities and integration example](PROVIDERS.md)
- [Screenshot coverage](screenshots/README.md) and [development artwork sources](src/frontend/shell/mock/README.md)
- [Changes and attribution](NOTICE), [GPL-3.0-only](COPYING), [helper programs](public/licenses/HELPERS.txt)

Ember is an independent fork of [Heroic Games Launcher v2.22.4](https://github.com/Heroic-Games-Launcher/HeroicGamesLauncher/releases/tag/v2.22.4).
