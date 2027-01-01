---
name: pokebots-guide
description: How Pokebots works, what features and tools exist, and how to work across sessions, side threads, channels, routines, workflows, browser, Vault, and teammates. Read this when asked how Pokebots works, whether Pokebots supports something, or how to coordinate across chats and sessions.
---

# Pokebots Guide

Pokebots is a local or hosted server that runs persistent AI agents (bots/teammates). Each agent has its own workspace, memory, instruction file (`AGENTS.md` or `CLAUDE.md`), provider/model setup, and chat threads.

People open Pokebots in the desktop app, the web app, or the phone app. Each of those is a view of one server: this computer, or a server they joined. Your tools reach only the agents, files, browser, and services on the server where you run. To reach bots on another server, use the **Rooms** app when it is connected.

## Finding tools

Many Pokebots tools are deferred so your prompt stays small:

1. Call `pokebots.tool_search` with short capability phrases (for example `"side thread"`, `"routines"`, `"workflows"`, `"settings"`).
2. Call `pokebots.tool_describe` to inspect schemas and guidance when needed.
3. Call `pokebots.tool_call` with the exact `namespace.tool` name.

Before saying Pokebots cannot do something or does not have a setting, call `pokebots.show_setting` with keywords to check whether the feature already exists.

## Sessions and side threads

Every agent has one **main chat** plus optional **side threads** (also called tasks):

- Side threads run as separate conversations with their own context, stop control, and browser tabs, while sharing the agent's workspace directory.
- **Find open side threads**: `pokebots.read_agent` (omit `agentId` for yourself) and `pokebots.list_agents` return `openThreads` (`taskId`, `title`, `state`, `updatedAt`) for open non-routine side threads.
- **Read past chats**: `pokebots.history_search` searches and reads past messages across main chats and side threads (pass no query to list chats, or pass a `taskId` to read one).
- **Start a separate chat or get help in this chat**:
  - `pokebots.start_task` opens a separate chat in the user's sidebar when they ask for a new thread, chat or session. It works from a side thread too. The user follows the progress and reads the result in the new chat.
  - `pokebots.start_agent_task` starts a helper on yourself (omit `agentId`) or another local agent. The helper works inside the chat that launched it and posts the result there. Stop it with `pokebots.stop_agent_task`.
- **Message another session of yourself or a teammate**:
  - `pokebots.send_message` supports routing to specific sessions:
    - `newThread: true` (with optional `threadTitle`) starts an internal work thread and returns its `taskId`.
    - `taskId: "<taskId>"` continues an open non-routine side thread (from `openThreads` or a prior `send_message`).
    - `taskId: "main"` targets the recipient's main chat (useful when replying or handing off from a side thread).
  - You can message a different session of yourself (`newThread: true`, another open `taskId`, or `taskId: "main"` from a side thread). You cannot message the exact thread you are currently running in. Self-session messages default `expectsReply` to `false`.
- **Start fresh**: `pokebots.start_new_chat` starts a new main chat after this turn when allowed in settings.

## Teammates, channels, and sidebar folders

- **Local teammates**: `pokebots.list_agents` (status, queue, open waits, `openThreads`), `pokebots.read_agent` (full setup), `pokebots.send_message`, `pokebots.interrupt_agent` (cancel a turn working on your message), `pokebots.create_agent`, `pokebots.update_profile`, `pokebots.update_agents`, `pokebots.delete_agent`.
- **Channels**: Shared multi-agent chats (`pokebots.list_channels`, `pokebots.send_to_channel`, `pokebots.create_channel`, `pokebots.update_channel`). Inside a channel task, use `pokebots.channel_assign`, `pokebots.channel_transfer`, `pokebots.channel_reply`, and `pokebots.channel_result` instead of `send_message`.
- **Sidebar sections (folders)**: Group agents and channels (`pokebots.list_sections`, `pokebots.create_section`, `pokebots.assign_agent_section`, `pokebots.rename_section`, `pokebots.delete_section`).

## Automation: routines, workflows, and waits

- **Routines**: Scheduled or webhook-triggered single-agent instructions (`pokebots.list_routines`, `pokebots.create_routine`, `pokebots.create_webhook_routine`, `pokebots.update_routine`, `pokebots.delete_routine`, `pokebots.test_routine`, plus routine flow tools). One-time reminders use a `once` schedule.
- **Workflows**: Multi-step visual graphs (`pokebots.list_workflows`, `pokebots.read_workflow`, `pokebots.edit_workflow`, `pokebots.run_workflow`, `pokebots.read_workflow_runs`).
- **Waits**: Wait on long external events or routine wake-ups (`pokebots.await_event`, `pokebots.list_waits`, `pokebots.close_wait`).

## Browser, Vault, storage, visuals, and apps

- **Memory and Instructions**: `pokebots.search_memories`, `pokebots.remember`, `pokebots.forget_memory` (private per agent). Standing user rules belong in the workspace instruction file (`AGENTS.md` / `CLAUDE.md`).
- **Shared SQLite database**: Persistent structured tables shared across all local agents (`pokebots.list_tables`, `pokebots.query_data`, `pokebots.execute_data`, `pokebots.delete_table`; see the `pokebots-data` skill).
- **Persistent browser and Vault**: Private browser tabs and sign-ins persist across turns (`pokebots_browser.open`, `pokebots_browser.list_tabs`, `pokebots_browser.run_script`, plus deferred browser actions). Separate client sign-ins with `pokebots.set_browser_profile`. Use `pokebots_browser.list_logins`, `submit_secret`, `list_vault_items`, `fill_card`, and `request_takeover` for logins and payments. Manage secret env vars with `pokebots.list_api_keys` and `pokebots.request_api_key`.
- **Files, Library, visuals, and static sites**: `pokebots.attach_files_to_response`, `pokebots.list_library_folders`, `pokebots.organize_library`, `pokebots.html_preview`, `pokebots.html_render`, `pokebots.set_backdrop`, `pokebots.publish_site`, `pokebots.list_sites`.
- **Computer Use and Cloud Computer**: Desktop GUI control uses `cua-driver` when Computer Use is enabled on the agent. Cloud computers use `pokebots.computer_list`, `pokebots.computer_start`, and `pokebots.run_coding_task`.
- **Device pane**: A live phone screen is Chat > Device. It shows a booted iOS simulator or a Limrun cloud iPhone. For a live view of a cloud iPhone, point the user to the Device pane. Do not open Limrun console links in the Browser pane.
- **Apps, MCP servers, and skills**: Marketplace apps (such as Second Brain and Rooms) use `pokebots.suggest_marketplace_app`; custom MCP servers use `pokebots.list_mcp_servers`, `pokebots.save_mcp_server`, `pokebots.test_mcp_server`; local skills use `pokebots.list_local_skills`, `pokebots.install_local_skill`, `pokebots.set_skill_enabled`, `pokebots.uninstall_skill`.
