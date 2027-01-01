import { createEntityShareUrl, createPokebotsEntityUrl } from "@pokebots/contracts/entity-links";
import { describe, expect, it, vi } from "vitest";
import { outsideDestination, sideThreadDestination } from "../../workspace/model/outside-target";
import { openEntityLinkTarget, resetEntityLinkNavigator, setEntityLinkNavigator } from "./entity-link-navigator";
import { forgetIncomingLink, pendingSignInLinkId, readIncomingLink, redirectIncomingLink } from "./incoming-links";

function requestId(route: string | null): string | undefined {
  if (!route) return undefined;
  return new URL(route, "https://app.pokebots.xyz").searchParams.get("request") ?? undefined;
}

const BARE_LAUNCH_URLS = ["openbot:", "openbot://", "openbot:///", "pokebots:", "pokebots://", "pokebots:///"];

describe("mobile incoming entity links", () => {
  it("opens the home route for a bare app launch and ignores that URL on resume", () => {
    for (const path of BARE_LAUNCH_URLS) {
      expect(redirectIncomingLink(path, true)).toBe("/");
      expect(redirectIncomingLink(path, false)).toBeNull();
    }
  });

  it("keeps pokebots entity routes, invalid URLs, and ordinary paths", () => {
    const entityRoute = redirectIncomingLink("pokebots://open?host=srv-1", true);
    const entityId = requestId(entityRoute);
    expect(entityRoute?.startsWith("/incoming-link?request=")).toBe(true);
    expect(readIncomingLink(entityId)).toEqual({
      kind: "entity",
      url: createPokebotsEntityUrl({ serverId: "srv-1", agentId: null, sessionId: null, channelId: null }),
      target: { serverId: "srv-1", agentId: null, sessionId: null, channelId: null },
    });
    forgetIncomingLink(entityId);

    const resumedEntity = redirectIncomingLink("pokebots://open?host=srv-1", false);
    expect(resumedEntity?.startsWith("/incoming-link?request=")).toBe(true);
    forgetIncomingLink(requestId(resumedEntity));

    for (const path of ["pokebots://not-a-route", "pokebots:////", "https://app.pokebots.xyz/missing"]) {
      const route = redirectIncomingLink(path, true);
      const id = requestId(route);
      expect(route?.startsWith("/incoming-link?request=")).toBe(true);
      expect(readIncomingLink(id).kind).toBe("invalid");
      forgetIncomingLink(id);
      const resumed = redirectIncomingLink(path, false);
      expect(resumed?.startsWith("/incoming-link?request=")).toBe(true);
      forgetIncomingLink(requestId(resumed));
    }

    expect(redirectIncomingLink("/settings", true)).toBe("/settings");
    expect(redirectIncomingLink("/", false)).toBe("/");
    expect(redirectIncomingLink("exp://127.0.0.1:8081/--/", true)).toBe("exp://127.0.0.1:8081/--/");
    expect(redirectIncomingLink("exps://127.0.0.1:8081/--/", false)).toBe("exps://127.0.0.1:8081/--/");
  });

  it("routes openbot://open and https://app.pokebots.xyz/app entity links to incoming-link", () => {
    const target = { serverId: "srv-1", agentId: "bot-7", sessionId: "task-3", channelId: null };
    const nativeRoute = redirectIncomingLink(createPokebotsEntityUrl(target), true);
    const nativeId = requestId(nativeRoute);
    expect(nativeId).toBeDefined();
    expect(readIncomingLink(nativeId)).toEqual({
      kind: "entity",
      url: createPokebotsEntityUrl(target),
      target,
    });
    expect(pendingSignInLinkId()).toBe(nativeId);
    forgetIncomingLink(nativeId);

    const webRoute = redirectIncomingLink(createEntityShareUrl(target), false);
    const webId = requestId(webRoute);
    expect(readIncomingLink(webId)).toEqual({
      kind: "entity",
      url: createPokebotsEntityUrl(target),
      target,
    });
    forgetIncomingLink(webId);

    const relativeRoute = redirectIncomingLink("/app?host=srv-1&channel=chan-2", true);
    const relativeId = requestId(relativeRoute);
    expect(readIncomingLink(relativeId)).toEqual({
      kind: "entity",
      url: createPokebotsEntityUrl({ serverId: "srv-1", agentId: null, sessionId: null, channelId: "chan-2" }),
      target: { serverId: "srv-1", agentId: null, sessionId: null, channelId: "chan-2" },
    });
    forgetIncomingLink(relativeId);
  });

  it("queues entity navigation until the workspace navigator mounts", () => {
    resetEntityLinkNavigator();
    const target = { serverId: "srv-1", agentId: "bot-7", sessionId: "task-3", channelId: null };
    openEntityLinkTarget(target);

    const open = vi.fn();
    const unsubscribe = setEntityLinkNavigator(open);
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith(target);

    const second = { serverId: "srv-2", agentId: null, sessionId: null, channelId: null };
    openEntityLinkTarget(second);
    expect(open).toHaveBeenCalledTimes(2);
    expect(open).toHaveBeenLastCalledWith(second);
    unsubscribe();
  });

  it("resolves side threads by taskId as well as threadId in outside-target", async () => {
    const known = await outsideDestination(
      { serverId: "srv-1", agentId: "bot-7", threadId: "task-3" },
      {
        channels: async () => [],
        knownThreads: () => [{ id: "task-3", threadId: "thread-abc" }],
      },
    );
    expect(known).toEqual({ type: "thread", serverId: "srv-1", agentId: "bot-7", taskId: "task-3" });

    const loaded = await sideThreadDestination(
      { serverId: "srv-1", agentId: "bot-7", threadId: "task-3" },
      { loadThreads: async () => [{ id: "task-3", threadId: "thread-abc" }] },
      500,
    );
    expect(loaded).toEqual({ type: "thread", serverId: "srv-1", agentId: "bot-7", taskId: "task-3" });
  });
});
