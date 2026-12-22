import type { ChannelBridgeRequest, ChannelBridgeResult, ChannelBridgeView } from "@pokebots/contracts/channel-bridge";
import { leadingAddress } from "@pokebots/contracts/chat-tag-references";
import type {
  AgentEvent,
  Channel,
  ChannelCommand,
  ChannelMemory,
  ChannelMessage,
  ChannelPage,
  ChannelRoutine,
  ChannelRoutineRun,
  ChannelSummary,
  ChannelTask,
  CreateChannelMemoryInput,
  CreateChannelRoutineInput,
  DeleteChannelMemoryInput,
  DeleteChannelRoutineInput,
  ListChannelRoutineRunsInput,
  RoutineSchedule,
  RoutineTrigger,
  SetChannelImageInput,
  TestChannelRoutineInput,
  UpdateChannelMemoryInput,
  UpdateChannelRoutineInput,
} from "@pokebots/contracts/ipc";
import {
  CONTEXT_RESET_ITEM_TYPE,
  channelRoutingConversationEventItemType,
  isContextResetMarker,
  withBrowserMember,
} from "@pokebots/contracts/ipc";
import { markdownPreviewText } from "@pokebots/contracts/markdown-preview-text";
import { sourceText } from "@pokebots/i18n/source";
import { avatarImageDataUrl } from "@pokebots/ui/avatar-image";
import { createMockSharedRooms, type MockSharedRoomsScenario } from "./mock-shared-rooms";

/** A save keeps the picture, as the host does: the draft carries the icon only when it changes. */
function storedPicture(channel: Channel | undefined): Pick<Channel, "icon" | "imageUrl"> {
  return {
    ...(channel?.icon === undefined ? {} : { icon: channel.icon }),
    ...(channel?.imageUrl === undefined ? {} : { imageUrl: channel.imageUrl }),
  };
}

/** A draft without `browser` keeps the stored setting, as the service does. */
function storedBrowser(channel: Channel | undefined): Pick<Channel, "browser"> {
  return channel?.browser === undefined ? {} : { browser: channel.browser };
}

/** A save keeps the room link, as the service does: only the bridge operations change it. */
function storedLink(channel: Channel | undefined): Pick<Channel, "bridge"> {
  return channel?.bridge === undefined ? {} : { bridge: channel.bridge };
}

/** A channel that exists when the preview starts, with its history. */
export interface MockChannelSeed {
  channel: Channel;
  messages: ChannelMessage[];
}

