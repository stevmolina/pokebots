"""Capture the preview matrix through a bound agent-device command."""

import argparse
import subprocess
from pathlib import Path
from time import monotonic

parser = argparse.ArgumentParser()
parser.add_argument("device_command")
parser.add_argument("output", type=Path)
args = parser.parse_args()


def device(*command: str) -> str:
    result = subprocess.run(
        [args.device_command, *command], capture_output=True, text=True, timeout=120
    )
    if result.returncode:
        parser.exit(
            1, f"agent-device {' '.join(command)} failed:\n{result.stdout}{result.stderr}"
        )
    return result.stdout


# Confirm the device session can read the app before changing its appearance.
# The Expo developer menu opens on the first launch and covers every screenshot: close it.
for line in device("snapshot", "-i").splitlines():
    if line.endswith('[button] "Close"') and "Fast refresh" in device("snapshot", "-i"):
        device("press", line.split()[0], "--settle")
        break
args.output.mkdir(parents=True, exist_ok=False)

screens = ("rooms", "room", "brain", "result", "computers", "new")
cases = [("today", screen) for screen in ("rooms", "brain", "computers")]
cases.extend((style, screen) for style in ("a", "b", "c") for screen in screens)
for theme in ("light", "dark"):
    device("settings", "appearance", theme)
    for style, screen in cases:
        device("open", "run.openbot.mobile", f"openbot://design-preview/variants?style={style}&screen={screen}")
        # iOS can ask "Open in Pokebots?" for the link. Accept it; no prompt is fine too.
        subprocess.run([args.device_command, "alert", "accept"], capture_output=True, timeout=60)
        expected = {
            "rooms": "Rooms", "room": "Launch week", "brain": "Brain",
            "result": "Claim", "computers": "Computers", "new": "New computer",
        }[screen]
        if style == "today" and screen == "computers":
            expected = "Cloud computers"
        deadline = monotonic() + 20
        while f'"{expected}"' not in device("snapshot", "-i"):
            if monotonic() > deadline:
                parser.exit(1, f"Preview did not show {expected}: {style}/{screen} ({theme}).\n")
        if style == "today":
            device("scroll", "top", "--settle")
        shot = args.output / f"{style}-{screen}-{theme}.png"
        device("screenshot", str(shot))
        with shot.open("rb") as file:
            if file.read(8) != b"\x89PNG\r\n\x1a\n":
                raise RuntimeError(f"Invalid screenshot: {shot}")
        print(shot, flush=True)
