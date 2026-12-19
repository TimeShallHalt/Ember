# ember-webview

A small wry/WebView2 helper used by the AstralGames provider for mirrors that
gate downloads behind Cloudflare Turnstile. It opens a real browser window,
lets the person solve the check there, and saves the file the browser itself
downloads. The page is never automated and cookies or tickets never leave the
WebView2 profile.

`meta/ember-helpers.cjs` copies or builds this binary into
`public/bin/x64/win32/ember-webview.exe` during `prestart`, `prebuild` and
`download-helper-binaries`. Set `EMBER_WEBVIEW_EXE` to use a prebuilt binary, or
run `cargo build --release` in this folder when Rust is installed.

Usage and stdout JSON events are documented at the top of `src/main.rs`.
