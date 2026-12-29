// What the user does that a restart of the app would break, such as a voice recording. Only the
// automatic restart of "Update all" asks.

let holds = 0;

/** Holds the restart until the answer is called. */
export function holdRestart(): () => void {
  holds += 1;
  let held = true;
  return () => {
    if (held) holds -= 1;
    held = false;
  };
}

export const restartHeld = () => holds > 0;
