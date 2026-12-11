// @vitest-environment node

import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { isNetworkRemote, sessionWorkFolder } from "./session-runner-work";

describe("isNetworkRemote", () => {
  it("accepts HTTPS, SSH and scp-like addresses", () => {
    for (const url of [
      "https://github.com/acme/repo.git",
      "ssh://git@github.com/acme/repo.git",
      "git@github.com:acme/repo.git",
    ]) {
      expect(isNetworkRemote(url)).toBe(true);
    }
  });

  it("refuses local paths, other transports, options and unsafe text", () => {
    const refused = [
      "file:///etc/passwd",
      "/srv/repo",
      "repo",
      "../x",
      "ext::sh -c id",
      "-option",
      "--upload-pack=id",
      "http://github.com/acme/repo.git",
      "https://github.com/acme/my repo.git",
      "https://github.com/acme/repo\n",
      "https://github.com/\0",
      `https://github.com/${"a".repeat(2_048)}`,
      "https://",
      "ssh://-oProxyCommand=id/a",
      "-oProxyCommand=id@host:a",
      "git@-host:a",
      "https://github.com/acme/repo.git?token=x",
      "https://github.com/acme/repo.git#x",
      "https://user@github.com/acme/repo.git",
      "https://user:password@github.com/acme/repo.git",
      "ssh://git:password@github.com/acme/repo.git",
      "",
      null,
      42,
    ];
    for (const url of refused) expect(isNetworkRemote(url)).toBe(false);
  });
});

describe("sessionWorkFolder", () => {
  const root = join("/tmp", "work-root");
  const inside = (folder: string) => {
    const path = relative(root, folder);
    return path !== "" && !path.startsWith("..") && !path.split(sep).includes("..");
  };

  it("builds <root>/<server>/<agent>/<thread> with a short hash on each part", () => {
    expect(relative(root, sessionWorkFolder(root, "s1", "a1", "t1")).split(sep)).toEqual([
      expect.stringMatching(/^s1-[0-9a-f]{8}$/u),
      expect.stringMatching(/^a1-[0-9a-f]{8}$/u),
      expect.stringMatching(/^t1-[0-9a-f]{8}$/u),
    ]);
  });

  it("gives two ids that look alike two folders", () => {
    expect(sessionWorkFolder(root, "a.b", "x", "y")).not.toBe(sessionWorkFolder(root, "a_b", "x", "y"));
  });

  it("keeps hostile ids inside the root", () => {
    for (const id of ["../..", "..", "../../etc", "a/b", "/abs", "chat:abc", "a\\b", ""]) {
      const folder = sessionWorkFolder(root, id, id, id);
      expect(inside(folder)).toBe(true);
      expect(relative(root, folder).split(sep)).toHaveLength(3);
    }
  });

  it("limits each part to 69 characters", () => {
    const part = relative(root, sessionWorkFolder(root, "s".repeat(200), "a", "t")).split(sep)[0];
    expect(part).toHaveLength(69);
  });
});
