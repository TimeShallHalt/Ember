# Ember screenshots

Open [the local gallery](./index.html) after generating the captures. Filter by screen, account configuration or state. Open a frame to enlarge it, use the left and right arrows to browse, and press Escape to return to the grid.

## Generate the gallery

From the project root, after installing dependencies, run the following commands.

```sh
pnpm demo:artwork
pnpm exec playwright install chromium --only-shell
pnpm screenshots
```

The first two commands populate local caches. The capture command checks the [development artwork](../src/frontend/shell/mock/README.md), runs a private loopback Vite server and closes it after the last capture. It requires no store accounts. The gallery and JPEGs in `frames/` stay outside Git and release builds.

## Coverage

The full run captures 180 frames at 1440 × 976. Ten views each run with all, one and zero accounts connected in ready, loading, empty, error and offline states. These are simulated provider responses in Chromium. Screens can look identical when a view has no account-specific information to display.

| View | Ready frame | Other examples |
| --- | --- | --- |
| First run | [Welcome](frames/welcome-none-ready.jpg) | [Connect accounts](frames/onboarding-one-ready.jpg), [Scan](frames/scan-all-ready.jpg), [Appearance](frames/themes-all-ready.jpg) |
| Home | [Featured game](frames/home-all-ready.jpg) | [Shelves](frames/shelves-all-ready.jpg), [No accounts](frames/home-none-ready.jpg) |
| Store | [Epic Games](frames/store-all-ready.jpg) | [Offline](frames/store-all-offline.jpg) |
| Library | [Grid](frames/library-all-ready.jpg) | [List](frames/list-all-ready.jpg), [Collection](frames/collection-all-ready.jpg) |
| Game details | [Overview](frames/detail-all-ready.jpg) | [Buy](frames/unowned-all-ready.jpg), [Gallery](frames/gallery-all-ready.jpg), [Activity](frames/activity-all-ready.jpg) |
| Downloads | [Queue and details](frames/downloads-all-ready.jpg) | [Empty queue](frames/downloads-all-empty.jpg) |
| Command palette | [Search for Hades](frames/palette-all-ready.jpg) | [Store failure](frames/palette-all-error.jpg) |
| Search | [Results](frames/search-all-ready.jpg) | [Loading](frames/search-all-loading.jpg) |
| Settings | [Integrations](frames/settings-all-ready.jpg) | [Appearance](frames/appearance-all-ready.jpg), [Storage](frames/storage-all-ready.jpg) |
| Account switcher | [Accounts](frames/accounts-all-ready.jpg) | [One account](frames/accounts-one-ready.jpg) |

Thirty additional frames show wizard steps, storefront shelves, library variants, detail tabs, the lightbox, settings tabs and every primary install action. For short-lived transitions the capture script clicks the same buttons a user would and advances Playwright’s clock to the desired phase. The account, game and download data are fixtures.
