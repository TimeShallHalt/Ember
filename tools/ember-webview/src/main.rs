// ember-webview — a real WebView2 window for mirrors that gate downloads behind Turnstile.
//
// The point is not to automate the challenge. The point is to give the page a
// browser it recognises, let the person at the keyboard tick the box, and then
// take the file the browser itself downloads. Cookies, clearance tokens and the
// download session never leave the webview, so there is no ticket to replay.
//
// Usage:  ember-webview <url> <out-path> [--title <text>]
//
// stdout is one JSON object per line, flushed immediately:
//   {"type":"ready","url":"..."}
//   {"type":"state","state":"ready|challenge","url":"...","title":"..."}
//   {"type":"ticket","ticket":"..."}                  Turnstile verify response
//   {"type":"anchor_download","url":"...","name":"..."} page built the download anchor
//   {"type":"download_started","url":"..."}           WebView2 began writing our path
//   {"type":"download_done","url":"...","path":"...","ok":true}
//   {"type":"closed"}                                 window closed before a download
//   {"type":"error","message":"..."}

use std::io::Write;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;

use tao::{
    dpi::LogicalSize,
    event::{Event, WindowEvent},
    event_loop::{ControlFlow, EventLoopBuilder},
    window::WindowBuilder,
};
use wry::{NewWindowResponse, WebViewBuilder};

#[derive(Debug, Clone)]
enum UserEvent {
    DownloadStarted { url: String },
    DownloadDone { url: String, path: Option<String>, ok: bool },
    Key(String),
    Show,
    Progress { bytes: u64, total: u64 },
}

fn emit(value: serde_json::Value) {
    let mut out = std::io::stdout().lock();
    let _ = writeln!(out, "{value}");
    let _ = out.flush();
}

/// Hooks the page before its own scripts run: records the Turnstile ticket, the
/// download URL the page builds, and reports whether a widget is on screen.
/// Every message goes back over wry's `window.ipc.postMessage`.
const INIT_JS: &str = r#"
(() => {
  if (window.__emberHooked) return;
  window.__emberHooked = true;

  const send = (o) => { try { window.ipc.postMessage(JSON.stringify(o)); } catch (e) {} };
  const isVerify = (u) => typeof u === 'string' && (u.includes('turnstile/verify') || u.includes('/api/turnstile'));
  const isDownload = (u) => typeof u === 'string' && u.includes('/download');

  const realFetch = window.fetch;
  if (realFetch) {
    window.fetch = async function (...a) {
      const res = await realFetch.apply(this, a);
      try {
        const u = typeof a[0] === 'string' ? a[0] : (a[0] && a[0].url) || '';
        if (isVerify(u)) {
          res.clone().json()
            .then((j) => {
              if (j && j.ticket) {
                window.__emberVerified = true;
                send({ type: 'ticket', ticket: j.ticket });
              }
            })
            .catch(() => {});
        } else if (isDownload(u)) {
          send({ type: 'fetch_download', url: u, status: res.status });
        }
      } catch (e) {}
      return res;
    };
  }

  const xhrOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    try {
      if (isVerify(url) || isDownload(url)) {
        this.addEventListener('load', () => {
          if (isVerify(url)) {
            try {
              const j = JSON.parse(this.responseText);
              if (j && j.ticket) {
                window.__emberVerified = true;
                send({ type: 'ticket', ticket: j.ticket });
              }
            } catch (e) {}
          } else {
            send({ type: 'fetch_download', url, status: this.status });
          }
        });
      }
    } catch (e) {}
    return xhrOpen.apply(this, [method, url, ...rest]);
  };

  // triggerDownload() builds a hidden <a download> and clicks it; that click is
  // the URL the browser will actually pull the file from.
  const anchorClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    try {
      if (this.href && isDownload(this.href)) {
        send({ type: 'anchor_download', url: this.href, name: this.download || '' });
      }
    } catch (e) {}
    return anchorClick.apply(this, arguments);
  };

  const widgetUp = () => [...document.querySelectorAll('iframe')]
    .some((f) => /challenges\.cloudflare\.com|turnstile/i.test(f.src || ''));

  const challengeText = () =>
    /verify you are human|checking your browser|just a moment|verification required/i
      .test((document.body ? document.body.innerText : '').slice(0, 4000));

  // A ticket already issued for this page means the widget iframe can linger
  // without being an active check.
  const solved = () => window.__emberVerified === true;

  let asked = false;
  const ask = () => {
    if (asked || solved()) return;
    if (!widgetUp() && !challengeText()) return;
    // Turnstile clears itself often; only call for a person after a full beat.
    setTimeout(() => {
      if (asked || solved()) return;
      if (!widgetUp() && !challengeText()) return;
      asked = true;
      send({ type: 'needs_user' });
    }, 2000);
  };

  let lastState = '';
  const report = () => {
    let state = 'ready';
    if (!solved()) {
      if (widgetUp()) {
        state = 'challenge';
      } else if (challengeText()) {
        state = 'challenge';
      }
    }
    if (state !== lastState) {
      lastState = state;
      send({ type: 'state', state, url: location.href, title: document.title });
    }
  };
  setInterval(report, 900);
  setInterval(ask, 1000);
  document.addEventListener('DOMContentLoaded', report);
  report();

  // One nudge at most: put the person in front of the widget without a hunt
  // through the page. Stops the moment a widget appears.
  setTimeout(() => {
    if (widgetUp() || solved()) return;
    const button = [...document.querySelectorAll('button, a')]
      .find((el) => /^download file$/i.test((el.textContent || '').trim()));
    try { button && button.click(); } catch (e) {}
  }, 1600);
})();
"#;

