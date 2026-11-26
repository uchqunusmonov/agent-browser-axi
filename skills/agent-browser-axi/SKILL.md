---
name: agent-browser-axi
description: "Control a browser through the agent-browser-axi CLI - navigate, snapshot accessibility trees, click, fill forms, type, press keys, scroll, wait, and evaluate JavaScript. Use whenever a task needs browser automation via agent-browser."
---

# agent-browser-axi

Agent-ergonomic browser automation wrapper around `agent-browser` with compact accessibility snapshots, TOON metadata, and contextual next-step suggestions.

Use whenever a task needs a real browser: opening or testing a web page, clicking through a flow, filling forms, extracting page content, or running JavaScript in page context. Skip it when plain HTTP requests suffice.

## Current guidance lives in the CLI

Do not rely on static copies of flags or commands - get the current source of truth from the CLI:

- `agent-browser-axi --help` for commands and flags
- `agent-browser-axi` (no arguments) for a snapshot of the current page state
- Follow the contextual `help[N]:` next-step hints returned after each command

## Core workflow

1. Navigate and capture initial state: `agent-browser-axi open <url>`
2. Interact using element refs from the snapshot (`ref=1` -> `@1`): `click @1`, `fill @2 "text"`, `press Enter`
3. Narrow large pages with `snapshot --interactive`, `--selector <css>`, or `--depth <n>`
