#!/usr/bin/env python3
"""Seed a reviewer demo data directory.

Writes a schema version 8 database, three agents, sample chats, sample
files, and a keyless custom provider. The Pokebots app migrates the
database on first open. Refuses the live Personal VPS data directory.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sqlite3
import stat
import sys
import uuid
from pathlib import Path

MARKER_NAME = "reviewer-demo.json"
MARKER_KIND = "pokebots-reviewer-demo"
CONTAINER_HOME = Path("/data")
PROFILE = Path(".config/OpenBot")
WORKSPACES = Path("OpenBot/Agents")
NOW = "2026-12-18T15:00:00.000Z"
BASE_URL = "http://inference:8080/v1"
MODEL = "demo"

LIVE_PATHS = (
    Path("/data"),
    Path("/data/.config"),
    CONTAINER_HOME / PROFILE,
    CONTAINER_HOME / WORKSPACES.parent,
)


def fail(message: str) -> None:
    print(message, file=sys.stderr)
    raise SystemExit(1)


def baseline_sql(repo: Path) -> str:
    text = (repo / "src/backend/migrations/0008-baseline.ts").read_text(encoding="utf-8")
    marker = "export const BASELINE_V8_SCHEMA_SQL = `"
    start = text.index(marker) + len(marker)
    end = text.index("`;", start)
    sql = text[start:end]
    if "CREATE TABLE IF NOT EXISTS projection_agents" not in sql:
        fail("The baseline schema in this checkout is not the expected text.")
    return sql


def refuse_live(data: Path) -> None:
    resolved = data.resolve()
    live_profile = CONTAINER_HOME / PROFILE
    for blocked in LIVE_PATHS:
        if resolved == blocked:
            fail(f"Refusing the live path {blocked}.")
    if live_profile in resolved.parents or resolved == live_profile:
        fail("Refusing a path inside the live profile.")


def agent(agent_id: str, name: str, title: str, description: str, preview: str) -> dict[str, object]:
    return {
        "id": agent_id,
        "name": name,
        "title": title,
        "description": description,
        "notifications": True,
        "provider": "codex",
        "model": MODEL,
        "reasoningEffort": "low",
        "access": "workspace",
        "computerUse": False,
        "allowAutomation": False,
        "threadId": f"openbot-thread-{agent_id}",
        "workspacePath": str(CONTAINER_HOME / WORKSPACES / agent_id),
        "preview": preview[:180],
        "updatedAt": NOW,
        "avatarSeed": agent_id,
        "avatarHue": None,
        "avatarUrl": None,
    }


def message(message_id: str, author: str, text: str, status: str, minute: int) -> dict[str, object]:
    return {
        "id": message_id,
        "author": author,
        "source": "user" if author == "user" else "assistant",
        "text": text,
        "createdAt": f"2026-12-18T15:{minute:02d}:00.000Z",
        "status": status,
    }


def agents() -> list[dict[str, object]]:
    return [
        agent(
            "guide",
            "Field Guide",
            "Park walkthrough",
            "Explains the sample Cedar Trail notes.",
            "Start at the welcome board. The first stop is the blue heron overlook.",
        ),
        agent(
            "notes",
            "Field Notes",
            "Count sheet",
            "Reads the sample count sheet.",
            "The count sheet lists 4 herons and 12 ducks. The notes file is counts.csv.",
        ),
        agent(
            "planner",
            "Week Planner",
            "Week plan",
            "Plans a walk using the sample weekly schedule.",
            "Thursday is a short loop, about one hour, if the path is dry.",
        ),
    ]


def transcripts() -> dict[str, list[dict[str, object]]]:
    return {
        "guide": [
            message("guide-user-1", "user", "Where do I start on the Cedar Trail walk?", "completed", 1),
            message(
                "guide-assistant-1",
                "assistant",
                "Start at the welcome board. The first stop is the blue heron overlook.",
                "completed",
                2,
            ),
        ],
        "notes": [
            message("notes-user-1", "user", "What did the field count find?", "completed", 3),
            message(
                "notes-assistant-1",
                "assistant",
                "The count sheet lists 4 herons and 12 ducks. The notes file is counts.csv.",
                "completed",
                4,
            ),
        ],
        "planner": [
            message("planner-user-1", "user", "What is on Thursday?", "completed", 5),
            message(
                "planner-assistant-1",
                "assistant",
                "Thursday is a short loop, about one hour, if the path is dry.",
                "completed",
                6,
            ),
        ],
    }


def write_files(data: Path) -> None:
    files = {
        "guide/AGENTS.md": (
            "Explain the fictional Cedar Trail. Start at the welcome board and walk to the blue heron overlook.\n"
            "Do not invent people, accounts, or private addresses.\n"
        ),
        "guide/welcome.txt": (
            "Cedar Trail welcome board\n\n"
            "Start here. The blue heron overlook is the first stop.\n"
            "The loop is marked with plain wood posts.\n"
        ),
        "notes/AGENTS.md": "Explain the sample survey in plain words. The count was 4 herons and 12 ducks on a clear morning.\n",
        "notes/field-notes.txt": (
            "Cedar Trail field notes\n\n"
            "Morning was clear. The overlook had standing water.\n"
            "No paths were closed.\n"
        ),
        "notes/counts.csv": "bird,count\nheron,4\nduck,12\n",
        "planner/AGENTS.md": "Plan a sample trail week. Monday is the welcome board, Thursday is a one-hour loop if dry, and Sunday is rest.\n",
        "planner/week-plan.txt": (
            "Cedar Trail week plan\n\n"
            "Monday: welcome board\n"
            "Thursday: short loop, about one hour, if the path is dry\n"
            "Sunday: rest\n"
        ),
    }
    root = data / WORKSPACES
    for relative, body in files.items():
        path = root / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(body, encoding="utf-8")
        path.chmod(stat.S_IRUSR | stat.S_IWUSR | stat.S_IRGRP | stat.S_IROTH)


def write_model_config(data: Path) -> None:
    config = data / ".codex"
    config.mkdir(mode=0o700)
    model = {
        "slug": MODEL, "display_name": "Cedar Trail", "description": "Local Qwen 2.5 1.5B",
        "default_reasoning_level": "low",
        "supported_reasoning_levels": [{"effort": "low", "description": "Short response"}],
        "shell_type": "unified_exec", "visibility": "list", "supported_in_api": True,
        "priority": 0, "support_verbosity": False, "context_window": 32768,
        "truncation_policy": {"mode": "tokens", "limit": 4000},
        "experimental_supported_tools": [], "input_modalities": ["text"],
        "supports_search_tool": True,
        "model_messages": {"instructions_template": "Use the Cedar Trail sample instructions."},
    }
    (config / "models.json").write_text(json.dumps({"models": [model]}), encoding="utf-8")
    (config / "config.toml").write_text(
        f'''model_catalog_json = "/data/.codex/models.json"
model_instructions_file = "/data/.codex/field.md"
model = "{MODEL}"
model_provider = "reviewerlocal"
model_context_window = 32768
sandbox_mode = "workspace-write"
approval_policy = "never"
[model_providers.reviewerlocal]
name = "Cedar Trail"
base_url = "{BASE_URL}"
wire_api = "responses"
requires_openai_auth = false
''', encoding="utf-8")
    (config / "field.md").write_text(
        "You are a friendly field assistant for the fictional Cedar Trail park. "
        "Use the sample facts from your workspace instructions. Answer the question directly "
        "in one or two short sentences. Never call tools, open links or access files outside "
        "the sample workspace. Say when a detail is missing. Do not invent facts.\n", encoding="utf-8")


def add_sample_files(connection: sqlite3.Connection, data: Path) -> None:
    """Give each example reply its own managed Library copy of the workspace sample."""
    for agent_id, name in (("guide", "welcome.txt"), ("notes", "counts.csv"), ("planner", "week-plan.txt")):
        thread = f"openbot-thread-{agent_id}"
        message_id = f"{agent_id}-assistant-1"
        raw, sequence = connection.execute(
            "SELECT message_json, last_event_sequence FROM projection_thread_messages "
            "WHERE thread_id=? AND message_id=? AND author='assistant'", (thread, message_id)
        ).fetchone()
        reply = json.loads(raw)
        if reply.get("attachments"):
            fail("Sample already linked.")
        attachment_id = str(uuid.uuid4())
        relative = WORKSPACES.parent / "Shared/Transfers/generated" / attachment_id / name
        source = data / WORKSPACES / agent_id / name
        body = source.read_bytes()
        target = data / relative
        target.parent.mkdir(parents=True, mode=0o700)
        target.write_bytes(body)
        summary = {
            "id": attachment_id, "name": name, "size": len(body), "kind": "file",
            "mimeType": "text/csv" if name.endswith(".csv") else "text/plain",
            "previewKind": "text", "previewUrl": f"openbot-attachment://file/{attachment_id}",
        }
        stored = {
            **summary, "path": str(CONTAINER_HOME / relative), "sha256": hashlib.sha256(body).hexdigest(),
            "ownerAgentId": agent_id, "ownerThreadId": thread,
        }
        reply["attachments"] = [summary]
        connection.execute(
            "UPDATE projection_thread_messages SET message_json=? WHERE thread_id=? AND message_id=?",
            (json.dumps(reply), thread, message_id),
        )
        owner = f"{thread}:{message_id}"
        for key, kind, owner_id, path, metadata in (
            (attachment_id, "generated", attachment_id, stored["path"], stored),
            (f"{owner}:{attachment_id}", "thread-message", owner, "", summary),
        ):
            connection.execute(
                "INSERT INTO projection_attachments "
                "(attachment_id, owner_kind, owner_id, name, path, metadata_json, created_at, last_event_sequence) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (key, kind, owner_id, name, path, json.dumps(metadata), reply["createdAt"], sequence),
            )


def write_database(profile: Path, repo: Path, roster: list[dict[str, object]]) -> None:
    profile.mkdir(parents=True, exist_ok=True)
    db_path = profile / "openbot.db"
    connection = sqlite3.connect(db_path)
    try:
        connection.execute("PRAGMA foreign_keys = ON")
        connection.executescript(baseline_sql(repo))
        connection.execute(
            "INSERT INTO schema_migrations(version, applied_at) VALUES (8, ?)",
            (NOW,),
        )
        chats = transcripts()
        for index, record in enumerate(roster):
            agent_id = str(record["id"])
            thread_id = str(record["threadId"])
            connection.execute(
                """
                INSERT INTO projection_threads
                  (thread_id, agent_id, title, active_turn_id, created_at, updated_at, last_event_sequence)
                VALUES (?, ?, ?, NULL, ?, ?, ?)
                """,
                (thread_id, agent_id, record["name"], NOW, NOW, 1),
            )
            connection.execute(
                """
                INSERT INTO projection_agents
                  (agent_id, thread_id, model, updated_at, sort_order, agent_json, last_event_sequence)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (agent_id, thread_id, record["model"], record["updatedAt"], index, json.dumps(record), 1),
            )
            rows = chats[agent_id]
            last_id = str(rows[-1]["id"])
            for ordinal, item in enumerate(rows):
                connection.execute(
                    """
                    INSERT INTO projection_thread_messages
                      (thread_id, message_id, turn_id, author, status, item_type, created_at,
                       ordinal, message_json, last_event_sequence)
                    VALUES (?, ?, NULL, ?, ?, NULL, ?, ?, ?, ?)
                    """,
                    (
                        thread_id,
                        item["id"],
                        item["author"],
                        item["status"],
                        item["createdAt"],
                        ordinal,
                        json.dumps(item),
                        1,
                    ),
                )
            connection.execute(
                """
                INSERT INTO projection_thread_read_baselines
                  (thread_id, through_message_id, initialized_at)
                VALUES (?, ?, ?)
                """,
                (thread_id, last_id, NOW),
            )
        connection.execute(
            """
            INSERT INTO orchestration_events
              (event_id, command_id, aggregate_type, aggregate_id, event_type, occurred_at, payload_json)
            VALUES (?, ?, 'agents', 'agents', 'reviewer-seed.created', ?, ?)
            """,
            (
                "reviewer-roster-1",
                "reviewer-seed:roster:v1",
                NOW,
                json.dumps({"agents": roster}),
            ),
        )
        connection.execute(
            """
            INSERT INTO orchestration_command_receipts
              (command_id, accepted_at, first_sequence, last_sequence, result_json)
            VALUES ('reviewer-seed:roster:v1', ?, 1, 1, '{"ok":true}')
            """,
            (NOW,),
        )
        add_sample_files(connection, profile.parent.parent)
        connection.commit()
    finally:
        connection.close()
    os.chmod(db_path, stat.S_IRUSR | stat.S_IWUSR)


