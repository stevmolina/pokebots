---
name: ios-preview-capture
description: Open and capture the Pokebots redesign preview on an iOS simulator. Use for Rooms, Brain, and Computers variant screenshots.
---

# Capture the iOS preview

1. Verify that the target worktree has the variants route. Start Expo Metro from
   its `apps/mobile` directory. Check that the selected port serves the expected
   worktree before you open the development build.
2. List devices and open the selected simulator in the Device panel. Use the
   returned `agent-device` command for all simulator UI actions. Open
   `run.openbot.mobile`, select the target Metro server in the Expo launcher,
   and wait for the app to finish bundling.
3. Check the screen with the Device tool. If iOS shows “Open in Pokebots?”,
   accept it with `agent-device alert accept`. If the alert is visible but that
   command cannot find it, take a scoped snapshot and press the **Open** button
   by its reference. If no alert is visible, check for the Expo launcher or a
   bundle error. Use the visible state to decide what to do next.
4. Run from the repository root with a new output directory:

   ```sh
   python3 scripts/mobile-preview-capture.py /path/to/bound/agent-device .openbot-build/variants
   ```

5. Confirm that all 42 images are present. Review the light and dark images for
   correct screens and themes before you report completion. If a step fails,
   report the command, its error, and the visible simulator state.

The runner opens each screen directly and waits for its label. It stops at the
first tool error or missing image. The output directory contains any completed
captures.
