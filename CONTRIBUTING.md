# Contributing to Ember

Search [Ember issues](https://github.com/TimeShallHalt/Ember/issues) for related reports or proposals. For bugs, include reproduction steps and the expected and observed behavior. Follow the [support guide](Support.md) for private reports.

## Development

1. Follow the [build and test instructions](FORK.md). Use the [local preview](README.md#try-the-interface-without-an-account) to explore the interface without signing in.
2. Keep each change focused. For a new game source, use the [provider interface](PROVIDERS.md).
3. Run `pnpm run codecheck`, `pnpm run lint` and the tests relevant to your change. For interface changes, include `pnpm run test:ui`.
4. Open a [pull request](https://github.com/TimeShallHalt/Ember/pulls) using the repository template. Describe what changed, what you tested and any limits. Remove account details, local paths and credentials from examples and screenshots.

Read the [Code of Conduct](CODE_OF_CONDUCT.md). Ember is an independent fork of Heroic Games Launcher, licensed under [GPL-3.0-only](COPYING). See [NOTICE](NOTICE) for attribution.
