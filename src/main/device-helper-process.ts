// The Electron parts of the Device pane: the serve-sim helper runs as a utility process, because
// the app ships the `runAsNode: false` fuse, and a frame for a remote member is scaled with
// `nativeImage`. Both stay out of `device-service.ts` and `device-view-gateway.ts`, so a test can run
// those without Electron.

import { nativeImage, utilityProcess } from "electron";
import type { DeviceHelperProcess } from "./device-service";

const OUTPUT_TAIL_CHARS = 1_900;

export function spawnDeviceHelper(script: string, args: string[], env: Record<string, string>): DeviceHelperProcess {
  const child = utilityProcess.fork(script, args, {
    serviceName: "Pokebots device view",
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  const keep = (chunk: Buffer) => {
    output = (output + chunk.toString()).slice(-OUTPUT_TAIL_CHARS);
  };
  // Always read: a full pipe would stop the helper at its next write.
  child.stdout?.on("data", keep);
  child.stderr?.on("data", keep);
  return {
    kill: () => {
      child.kill();
    },
    onExit: (listener) => {
      child.once("exit", (code) => listener(code));
    },
    recentOutput: () => output.trim(),
  };
}

/** A JPEG no wider than `maxWidth`. A frame that is already small enough is sent as it is. */
export function scaleDeviceFrame(jpeg: Uint8Array, maxWidth: number): Uint8Array {
  const image = nativeImage.createFromBuffer(Buffer.from(jpeg.buffer, jpeg.byteOffset, jpeg.byteLength));
  const { width } = image.getSize();
  if (width === 0 || width <= maxWidth) return jpeg;
  return new Uint8Array(image.resize({ width: maxWidth, quality: "good" }).toJPEG(72));
}
