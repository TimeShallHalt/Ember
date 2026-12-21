# Retired AstralGames integration

AstralGames was a public catalog with no account sign-in. The former adapter fetched catalog pages and search results, converted cards into Ember game summaries and kept public listings separate from the installed library.

Ember stored installation records in `astral-games.json` in the launcher profile. It read those records on startup so installed games remained visible offline. A failed catalog request left saved installations usable. Transfers ran through a dedicated task queue with pause, resume and cancellation. Downloads used direct mirrors or a Windows WebView2 helper for interactive mirror pages. The adapter extracted archives, located an executable and recorded the install directory for launch and removal.

The adapter, queue and Windows helper have been retired. Ember no longer reads those installation records or contacts the catalog. Existing files remain on disk. Add a trusted installed executable as a local game to keep launching it in Ember.

See [Store plugins](STORE_PLUGINS.md) for the replacement catalog format. Community manifests have no access to downloads, installers or existing account credentials.
