"""Exercise the packaged build in a disposable Linux home and X display.

Run python3 meta/smoke-linux.py after pnpm dist:linux. Requires Python 3
with tarfile data filters, Xvfb, xauth, dbus-run-session, Electron desktop
libraries and the project's installed dependencies.

Use --measure [count] for fresh-profile timing instead of Playwright. This
optional mode needs python3-xlib. It measures a real X11 click on the default
1200 x 690 welcome window. Nothing attaches a debugger or clears OS caches.
"""

import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]
VERSION = json.loads((ROOT / "package.json").read_text())["version"]
PREFIX = f"Ember-{VERSION}-linux-x64"
DISPLAY = [
    "dbus-run-session", "--", "xvfb-run", "-a", "-s",
    "-screen 0 1600x1000x24 -nolisten tcp",
]


def isolated_env(profile: Path, executable: Path):
    # Never inherit desktop credentials, caches or a user's active display.
    env = {
        "PATH": "/usr/local/bin:/usr/bin:/bin",
        "LANG": "C.UTF-8",
        "CI": "e2e",
        "EMBER_EXECUTABLE": str(executable),
    }
    for name in (
        "HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME",
        "XDG_STATE_HOME", "XDG_RUNTIME_DIR", "TMPDIR",
    ):
        folder = profile / name
        folder.mkdir(mode=0o700)
        env[name] = str(folder)
    return env


def idle_memory(process, app: Path):
    """Account for shared pages proportionally across all Ember processes."""
    totals = {"Pss": 0, "Rss": 0, "Private_Clean": 0, "Private_Dirty": 0}
    count = 0
    for record in Path("/proc").glob("[0-9]*"):
        try:
            if os.getsid(int(record.name)) != process.pid:
                # Also include a detached helper from this specific extraction.
                try:
                    if (record / "exe").resolve(strict=True).parent != app:
                        continue
                except OSError:
                    continue
            lines = (record / "smaps_rollup").read_text().splitlines()
        except (FileNotFoundError, ProcessLookupError):
            continue
        count += 1
        for line in lines:
            key, _, value = line.partition(":")
            if key in totals:
                totals[key] += int(value.split()[0])
    if count < 2 or not totals["Pss"] or process.poll() is not None:
        raise RuntimeError("No live Electron process tree with Linux smaps data.")
    mb = 1024 / 1_000_000
    return {
        "processes": count,
        "pss_MB": round(totals["Pss"] * mb, 1),
        "summed_rss_MB": round(totals["Rss"] * mb, 1),
        "private_MB": round((totals["Private_Clean"] + totals["Private_Dirty"]) * mb, 1),
    }


def measure():
    """Called only inside an isolated Xvfb server, never on the user's display."""
    from Xlib import X, display, error
    from Xlib.ext import xtest

    screen = display.Display()
    root = screen.screen().root
    executable = Path(os.environ["EMBER_EXECUTABLE"])

    def window_origin():
        for child in root.query_tree().children:
            try:
                geometry = child.get_geometry()
                if (geometry.width, geometry.height) == (1200, 690):
                    if child.get_attributes().map_state == X.IsViewable:
                        return geometry.x, geometry.y
            except error.XError:
                continue
        return None

    def orange(x, y):
        data = root.get_image(left + x, top + y, 1, 1, X.ZPixmap, 0xFFFFFFFF).data
        blue, green, red = data[:3]
        return red > 215 and 60 < green < 160 and blue < 112

    def click(x, y):
        xtest.fake_input(screen, X.MotionNotify, x=left + x, y=top + y)
        xtest.fake_input(screen, X.ButtonPress, 1)
        xtest.fake_input(screen, X.ButtonRelease, 1)
        screen.sync()

    def wait_for(name, test):
        deadline = time.perf_counter() + 15
        while process.poll() is None and time.perf_counter() < deadline:
            result = test()
            if result:
                return result
            time.sleep(0.01)
        raise RuntimeError(f"Missing {name} on the expected 1200 x 690 window.")

    started = time.perf_counter()
    process = subprocess.Popen([executable], cwd=os.environ["HOME"], start_new_session=True)
    try:
        left, top = wait_for("main window", window_origin)
        # Sample the top of Get started and the active progress dot. The first
        # response requires an actual screen change after the native click.
        wait_for("Get started", lambda: all(orange(x, 415) for x in (530, 600, 670))
                 and orange(578, 670))
        visible = time.perf_counter()
        click(600, 427)
        wait_for("account step", lambda: orange(600, 670) and not orange(578, 670))
        responded = time.perf_counter()
        for dot in (611, 627):
            click(1145, 28)  # Skip
            wait_for("next step", lambda x=dot: orange(x, 670))
        click(1145, 28)
        wait_for("Home", lambda: not orange(627, 670) and orange(1, 121))
        time.sleep(8)
        print(json.dumps({
            "visible_ms": round((visible - started) * 1000),
            "click_response_from_start_ms": round((responded - started) * 1000),
            **idle_memory(process, executable.parent),
        }), flush=True)
    finally:
        if process.poll() is None:
            process.terminate()
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()
        screen.close()


