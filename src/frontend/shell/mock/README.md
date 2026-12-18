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

## Local game information

Open [Stardew Valley](http://127.0.0.1:5173/?demo=all#/store/local/413150) for the native Linux example or [Return of the Obra Dinn](http://127.0.0.1:5173/?demo=all#/store/local/653530) for the ProtonDB example. **Change match** searches the preview catalogue. Search “Stardew Valley” to compare Steam and GOG editions, or “Black Myth” for a third-party DRM disclosure. **Remove match** clears the extra information without changing the local title, install state or play history.

The [local information fixtures](./localInfo.ts) simulate store disclosures and compatibility reports. They never inspect an executable, contact a public database or determine what protection exists in a local file. Changing the lookup preference under **Settings** in **Integrations** affects newly added games. Existing matches remain visible.

## Update preview

In [About](http://127.0.0.1:5173/?demo=clean#/settings/about), select **Check now** to watch simulated progress. The sidebar offers **Restart to update** once the download is ready. Try a [ready update](http://127.0.0.1:5173/?demo=clean&update=ready#/) with an idle queue, a [blocked restart](http://127.0.0.1:5173/?demo=all&update=ready#/downloads) during a transfer, or a [failed check](http://127.0.0.1:5173/?demo=clean&update=error#/settings/about) to test retry.

In [Integrations](http://127.0.0.1:5173/?demo=clean#/settings/integrations?focus=gameDatabase), select **Refresh database** to preview an updated game index. These [simulations](./updates.ts) only change the page's in-memory state. Reloading resets the sample updates. The preview never downloads an installer or restarts a program.

## Sources and scope

- [catalog.ts](./catalog.ts) contains the curated selection and original short descriptions. Each numeric ID corresponds to a Steam store page, such as [Hades II](https://store.steampowered.com/app/1145350/). The simulated provider assignment is independent of the identifier.
- [details.json](./details.json) includes a snapshot of public store metadata, including developers, publishers, PC release dates, selected languages and achievement titles. The source for each entry is the store’s [app details endpoint](https://store.steampowered.com/api/appdetails?appids=1145350&l=english&cc=us) with its numeric ID.
- [artwork.json](./artwork.json) records screenshot filenames, selected achievement images and overrides for updated promotional art. [fetchArtwork.js](./fetchArtwork.js) resolves them on Steam’s public CDN under `store_item_assets/steam/apps/<id>/` and `community_assets/images/apps/<id>/`. The [Steamworks library artwork guide](https://partner.steamgames.com/doc/store/assets/libraryassets) describes the hero, cover and logo formats.
- [avatars.ts](./avatars.ts) supplies original SVG landscapes. The sample system requirements and review data in [index.ts](./index.ts) exercise the UI and do not represent live product specifications.

Game names, logos, promotional images and screenshots belong to their respective owners. The local artwork cache in `public/demo/` is ignored by Git. Keep it and generated galleries out of distributions. Desktop builds exclude the development provider and its assets.