/// Appended when `--capture-key` is set: hubcapmanifest.com hands the key back as
/// JSON from /api-keys/*, so read it off the wire instead of scraping the DOM.
/// With `--generate`, a live site session rotates the key without a click.
const KEY_JS: &str = r#"
(() => {
  if (window.__emberKeyHooked) return;
  window.__emberKeyHooked = true;

  const send = (o) => { try { window.ipc.postMessage(JSON.stringify(o)); } catch (e) {} };
  let sent = false;
  let rotated = false;

  const scan = (obj) => {
    if (sent || !obj || typeof obj !== 'object') return;
    for (const k of Object.keys(obj)) {
      const v = obj[k];
      if (/api_?key/i.test(k) && typeof v === 'string' && v.length >= 20) {
        sent = true; send({ type: 'key', key: v, field: k }); return;
      }
      if (typeof v === 'object') scan(v);
      if (sent) return;
    }
  };

  // The page only rotates when asked; the caller decides by passing --generate.
  const rotate = () => {
    if (!window.__emberGenerate || rotated) return;
    rotated = true;
    setTimeout(() => {
      window.__emberRealFetch('/api-keys/generate-key', {
        method: 'POST', credentials: 'include', headers: { accept: 'application/json' }
      }).then((r) => r.json()).then(scan).catch(() => {});
    }, 500);
  };

  const realFetch = window.fetch;
  window.__emberRealFetch = realFetch;
  if (realFetch) {
    window.fetch = async function (...a) {
      const res = await realFetch.apply(this, a);
      try {
        const u = typeof a[0] === 'string' ? a[0] : (a[0] && a[0].url) || '';
        if (/my-key-info/i.test(u)) {
          if (res.status === 200) {
            res.clone().json().then((j) => { send({ type: 'keyinfo', info: j }); scan(j); rotate(); }).catch(() => {});
          } else {
            send({ type: 'auth', status: res.status });
          }
        } else if (/api-keys|api_key/i.test(u)) {
          res.clone().json().then(scan).catch(() => {});
        }
      } catch (e) {}
      return res;
    };
  }

  const xhrOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    try {
      if (/api-keys|api_key|my-key-info/i.test(url)) {
        this.addEventListener('load', () => {
          try { scan(JSON.parse(this.responseText)); } catch (e) {}
        });
      }
    } catch (e) {}
    return xhrOpen.apply(this, [method, url, ...rest]);
  };

  // Do not wait for the page's own JS to probe the session: ask directly, twice,
  // so a Discord login that lands late still reports in this window.
  let probed = 0;
  const probe = () => {
    if (probed >= 2 || sent) return;
    probed += 1;
    window.__emberRealFetch('/api-keys/my-key-info', {
      credentials: 'include', headers: { accept: 'application/json' }
    }).then(async (r) => {
      if (r.status === 200) {
        const j = await r.json().catch(() => null);
        if (j) { send({ type: 'keyinfo', info: j }); scan(j); rotate(); }
      } else {
        send({ type: 'auth', status: r.status });
      }
    }).catch(() => send({ type: 'auth', status: 0 }));
  };
  setTimeout(probe, 1500);
  setTimeout(probe, 7000);
})();
"#;

