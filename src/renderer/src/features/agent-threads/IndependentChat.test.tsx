import type { IndependentTransport } from "@pokebots/team-client/independent";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library";
import { flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StaticI18nProvider } from "../../i18n-context";
import IndependentChat from "./IndependentChat";

const directory = {
  machineId: "ovh-dokploy",
  agents: [
    { id: "coding", name: "Coding Bot" },
    { id: "poke", name: "Pokebot" },
  ],
  threads: [
    {
      id: "t1",
      owner: "ovh-dokploy",
      agentId: "coding",
      title: "Fix the login redirect",
      status: "busy",
      epoch: 1,
    },
    {
      id: "t2",
      owner: "other",
      agentId: "poke",
      title: "Weekly server cleanup",
      status: "idle",
      epoch: 1,
    },
  ],
  peers: [],
  canMigrate: false,
};

function transport(created: { body?: string }): IndependentTransport {
  return async ({ route, body }) => {
    if (route === "state") return JSON.stringify(directory);
    if (route === "history") return JSON.stringify({ entries: [] });
    if (route === "create") {
      created.body = body;
      return JSON.stringify({
        id: "t3",
        owner: directory.machineId,
        agentId: "poke",
        title: "Night check",
        status: "idle",
        epoch: 1,
      });
    }
    return JSON.stringify({ ok: true });
  };
}

function show(
  options: { transport?: IndependentTransport; close?: () => void } = {},
) {
  const close = options.close ?? vi.fn();
  render(() => (
    <StaticI18nProvider locale="en">
      <IndependentChat
        initial={{}}
        {...(options.transport ? { transport: options.transport } : {})}
        close={close}
      />
    </StaticI18nProvider>
  ));
  return close;
}

async function connect(server: IndependentTransport) {
  show({ transport: server });
  fireEvent.input(screen.getByLabelText("Server address"), {
    target: { value: "https://my-server.com" },
  });
  fireEvent.input(screen.getByLabelText("Owner password"), {
    target: { value: "owner-secret" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Connect" }));
  await waitFor(() =>
    expect(screen.getByRole("heading", { name: "ovh-dokploy" })).toBeTruthy(),
  );
}

afterEach(cleanup);

describe("Independent servers card", () => {
  it("shows the connect card and the close control", () => {
    const close = show();
    expect(
      screen.getByRole("heading", { name: "Connect your own server" }),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Chats run on that machine and keep going even when your other servers are off.",
      ),
    ).toBeTruthy();
    expect(screen.getByPlaceholderText("https://my-server.com")).toBeTruthy();
    expect(
      screen.getByText("The one you set when you installed Pokebots there."),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(close).toHaveBeenCalled();
  });

  it("keeps the error when the server refuses the login", async () => {
    const refused: IndependentTransport = () =>
      Promise.reject(new Error("refused"));
    show({ transport: refused });
    fireEvent.input(screen.getByLabelText("Server address"), {
      target: { value: "https://my-server.com" },
    });
    fireEvent.input(screen.getByLabelText("Owner password"), {
      target: { value: "owner-secret" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Check the server address and owner login.",
    );
    expect(screen.getByRole("button", { name: "Connect" })).toBeEnabled();
  });

  it("lists chats, blocks a foreign row, and starts a chat with the chosen agent", async () => {
    const created: { body?: string } = {};
    await connect(transport(created));
    expect(
      screen.getByText(
        "Codex uses local files and tools. Home tools are unavailable.",
      ),
    ).toBeTruthy();
    const mine = screen.getByRole("button", { name: /Fix the login redirect/ });
    expect(mine).toBeEnabled();
    expect(mine.textContent).toContain("Coding Bot");
    expect(mine.textContent).toContain("Working…");
    expect(
      screen.getByRole("button", { name: /Weekly server cleanup/ }),
    ).toBeDisabled();
    const picker = screen.getByRole("button", { name: /Choose an agent/ });
    fireEvent.pointerDown(picker, { button: 0, pointerType: "mouse" });
    flush();
    const option = screen.getByRole("option", { name: "Pokebot" });
    fireEvent.pointerUp(option, { button: 0, pointerType: "mouse" });
    flush();
    fireEvent.input(screen.getByLabelText("New chat title"), {
      target: { value: "Night check" },
    });
    flush();
    fireEvent.click(screen.getByRole("button", { name: "Start with Pokebot" }));
    await waitFor(() => expect(created.body).toContain('"agentId":"poke"'));
    expect(created.body).toContain('"title":"Night check"');
  });

  it("opens a chat the owner can read and returns to the list", async () => {
    await connect(transport({}));
    fireEvent.click(
      screen.getByRole("button", { name: /Fix the login redirect/ }),
    );
    expect(
      await screen.findByRole("button", { name: "All chats" }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "All chats" }));
    await waitFor(() =>
      expect(screen.getByLabelText("New chat title")).toBeTruthy(),
    );
  });
});