export function createMockChannels(
  emit: (event: AgentEvent) => void,
  agentName: (agentId: string) => string,
  seeds: readonly MockChannelSeed[] = [],
  /** The agent in the preview's shared room chat. Absent: no room chat and no invitation at start. */
  sharedRoomAgentId?: string,
  sharedRoomsScenario?: MockSharedRoomsScenario,
) {
  const channels = new Map<string, Channel>(seeds.map((seed) => [seed.channel.id, structuredClone(seed.channel)]));
  const messages = new Map<string, ChannelMessage[]>(
    seeds.map((seed) => [seed.channel.id, structuredClone(seed.messages)]),
  );
  const tasks = new Map<string, ChannelTask[]>();
  const receipts = new Map<string, Channel>();
  const memories = new Map<string, ChannelMemory[]>();
  const routines = new Map<string, ChannelRoutine[]>();
  const routineRuns = new Map<string, ChannelRoutineRun[]>();
  const changed = (channelId: string, revision: number) => emit({ type: "channels-changed", channelId, revision });
  const requireChannel = (id: string) => {
    const channel = channels.get(id);
    if (!channel) throw new Error("Channel not found.");
    return channel;
  };
  const sharedRooms = createMockSharedRooms(
    { channels, messages, emit, agentName },
    sharedRoomAgentId,
    sharedRoomsScenario,
  );
  /** The preview has no model, so a bot that a thread names works for a moment and answers there. */
  const answerInThread = (channelId: string, taskId: string, agentId: string, threadRootId: string) => {
    const step = (update: (task: ChannelTask) => void) => {
      const channel = requireChannel(channelId);
      const task = tasks.get(channelId)?.find((item) => item.id === taskId);
      if (!task) return;
      update(task);
      task.revision += 1;
      const next = { ...channel, revision: channel.revision + 1 };
      channels.set(channelId, next);
      changed(channelId, next.revision);
    };
    setTimeout(() => step((task) => Object.assign(task, { state: "running" })), 250);
    setTimeout(
      () =>
        step((task) => {
          task.state = "completed";
          const id = `channel-result-${crypto.randomUUID()}`;
          const list = messages.get(channelId) ?? [];
          const name = agentName(agentId);
          list.push({
            id,
            channelId,
            sequence: list.length + 1,
            author: { kind: "agent", id: agentId, name, shared: { name, owner: "Ana", kind: "agent", you: true } },
            taskId,
            superseded: false,
            threadRootId,
            message: {
              id,
              author: "assistant",
              text: "Done. The hero now has one button: **Start free**.",
              createdAt: new Date().toISOString(),
              status: "completed",
              replyToMessageId: null,
            },
          });
          messages.set(channelId, list);
        }),
      3_000,
    );
  };
  /** The preview's Rooms: one room to pick, and a link that names no other server yet. */
  const bridgeExecute = async (request: ChannelBridgeRequest): Promise<ChannelBridgeResult> => {
    if (request.kind === "rooms") return { connected: true, rooms: [{ id: "r_preview", name: "Launch room" }] };
    if (request.kind === "join") {
      const channelId = `channel-joined-${channels.size + 1}`;
      const now = new Date().toISOString();
      channels.set(channelId, {
        id: channelId,
        name: "launch",
        title: "Launch room",
        instructions: "",
        members: request.agentIds.map((agentId) => ({ agentId })),
        leadAgentId: request.agentIds[0] ?? null,
        archived: false,
        revision: 1,
        createdAt: now,
        bridge: { roomId: "r_preview", roomName: "Launch room", servers: [], paused: false },
      });
      changed(channelId, 1);
      return { connected: true, channelId };
    }
    const channel = requireChannel(request.channelId);
    if (request.kind === "invite") return { connected: true, invite: "https://rooms.mcpbox.dev/join/preview" };
    const bridge: ChannelBridgeView | null =
      request.kind === "unlink"
        ? null
        : {
            roomId: request.kind === "link" ? request.roomId : "r_new",
            roomName: request.kind === "create" ? request.roomName : "Launch room",
            servers: [],
            paused: false,
          };
    const { bridge: _previous, ...rest } = channel;
    const next: Channel = { ...rest, ...(bridge ? { bridge } : {}), revision: channel.revision + 1 };
    channels.set(channel.id, next);
    changed(channel.id, next.revision);
    return { connected: true, bridge };
  };
  return {
    bridgeExecute,
    sharedRoomsExecute: sharedRooms.execute,
    listChannels: async (): Promise<ChannelSummary[]> =>
      [...channels.values()].map((channel) => {
        const latest = (messages.get(channel.id) ?? []).at(-1);
        return {
          ...structuredClone(channel),
          unreadCount: sharedRooms.unread(channel.id),
          activeTasks: (tasks.get(channel.id) ?? []).filter((task) => task.state === "running").length,
          lastMessage: latest
            ? {
                authorName: latest.author.name,
                text: markdownPreviewText(latest.message.text),
                at: latest.message.createdAt,
              }
            : null,
        };
      }),
    readChannel: async ({ channelId }: { channelId: string }): Promise<ChannelPage> => ({
      channel: structuredClone(requireChannel(channelId)),
      messages: structuredClone(messages.get(channelId) ?? []),
      tasks: structuredClone(tasks.get(channelId) ?? []),
      olderCursor: null,
      throughSequence: messages.get(channelId)?.length ?? 0,
    }),
    channelCommand: async (input: ChannelCommand): Promise<Channel> => {
      const receipt = receipts.get(input.operationId);
      if (receipt) return structuredClone(receipt);
      let channel =
        input.type === "save"
          ? {
              ...storedPicture(channels.get(input.channelId)),
              // A draft without `isolated` keeps the stored value, as the service does.
              ...(channels.get(input.channelId)?.isolated ? { isolated: true } : {}),
              ...storedBrowser(channels.get(input.channelId)),
              // A save keeps the room link, as the service does: only the bridge changes it.
              ...storedLink(channels.get(input.channelId)),
              ...input.draft,
              id: input.channelId,
              revision: channels.get(input.channelId)?.revision ?? 0,
              archived: channels.get(input.channelId)?.archived ?? false,
              createdAt: channels.get(input.channelId)?.createdAt ?? new Date().toISOString(),
            }
          : requireChannel(input.channelId);
      // The service refuses to delete a channel while a task runs there.
      if (input.type === "archive" && (tasks.get(input.channelId) ?? []).some((task) => task.state === "running"))
        throw new Error(sourceText("error.backend.channelArchiveRunning"));
      // A browser member that left the channel turns the setting to no member, as the service does.
      channel = withBrowserMember({ ...channel, revision: channel.revision + 1 });
      if (input.type === "archive" || input.type === "restore") channel.archived = input.type === "archive";
      const work = tasks.get(channel.id) ?? [];
      if (input.type === "archive")
        for (const task of work) {
          if (task.state !== "completed" && task.state !== "cancelled") task.state = "paused";
        }
      if (input.type === "cancel") {
        const task = work.find((item) => item.id === input.taskId);
        if (!task) throw new Error("Channel task not found.");
        for (const item of work)
          if (item.rootTaskId === task.rootTaskId && item.state !== "completed" && item.state !== "cancelled") {
            item.state = "cancelled";
            item.error = null;
            item.revision += 1;
          }
      }
      if (input.type === "stop" || input.type === "resume" || input.type === "reassign") {
        const task = work.find((item) => item.id === input.taskId);
        if (!task) throw new Error("Channel task not found.");
        task.state = input.type === "stop" ? "paused" : "queued";
        task.revision += 1;
        if (input.type === "reassign") task.ownerAgentId = input.recipientAgentId;
      }
      if (input.type === "send") {
        const list = messages.get(channel.id) ?? [];
        const id = crypto.randomUUID();
        const taskId = crypto.randomUUID();
        // The real service routes a request with no recipient through the lead's model and posts the
        // choice as a channel message. It skips both when the answer is already known: a named
        // recipient, or a channel with one member. The preview has no model, so it keeps assigning
        // the lead, but it reproduces which requests get a visible dispatch row and which do not.
        // As in the real service, each member that the message opens with gets a task of its own.
        const address = leadingAddress(input.text);
        const recipients = [
          ...new Set([
            ...(input.recipientAgentId ? [input.recipientAgentId] : []),
            ...address.mentions
              .map((mention) => mention.id)
              .filter((agentId) => channel.members.some((member) => member.agentId === agentId)),
            ...(address.everyone ? channel.members.map((member) => member.agentId) : []),
          ]),
        ];
        const routed = !recipients.length && channel.members.length > 1 && channel.leadAgentId !== null;
        // A shared room is quiet: without a mention, nothing starts.
        const quiet = channel.room !== undefined && !recipients.length;
        if (!quiet)
          work.push({
            id: taskId,
            channelId: channel.id,
            rootTaskId: taskId,
            parentTaskId: null,
            ownerAgentId: recipients[0] ?? channel.leadAgentId,
            requestMessageId: id,
            instruction: input.text,
            attachmentDraftIds: input.attachmentDraftIds,
            expectedResult: "Complete the requested work and report the result.",
            sourceMessageIds: [id],
            dependencies: [],
            resources: ["host"],
            state: "queued",
            revision: 0,
            assignmentCount: 0,
            error: null,
          });
        for (const agentId of recipients.slice(1)) {
          const siblingId = crypto.randomUUID();
          work.push({
            id: siblingId,
            channelId: channel.id,
            rootTaskId: siblingId,
            parentTaskId: null,
            ownerAgentId: agentId,
            requestMessageId: id,
            instruction: input.text,
            attachmentDraftIds: [],
            expectedResult: "Complete the requested work and report the result.",
            sourceMessageIds: [id],
            dependencies: [],
            resources: ["host"],
            state: "queued",
            revision: 0,
            assignmentCount: 0,
            error: null,
          });
        }
        list.push({
          id,
          channelId: channel.id,
          sequence: list.length + 1,
          author: {
            kind: "member",
            // The preview account, so the app knows a sent message as the reader's own.
            id: channel.room ? "local-user:user-1" : "preview",
            name: "You",
            ...(channel.room ? { shared: { name: "Ana", kind: "person" as const, you: true } } : {}),
          },
          taskId: quiet ? null : taskId,
          superseded: false,
          ...(input.threadRootId === undefined ? {} : { threadRootId: input.threadRootId }),
          message: {
            id,
            author: "user",
            text: input.text,
            createdAt: new Date().toISOString(),
            status: "completed",
            replyToMessageId: input.replyToMessageId,
          },
        });
        if (routed && channel.leadAgentId) {
          const dispatchId = crypto.randomUUID();
          // The name is resolved from the agent roster by the timeline, so the id stands in for it.
          list.push({
            id: dispatchId,
            channelId: channel.id,
            sequence: list.length + 1,
            author: { kind: "agent", id: channel.leadAgentId, name: agentName(channel.leadAgentId) },
            taskId,
            superseded: false,
            message: {
              id: dispatchId,
              author: "system",
              text: `Assigned to ${agentName(channel.leadAgentId)}.`,
              createdAt: new Date().toISOString(),
              status: "completed",
              itemType: channelRoutingConversationEventItemType("assigned", channel.leadAgentId),
            },
          });
        }
        messages.set(channel.id, list);
        const owner = recipients[0];
        if (input.threadRootId !== undefined && owner) answerInThread(channel.id, taskId, owner, input.threadRootId);
      }
      tasks.set(channel.id, work);
      channels.set(channel.id, structuredClone(channel));
      receipts.set(input.operationId, structuredClone(channel));
      changed(channel.id, channel.revision);
      return structuredClone(channel);
    },
    setChannelImage: async (input: SetChannelImageInput): Promise<Channel> => {
      const current = requireChannel(input.channelId);
      const channel = {
        ...current,
        imageUrl: input.image ? avatarImageDataUrl(input.image) : null,
        revision: current.revision + 1,
      };
      channels.set(channel.id, structuredClone(channel));
      changed(channel.id, channel.revision);
      return structuredClone(channel);
    },
    clearChannelContext: async (channelId: string): Promise<void> => {
      const channel = requireChannel(channelId);
      if ((tasks.get(channelId) ?? []).some((task) => ["queued", "running", "waiting"].includes(task.state)))
        throw new Error(sourceText("error.backend.channelWaitBeforeNewConversation"));
      const list = messages.get(channelId) ?? [];
      const last = list.at(-1);
      if (!last || isContextResetMarker(last.message)) return;
      const id = `context-reset-${crypto.randomUUID()}`;
      list.push({
        id,
        channelId,
        sequence: (last.sequence ?? list.length) + 1,
        author: { kind: "member", id: "preview", name: "You" },
        taskId: null,
        superseded: false,
        message: {
          id,
          author: "system",
          source: "system",
          text: sourceText("status.agent.contextCleared"),
          createdAt: new Date().toISOString(),
          status: "completed",
          itemType: CONTEXT_RESET_ITEM_TYPE,
        },
      });
      messages.set(channelId, list);
      changed(channel.id, channel.revision);
    },
    compactChannelContext: async (channelId: string): Promise<void> => {
      requireChannel(channelId);
    },
    deleteChannelHistory: async (channelId: string): Promise<void> => {
      const channel = requireChannel(channelId);
      if ((tasks.get(channelId) ?? []).some((task) => ["queued", "running", "waiting"].includes(task.state)))
        throw new Error(sourceText("error.backend.channelWaitBeforeDeleteHistory"));
      messages.set(channelId, []);
      changed(channel.id, channel.revision);
    },
    deleteChannelMessage: async (input: { channelId: string; messageId: string }): Promise<void> => {
      const channel = requireChannel(input.channelId);
      const list = messages.get(input.channelId) ?? [];
      if (!list.some((entry) => entry.id === input.messageId))
        throw new Error(sourceText("error.backend.messageDeleteNotFound"));
      messages.set(
        input.channelId,
        list.filter((entry) => entry.id !== input.messageId),
      );
      changed(channel.id, channel.revision);
    },
    deleteChannel: async (channelId: string): Promise<void> => {
      requireChannel(channelId);
      channels.delete(channelId);
      messages.delete(channelId);
      tasks.delete(channelId);
      memories.delete(channelId);
      const channelRoutines = routines.get(channelId) ?? [];
      routines.delete(channelId);
      for (const routine of channelRoutines) routineRuns.delete(routine.id);
      emit({ type: "channels-changed", channelId, revision: 0 });
    },
    listChannelMemories: async (channelId: string): Promise<ChannelMemory[]> => {
      requireChannel(channelId);
      return structuredClone(memories.get(channelId) ?? []);
    },
    createChannelMemory: async (input: CreateChannelMemoryInput): Promise<ChannelMemory> => {
      requireChannel(input.channelId);
      const now = new Date().toISOString();
      const memory: ChannelMemory = {
        id: crypto.randomUUID(),
        channelId: input.channelId,
        text: input.text.trim(),
        origin: "manual",
        sourceTurnId: null,
        createdAt: now,
        updatedAt: now,
      };
      memories.set(input.channelId, [...(memories.get(input.channelId) ?? []), memory]);
      emit({ type: "channel-memories-changed", channelId: input.channelId });
      return structuredClone(memory);
    },
    updateChannelMemory: async (input: UpdateChannelMemoryInput): Promise<ChannelMemory> => {
      const current = memories.get(input.channelId)?.find((memory) => memory.id === input.memoryId);
      if (!current) throw new Error("This memory no longer exists.");
      const updated = { ...current, text: input.text.trim(), updatedAt: new Date().toISOString() };
      memories.set(
        input.channelId,
        (memories.get(input.channelId) ?? []).map((memory) => (memory.id === input.memoryId ? updated : memory)),
      );
      emit({ type: "channel-memories-changed", channelId: input.channelId });
      return structuredClone(updated);
    },
    deleteChannelMemory: async (input: DeleteChannelMemoryInput): Promise<void> => {
      memories.set(
        input.channelId,
        (memories.get(input.channelId) ?? []).filter((memory) => memory.id !== input.memoryId),
      );
      emit({ type: "channel-memories-changed", channelId: input.channelId });
    },
    clearChannelMemories: async (channelId: string): Promise<void> => {
      memories.delete(channelId);
      emit({ type: "channel-memories-changed", channelId });
    },
    listChannelRoutines: async (channelId: string): Promise<ChannelRoutine[]> => {
      requireChannel(channelId);
      return structuredClone(routines.get(channelId) ?? []);
    },
    createChannelRoutine: async (input: CreateChannelRoutineInput): Promise<ChannelRoutine> => {
      requireChannel(input.channelId);
      const now = new Date().toISOString();
      const id = crypto.randomUUID();
      const routine: ChannelRoutine = {
        id,
        channelId: input.channelId,
        name: input.name.trim(),
        instruction: input.instruction.trim(),
        active: input.active,
        timezone: input.timezone,
        limitPolicy: input.limitPolicy ?? "wait",
        missedPolicy: input.missedPolicy ?? "skip",
        trigger: nextTrigger(id, input.schedule, now),
        createdAt: now,
        updatedAt: now,
      };
      routines.set(input.channelId, [routine, ...(routines.get(input.channelId) ?? [])]);
      emit({ type: "channel-routines-changed", channelId: input.channelId });
      return structuredClone(routine);
    },
    updateChannelRoutine: async (input: UpdateChannelRoutineInput): Promise<ChannelRoutine> => {
      const current = routines.get(input.channelId)?.find((routine) => routine.id === input.routineId);
      if (!current) throw new Error("Routine not found.");
      const now = new Date().toISOString();
      const updated: ChannelRoutine = {
        ...current,
        ...(input.name === undefined ? {} : { name: input.name.trim() }),
        ...(input.instruction === undefined ? {} : { instruction: input.instruction.trim() }),
        ...(input.active === undefined ? {} : { active: input.active }),
        ...(input.limitPolicy === undefined ? {} : { limitPolicy: input.limitPolicy }),
        ...(input.missedPolicy === undefined ? {} : { missedPolicy: input.missedPolicy }),
        ...(input.schedule === undefined ? {} : { trigger: nextTrigger(current.id, input.schedule, now) }),
        updatedAt: now,
      };
      routines.set(
        input.channelId,
        (routines.get(input.channelId) ?? []).map((routine) => (routine.id === current.id ? updated : routine)),
      );
      emit({ type: "channel-routines-changed", channelId: input.channelId });
      return structuredClone(updated);
    },
    deleteChannelRoutine: async (input: DeleteChannelRoutineInput): Promise<void> => {
      routines.set(
        input.channelId,
        (routines.get(input.channelId) ?? []).filter((routine) => routine.id !== input.routineId),
      );
      routineRuns.delete(input.routineId);
      emit({ type: "channel-routines-changed", channelId: input.channelId });
    },
    testChannelRoutine: async (input: TestChannelRoutineInput): Promise<ChannelRoutineRun> => {
      const routine = routines.get(input.channelId)?.find((candidate) => candidate.id === input.routineId);
      if (!routine) throw new Error("Routine not found.");
      const now = new Date().toISOString();
      const run: ChannelRoutineRun = {
        id: crypto.randomUUID(),
        channelId: input.channelId,
        routineId: routine.id,
        triggerId: null,
        kind: "manual",
        scheduledFor: now,
        routineName: routine.name,
        instruction: routine.instruction,
        requestMessageId: crypto.randomUUID(),
        status: "queued",
        error: null,
        createdAt: now,
        updatedAt: now,
      };
      routineRuns.set(routine.id, [run, ...(routineRuns.get(routine.id) ?? [])]);
      emit({ type: "channel-routines-changed", channelId: input.channelId });
      return structuredClone(run);
    },
    listChannelRoutineRuns: async (input: ListChannelRoutineRunsInput): Promise<ChannelRoutineRun[]> =>
      structuredClone((routineRuns.get(input.routineId) ?? []).slice(0, input.limit ?? 50)),
  };
}

/** One fire an hour from now is enough for the preview: nothing here evaluates a schedule. */
function nextTrigger(routineId: string, schedule: RoutineSchedule, now: string): RoutineTrigger {
  return {
    id: crypto.randomUUID(),
    routineId,
    schedule,
    nextRunAt: new Date(Date.parse(now) + 3_600_000).toISOString(),
    createdAt: now,
    updatedAt: now,
  };
}