fn main() {
    let mut args = std::env::args().skip(1);
    let url = match args.next() {
        Some(u) => u,
        None => {
            emit(serde_json::json!({"type":"error","message":"usage: ember-webview <url> <out-path> [--title <text>]"}));
            std::process::exit(2);
        }
    };
    let out_path = match args.next() {
        Some(p) => PathBuf::from(p),
        None => {
            emit(serde_json::json!({"type":"error","message":"missing output path"}));
            std::process::exit(2);
        }
    };
    let mut title = String::from("Ember — solve the check, the file lands itself");
    let mut user_agent = String::from(
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36",
    );
    let rest: Vec<String> = args.collect();
    if let Some(i) = rest.iter().position(|a| a == "--title") {
        if let Some(t) = rest.get(i + 1) {
            title = t.clone();
        }
    }
    // WebView2 advertises itself with an Edg/ token; verification widgets read that
    // as an embedded browser. The runtime is stock Chromium, so say so.
    if let Some(i) = rest.iter().position(|a| a == "--ua") {
        if let Some(u) = rest.get(i + 1) {
            user_agent = u.clone();
        }
    }
    let capture_key = rest.iter().any(|a| a == "--capture-key");
    let generate = rest.iter().any(|a| a == "--generate");
    // Scheduled runs rotate with no window in the way; a person can still open one.
    let hidden = rest.iter().any(|a| a == "--hidden");
    let total: u64 = rest
        .iter()
        .position(|a| a == "--total")
        .and_then(|i| rest.get(i + 1))
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);

    if let Some(dir) = out_path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }

    let event_loop = EventLoopBuilder::<UserEvent>::with_user_event().build();
    let proxy = event_loop.create_proxy();

    let window = match WindowBuilder::new()
        .with_title(title)
        .with_inner_size(LogicalSize::new(1180.0, 880.0))
        .with_min_inner_size(LogicalSize::new(720.0, 560.0))
        .with_visible(!hidden)
        .build(&event_loop)
    {
        Ok(w) => w,
        Err(e) => {
            emit(serde_json::json!({"type":"error","message":format!("window: {e}")}));
            std::process::exit(1);
        }
    };

    let started_proxy = proxy.clone();
    let done_proxy = proxy.clone();
    let key_proxy = proxy.clone();
    let show_proxy = proxy.clone();
    let dest = out_path.clone();
    let init_script = if capture_key {
        format!("window.__emberGenerate = {generate};\n{INIT_JS}\n{KEY_JS}")
    } else {
        INIT_JS.to_string()
    };

    // Shared with the poller so a headless Ember download still has a live
    // progress bar: ViewProgress polls the file size instead of using IPC.
    let downloading = Arc::new(AtomicBool::new(false));
    let finished = Arc::new(AtomicBool::new(false));
    let size_total = Arc::new(AtomicU64::new(total));
    let poll_dest = out_path.clone();
    let poll_downloading = downloading.clone();
    let poll_finished = finished.clone();
    let poll_total = size_total.clone();
    {
        let poll_proxy = proxy.clone();
        std::thread::spawn(move || {
            let mut last = 0u64;
            while !poll_finished.load(Ordering::Relaxed) {
                std::thread::sleep(Duration::from_millis(250));
                if !poll_downloading.load(Ordering::Relaxed) {
                    continue;
                }
                if let Ok(meta) = std::fs::metadata(&poll_dest) {
                    let size = meta.len();
                    if size != last {
                        last = size;
                        let _ = poll_proxy.send_event(UserEvent::Progress {
                            bytes: size,
                            total: poll_total.load(Ordering::Relaxed),
                        });
                    }
                }
            }
        });
    }

    let started_flag = downloading.clone();
    let builder = WebViewBuilder::new()
        .with_url(url.clone())
        .with_user_agent(user_agent)
        .with_visible(!hidden)
        .with_initialization_script(init_script)
        // The page opens two ad tabs before the widget. Deny them; the flow
        // continues without a window the person has to close.
        .with_new_window_req_handler(|_, _| NewWindowResponse::Deny)
        .with_ipc_handler(move |request: wry::http::Request<String>| {
            let body = request.body();
            match serde_json::from_str::<serde_json::Value>(body) {
                Ok(value) => {
                    if value.get("type").and_then(|t| t.as_str()) == Some("needs_user") {
                        // Ember runs this hidden; the first real interaction need
                        // brings the window up. A manual run is already visible.
                        if hidden {
                            let _ = show_proxy.send_event(UserEvent::Show);
                        }
                    }
                    if capture_key && value.get("type").and_then(|t| t.as_str()) == Some("key") {
                        if let Some(k) = value.get("key").and_then(|k| k.as_str()) {
                            let _ = key_proxy.send_event(UserEvent::Key(k.to_string()));
                            return;
                        }
                    }
                    emit(value);
                }
                Err(_) => emit(serde_json::json!({"type":"page","raw":body})),
            }
        })
        .with_download_started_handler(move |dl_url, path| {
            // Returning true sets the destination and suppresses the save dialog.
            *path = dest.clone();
            started_flag.store(true, Ordering::Relaxed);
            let _ = started_proxy.send_event(UserEvent::DownloadStarted { url: dl_url });
            true
        })
        .with_download_completed_handler(move |dl_url, path, ok| {
            let _ = done_proxy.send_event(UserEvent::DownloadDone {
                url: dl_url,
                path: path.map(|p| p.display().to_string()),
                ok,
            });
        });

    let webview = match builder.build(&window) {
        Ok(w) => w,
        Err(e) => {
            emit(serde_json::json!({"type":"error","message":format!("webview: {e}")}));
            std::process::exit(1);
        }
    };

    emit(serde_json::json!({"type":"ready","url":url}));

    event_loop.run(move |event, _, control_flow| {
        // The webview must outlive the loop; dropping it tears the window down.
        let _webview = &webview;
        *control_flow = ControlFlow::Wait;
        match event {
            Event::WindowEvent { event: WindowEvent::CloseRequested, .. } => {
                finished.store(true, Ordering::Relaxed);
                emit(serde_json::json!({"type":"closed"}));
                *control_flow = ControlFlow::Exit;
            }
            Event::UserEvent(UserEvent::DownloadStarted { url }) => {
                emit(serde_json::json!({"type":"download_started","url":url}));
            }
            Event::UserEvent(UserEvent::Progress { bytes, total }) => {
                emit(serde_json::json!({"type":"progress","bytes":bytes,"total":total}));
            }
            Event::UserEvent(UserEvent::Show) => {
                window.set_visible(true);
                window.set_focus();
                emit(serde_json::json!({"type":"shown"}));
            }
            Event::UserEvent(UserEvent::Key(key)) => {
                finished.store(true, Ordering::Relaxed);
                emit(serde_json::json!({"type":"key","key":key}));
                *control_flow = ControlFlow::Exit;
            }
            Event::UserEvent(UserEvent::DownloadDone { url, path, ok }) => {
                finished.store(true, Ordering::Relaxed);
                emit(serde_json::json!({
                    "type":"download_done",
                    "url":url,
                    "path":path,
                    "ok":ok
                }));
                // WebView2 signals Completed after it closes the file handle, but a
                // short beat keeps antivirus scanners from holding the handle when
                // the caller immediately opens the archive.
                std::thread::sleep(std::time::Duration::from_millis(400));
                *control_flow = ControlFlow::Exit;
            }
            _ => {}
        }
    });
}
