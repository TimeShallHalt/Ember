# Store plugins

Create a folder named `store-plugins` under Ember's Electron user data directory. Save the example below there as `bookshop.json` and restart Ember. Open **Your stores** and choose **Bookshop**. Remove the JSON file and restart to uninstall. Only install manifests from sources you trust. Check the origin before installation. The store receives feed and image requests from your device.

```json
{
  "version": 1,
  "id": "bookshop",
  "name": "Bookshop",
  "origin": "https://example.com",
  "games": [
    {
      "id": "adventure",
      "title": "Adventure",
      "url": "https://example.com/games/adventure",
      "description": "An interactive story."
    }
  ]
}
```

Use a stable lowercase ID starting with a letter and containing letters, digits and hyphens. Ember prefixes it with `plugin-` to avoid collisions with built-ins. Product IDs accept letters, digits, underscores and hyphens. Each product requires a unique ID, title and HTTPS checkout URL. Optional fields are `description`, `coverUrl` and `heroUrl`. All URLs must share the manifest's HTTPS origin. Unknown fields invalidate the manifest.

For a live store, provide `"feed": "https://example.com/catalog.json"`. The response must be a JSON array matching `games`. Use a server-side adapter if the store API has another format. Ember fetches the catalog on online refresh, without credentials or redirects, and searches it locally. A failed refresh preserves the last valid in-memory products. Inline games can seed a feed. Limits are 1,000 products, 2 MiB per file or feed, a ten-second timeout and 32 JSON files in filename order. The first valid registration wins for duplicate IDs.

Community plugins can list games, search, show details and open product pages in the default browser. They cannot execute scripts, access Ember's store sessions, grant ownership, install or launch software.

## Shipping an official store

For a first-party catalog, call `registerProvider(createStorePlugin(manifest))` in [registerBuiltins](src/backend/providers/official.ts) before loading community manifests. The same [adapter](src/backend/providers/storePlugins.ts) and validation apply. For authenticated libraries or installation, implement the trusted [Provider interface](src/backend/providers/types.ts) in the main process and register the factory result there. Use a unique provider ID, declare supported capabilities and keep tokens out of snapshots. Test catalog, sign-in, offline and checkout behavior before shipping.
