# Ember launcher updates

If your copy of Ember lacks an updater, [download the latest release](https://github.com/TimeShallHalt/Ember/releases/latest) and run the Windows x64 installer or replace your Linux AppImage once. Ember can then install future stable releases automatically.

## Runtime behavior

Automatic updates support installed Windows x64 NSIS builds and Linux x64 AppImages in writable directories. Keep the `.AppImage` extension and executable permission. Development, CI, unpacked, portable and Linux tar builds use manual updates.

Ember checks [public releases](https://github.com/TimeShallHalt/Ember/releases) 15 seconds after startup, every six hours thereafter and 30 minutes after a failed check. A newer stable build downloads in the background. Under **Settings → About**, use **Check now** to check manually or **Restart to update** once games and downloads are idle.

The updater sends GitHub a random staging identifier for release rollout checks. It does not require a GitHub account or token. These release checks run independently of the local game database setting.

A clean quit silently installs a ready update and leaves Ember closed. Closing to the tray keeps it running. Windows may prompt for elevation. Linux stages the new AppImage in the same directory and replaces the original only after verification. Keep the previous installer or a separate AppImage copy for recovery. There is no automatic rollback.

## Build one release

1. Choose a higher stable `X.Y.Z` in [package.json](package.json). Build both targets from the same clean, tested commit. Record `git rev-parse HEAD`.
2. On each host, follow [the build prerequisites](FORK.md#build) and run the checks below.

```sh
corepack pnpm install --frozen-lockfile
pnpm run codecheck
pnpm run lint:ember
pnpm run test:ci
node --test meta/verify-update-release.test.cjs
```

3. Run `pnpm run dist:win` on Windows and `pnpm run dist:appimage` on Linux. For the optional manual tar archive, run `pnpm run dist:linux` separately. Each build reuses `build/` and disables publishing.
4. Inspect each package’s `resources/app-update.yml` for provider `github`, owner `TimeShallHalt`, repository `Ember` and cache directory `ember-updater`. Smoke-test the installed application on each platform.

## Verify and publish manually

Collect only the following files from `dist/` in a fresh `release/` directory. Replace `X.Y.Z` with the package version.

| Target                   | Files                                                                           |
| ------------------------ | ------------------------------------------------------------------------------- |
| Windows                  | `Ember-X.Y.Z-Setup-x64.exe`, `Ember-X.Y.Z-Setup-x64.exe.blockmap`, `latest.yml` |
| Linux                    | `Ember-X.Y.Z-linux-x64.AppImage`, `latest-linux.yml`                            |
| Optional manual download | `Ember-X.Y.Z-linux-x64.tar.gz`                                                  |

Run `pnpm run verify:release --dir=release` from the project root. The [offline verifier](meta/verify-update-release.cjs) checks both manifests against the package version, exact filenames, sizes and SHA-512 hashes. Add `--win` or `--linux` for a single platform.

Generate `SHA256SUMS.txt` for every staged file on Linux. Run this once in the fresh staging directory.

```sh
cd release
sha256sum -- * > SHA256SUMS.txt
sha256sum --check SHA256SUMS.txt
```

1. Confirm the publishing account and the public repository **TimeShallHalt/Ember**. Create a [draft release](https://github.com/TimeShallHalt/Ember/releases/new) with tag `vX.Y.Z` targeting the tested commit. Verify any existing tag resolves to that exact commit.
2. Attach the staged files and checksums. Verify each uploaded filename, size and [GitHub asset digest](https://docs.github.com/en/rest/releases/assets) against the local bytes. Record any signing limitations in the release notes.
3. Publish the verified draft as the latest stable release. Check the [public latest release](https://api.github.com/repos/TimeShallHalt/Ember/releases/latest) without credentials. Confirm the tag and download both manifests and installers into a fresh directory. Rerun the verifier against that directory.

These builds are unsigned unless a signing identity is configured. Checksums detect changed bytes. They cannot authenticate the publisher if the release itself is compromised. Keep publishing credentials out of builds.
