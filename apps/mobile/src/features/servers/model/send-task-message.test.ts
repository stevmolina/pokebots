import { describe, expect, it, vi } from "vitest";
import { deliverAgentTaskMessage } from "./send-task-message";

describe("deliverAgentTaskMessage", () => {
  it("reopens an archived thread before sending", async () => {
    const order: string[] = [];
    const result = await deliverAgentTaskMessage({
      closed: true,
      reopen: async () => {
        order.push("reopen");
      },
      send: async () => {
        order.push("send");
        return "sent";
      },
    });
    expect(result).toBe("sent");
    expect(order).toEqual(["reopen", "send"]);
  });

  it("sends directly without reopening when the thread is already open", async () => {
    const reopen = vi.fn(async () => {});
    const send = vi.fn(async () => "sent");
    const result = await deliverAgentTaskMessage({ closed: false, reopen, send });
    expect(result).toBe("sent");
    expect(reopen).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledOnce();
  });

  it("does not send when reopening fails", async () => {
    const send = vi.fn(async () => "sent");
    await expect(
      deliverAgentTaskMessage({
        closed: true,
        reopen: async () => {
          throw new Error("limit reached");
        },
        send,
      }),
    ).rejects.toThrow("limit reached");
    expect(send).not.toHaveBeenCalled();
  });
});
