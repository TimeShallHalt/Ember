# Ember preview data

The browser preview uses fictional accounts, connections, ownership, activity, prices and download states. It does not read desktop accounts or launch games. Use F8 to change the demo profile and view state. The large-library profile reuses this artwork for 10,000 owned entries.

## Prepare the preview

Run these commands from the repository root after installing dependencies.

```sh
pnpm demo:artwork
node src/frontend/shell/mock/fetchArtwork.js --verify
pnpm demo
```

The first command fetches public promotional JPEGs and PNGs for the 34 sample games. It uses four concurrent requests, skips cached images and tries a second official CDN edge if necessary. The second command checks the local files without making network requests. The renderer reads the cached images at relative paths, so the same catalog works offline. [Screenshots](../../../../screenshots/README.md) use this cache too.

## Sources and scope

- [catalog.ts](./catalog.ts) contains the curated selection and original short descriptions. Each numeric ID corresponds to a Steam store page, such as [Hades II](https://store.steampowered.com/app/1145350/). The simulated provider assignment is independent of the identifier.
- [details.json](./details.json) includes a snapshot of public store metadata, including developers, publishers, PC release dates, selected languages and achievement titles. The source for each entry is the store’s [app details endpoint](https://store.steampowered.com/api/appdetails?appids=1145350&l=english&cc=us) with its numeric ID.
- [artwork.json](./artwork.json) records screenshot filenames, selected achievement images and overrides for updated promotional art. [fetchArtwork.js](./fetchArtwork.js) resolves them on Steam’s public CDN under `store_item_assets/steam/apps/<id>/` and `community_assets/images/apps/<id>/`. The [Steamworks library artwork guide](https://partner.steamgames.com/doc/store/assets/libraryassets) describes the hero, cover and logo formats.
- [avatars.ts](./avatars.ts) supplies original SVG landscapes. The sample system requirements and review data in [index.ts](./index.ts) exercise the UI and do not represent live product specifications.

Game names, logos, promotional images and screenshots belong to their respective owners. The local artwork cache in `public/demo/` is ignored by Git. Keep it and generated galleries out of distributions. Desktop builds exclude the development provider and its assets.