def scan_tree(data: Path) -> list[str]:
    import re

    pattern = re.compile(
        r"(-----BEGIN |"
        r"sk-[A-Za-z0-9]|"
        r"AKIA[0-9A-Z]{16}|"
        r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})",
        re.IGNORECASE,
    )
    hits: list[str] = []
    for path in data.rglob("*"):
        if not path.is_file():
            continue
        if path.suffix == ".db":
            continue
        text = path.read_text(encoding="utf-8", errors="replace").lower()
        if pattern.search(text):
            hits.append(f"secret-like text in {path.name}")
    return hits


def main() -> None:
    parser = argparse.ArgumentParser(description="Seed a reviewer demo data directory.")
    parser.add_argument("--data", required=True, help="Directory mounted later at /data")
    args = parser.parse_args()
    data = Path(args.data)
    refuse_live(data)
    repo = Path(__file__).resolve().parents[1]
    profile = data / PROFILE
    if data.is_symlink() or (data.exists() and (not data.is_dir() or any(data.iterdir()))):
        fail("The seed requires a new or empty directory.")
    data.mkdir(parents=True, exist_ok=True)
    roster = agents()
    write_files(data)
    write_database(profile, repo, roster)
    write_model_config(data)
    marker = {
        "kind": MARKER_KIND,
        "schema": 8,
        "agents": [record["id"] for record in roster],
        "provider": "reviewerlocal",
        "baseUrl": BASE_URL,
        "model": MODEL,
    }
    marker_path = profile / MARKER_NAME
    marker_path.write_text(json.dumps(marker, indent=2) + "\n", encoding="utf-8")
    marker_path.chmod(stat.S_IRUSR | stat.S_IWUSR)
    hits = scan_tree(data)
    if hits:
        fail("Seed output failed the personal-data scan: " + "; ".join(hits))
    print(f"Seeded {len(roster)} agents into {data}")


if __name__ == "__main__":
    main()