def smoke(work: Path, trials: int):
    with tarfile.open(ROOT / "dist" / (PREFIX + ".tar.gz"), "r:gz") as archive:
        archive.extractall(work, filter="data")
    app = work / PREFIX
    executable = app / "ember"
    helpers = app / "resources/app.asar.unpacked/build/bin/x64/linux"
    tools = ["comet", "gogdl", "legendary", "nile"]
    for binary in [
        executable,
        app / "chrome_crashpad_handler",
        app / "chrome-sandbox",
        helpers / "vulkan-helper",
        *(helpers / name for name in tools),
    ]:
        if not binary.is_file() or not os.access(binary, os.X_OK):
            raise RuntimeError(f"Missing executable: {binary}")

    if trials:
        print("Fresh CI=e2e profiles, 10 ms polling, empty Home after 8 s idle.", flush=True)
        for _ in range(trials):
            with tempfile.TemporaryDirectory(dir=work) as profile:
                subprocess.run(
                    [
                        *DISPLAY, sys.executable, "-I", "-B", "-c",
                        "import runpy, sys; runpy.run_path(sys.argv[1])['measure']()",
                        str(Path(__file__).resolve()),
                    ],
                    cwd=ROOT, env=isolated_env(Path(profile), executable), check=True,
                )
        return

    env = isolated_env(work, executable)
    if shutil.which("desktop-file-validate", path=env["PATH"]):
        subprocess.run(
            ["desktop-file-validate", app / "games.ember.launcher.desktop"],
            env=env, check=True,
        )
    for name in tools:
        subprocess.run([helpers / name, "--version"], cwd=work, env=env, check=True, timeout=30)

    # Use the packaged Node runtime to drive Playwright on hosts without Node.
    env["ELECTRON_RUN_AS_NODE"] = "1"
    subprocess.run(
        [
            *DISPLAY, executable, "node_modules/@playwright/test/cli.js", "test",
            "--config=playwright.ember.config.ts", "--reporter=line",
            "--workers=1", "--output=playwright-report/ember-linux",
        ],
        cwd=ROOT, env=env, check=True,
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--measure", nargs="?", const=5, default=0, type=int,
                        choices=range(1, 21), metavar="RUNS")
    options = parser.parse_args()
    if sys.platform != "linux" or os.geteuid() == 0:
        raise SystemExit("Run the Linux smoke test as an unprivileged Linux user.")
    with tempfile.TemporaryDirectory(prefix="ember-smoke-") as temporary:
        try:
            smoke(Path(temporary), options.measure)
        except subprocess.CalledProcessError as failure:
            raise SystemExit(f"{failure.cmd[0]} failed with exit code {failure.returncode}") from None
