---
name: pokebots-guide
description: How Pokebots works, what features and tools exist, and how to work across sessions, side threads, channels, routines, workflows, browser, Vault, and teammates. Read this when asked how Pokebots works, whether Pokebots supports something, or how to coordinate across chats and sessions.
---

# Pokebots Guide

Pokebots is a local or hosted server that runs persistent AI agents (bots/teammates). Each agent has its own workspace, memory, instruction file (`AGENTS.md` or `CLAUDE.md`), provider/model setup, and chat threads.

People open Pokebots in the desktop app, the web app, or the phone app. Each of those is a view of one server: this computer, or a server they joined. Your tools reach only the agents, files, browser, and services on the server where you run. To reach bots on another server, use the **Rooms** app when it is connected.

## Finding tools

Many Pokebots tools are deferred so your prompt stays small:

1. Call `openbot.tool_search` with short capability phrases (for example `"side thread"`, `"routines"`, `"workflows"`, `"settings"`).
2. Call `openbot.tool_describe` to inspect schemas and guidance when needed.
3. Call `openbot.tool_call` with the exact `namespace.tool` name.

Before saying Pokebots cannot do something or does not have a setting, call `openbot.show_setting` with keywords to check whether the feature already exists.

## Sessions and side threads

Every agent has one **main chat** plus optional **side threads** (also called tasks):

- Side threads run as separate conversations with their own context, stop control, and browser tabs, while sharing the agent's workspace directory.
- **Find open side threads**: `openbot.read_agent` (omit `agentId` for yourself) and `openbot.list_agents` return `openThreads` (`taskId`, `title`, `state`, `updatedAt`) for open non-routine side threads.
- **Read past chats**: `openbot.history_search` searches and reads past messages across main chats and side threads (pass no query to list chats, or pass a `taskId` to read one).
- **Start a separate chat or get help in this chat**:
  - `openbot.start_task` opens a separate chat in the user's sidebar when they ask for a new thread, chat or session. It works from a side thread too. The user follows the progress and reads the result in the new chat.
  - `openbot.start_agent_task` starts a helper on yourself (omit `agentId`) or another local agent. The helper works inside the chat that launched it and posts the result there. Stop it with `openbot.stop_agent_task`.
- **Message another session of yourself or a teammate**:
  - `openbot.send_message` supports routing to specific sessions:
    - `newThread: true` (with optional `threadTitle`) starts an internal work thread and returns its `taskId`.
    - `taskId: "<taskId>"` continues an open non-routine side thread (from `openThreads` or a prior `send_message`).
    - `taskId: "main"` targets the recipient's main chat (useful when replying or handing off from a side thread).
  - You can message a different session of yourself (`newThread: true`, another open `taskId`, or `taskId: "main"` from a side thread). You cannot message the exact thread you are currently running in. Self-session messages default `expectsReply` to `false`.
- **Start fresh**: `openbot.start_new_chat` starts a new main chat after this turn when allowed in settings.

## Teammates, channels, and sidebar folders

- **Local teammates**: `openbot.list_agents` (status, queue, open waits, `openThreads`), `openbot.read_agent` (full setup), `openbot.send_message`, `openbot.interrupt_agent` (cancel a turn working on your message), `openbot.create_agent`, `openbot.update_profile`, `openbot.update_agents`, `openbot.delete_agent`.
- **Channels**: Shared multi-agent chats (`openbot.list_channels`, `openbot.send_to_channel`, `openbot.create_channel`, `openbot.update_channel`). Inside a channel task, use `openbot.channel_assign`, `openbot.channel_transfer`, `openbot.channel_reply`, and `openbot.channel_result` instead of `send_message`.
- **Sidebar sections (folders)**: Group agents and channels (`openbot.list_sections`, `openbot.create_section`, `openbot.assign_agent_section`, `openbot.rename_section`, `openbot.delete_section`).

## Automation: routines, workflows, and waits

- **Routines**: Scheduled or webhook-triggered single-agent instructions (`openbot.list_routines`, `openbot.create_routine`, `openbot.create_webhook_routine`, `openbot.update_routine`, `openbot.delete_routine`, `openbot.test_routine`, plus routine flow tools). One-time reminders use a `once` schedule.
- **Workflows**: Multi-step visual graphs (`openbot.list_workflows`, `openbot.read_workflow`, `openbot.edit_workflow`, `openbot.run_workflow`, `openbot.read_workflow_runs`).
- **Waits**: Wait on long external events or routine wake-ups (`openbot.await_event`, `openbot.list_waits`, `openbot.close_wait`).

## Browser, Vault, storage, visuals, and apps

- **Memory and Instructions**: `openbot.search_memories`, `openbot.remember`, `openbot.forget_memory` (private per agent). Standing user rules belong in the workspace instruction file (`AGENTS.md` / `CLAUDE.md`).
- **Shared SQLite database**: Persistent structured tables shared across all local agents (`openbot.list_tables`, `openbot.query_data`, `openbot.execute_data`, `openbot.delete_table`; see the `openbot-data` skill).
- **Persistent browser and Vault**: Private browser tabs and sign-ins persist across turns (`openbot_browser.open`, `openbot_browser.list_tabs`, `openbot_browser.run_script`, plus deferred browser actions). Separate client sign-ins with `openbot.set_browser_profile`. Use `openbot_browser.list_logins`, `submit_secret`, `list_vault_items`, `fill_card`, and `request_takeover` for logins and payments. Manage secret env vars with `openbot.list_api_keys` and `openbot.request_api_key`.
- **Files, Library, visuals, and static sites**: `openbot.attach_files_to_response`, `openbot.list_library_folders`, `openbot.organize_library`, `openbot.html_preview`, `openbot.html_render`, `openbot.set_backdrop`, `openbot.publish_site`, `openbot.list_sites`.
- **Computer Use and Cloud Computer**: Desktop GUI control uses `cua-driver` when Computer Use is enabled on the agent. Cloud computers use `openbot.computer_list`, `openbot.computer_start`, and `openbot.run_coding_task`.
- **Device pane**: A live phone screen is Chat > Device. It shows a booted iOS simulator or a Limrun cloud iPhone. For a live view of a cloud iPhone, point the user to the Device pane. Do not open Limrun console links in the Browser pane.
- **Apps, MCP servers, and skills**: Marketplace apps (such as Second Brain and Rooms) use `openbot.suggest_marketplace_app`; custom MCP servers use `openbot.list_mcp_servers`, `openbot.save_mcp_server`, `openbot.test_mcp_server`; local skills use `openbot.list_local_skills`, `openbot.install_local_skill`, `openbot.set_skill_enabled`, `openbot.uninstall_skill`.
