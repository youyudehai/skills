---
name: maimemo-remote
description: >-
  Use this skill whenever the user wants to interact with 墨墨背单词 (MaiMemo) in
  Remote Agents (or any shell-capable environment): looking up words, managing
  cloud notepads (云词本), creating/editing interpretations, phrases, or notes
  (释义/例句/助记), checking today's study progress or review queue, and adding
  words to the MaiMemo study plan.
---

# 墨墨背单词 (MaiMemo) Remote Skill

Use the bundled zero-dependency Node.js + `curl` CLI helper [scripts/maimemo.mjs](./scripts/maimemo.mjs) to call the official MaiMemo OpenAPI (`https://open.maimemo.com/open`).

## Authentication

- **Do NOT check or require `MAIMEMO_TOKEN` in the shell environment before calling the script.**
- In Antigravity **Remote Agents**, credentials are typically configured as a **Network Secret** for host `open.maimemo.com` (type: `Bearer token`), which Antigravity's outbound proxy injects automatically on every HTTPS request to `open.maimemo.com`.
- If `MAIMEMO_TOKEN` is set as an environment variable, `scripts/maimemo.mjs` automatically uses it as well.
- If a call fails with HTTP `401` / `403`, ask the user to confirm that a Network Secret for `open.maimemo.com` (Bearer token) or `MAIMEMO_TOKEN` is configured under **Settings > Environment**.

## Running Commands

Replace `<SKILL_DIR>` with the directory containing this `SKILL.md` file:

```bash
node <SKILL_DIR>/scripts/maimemo.mjs <command> [flags]
```

Every command also accepts `--json '<json>'` or `--json-file /tmp/payload.json` for multi-line content (such as notepad bodies with `#chapters` and newlines).

### Vocabulary (词库)
- Lookup one word: `node <SKILL_DIR>/scripts/maimemo.mjs get-vocab --spelling ubiquitous`
- Batch lookup (max 1000): `node <SKILL_DIR>/scripts/maimemo.mjs query-vocab --spellings "apple,ubiquitous,ephemeral"`

### Cloud Notepads (云词本)
- List notepads: `node <SKILL_DIR>/scripts/maimemo.mjs list-notepads --limit 20`
- Get notepad details: `node <SKILL_DIR>/scripts/maimemo.mjs get-notepad --id <notepad_id>`
- Create notepad:
  ```bash
  node <SKILL_DIR>/scripts/maimemo.mjs create-notepad --json '{"title":"日常阅读生词","brief":"阅读摘录","tags":["阅读"],"status":"UNPUBLISHED","content":"#Chapter 1\nubiquitous\nephemeral"}'
  ```
- **Safely append words (ALWAYS prefer this over `update-notepad` when adding words)**:
  ```bash
  node <SKILL_DIR>/scripts/maimemo.mjs append-words --id <notepad_id> --words "ubiquitous,ephemeral" --chapter "2026-12"
  ```
- Update notepad (unspecified fields are preserved automatically):
  `node <SKILL_DIR>/scripts/maimemo.mjs update-notepad --id <notepad_id> --title "新标题"`
- Delete notepad (confirm with user first):
  `node <SKILL_DIR>/scripts/maimemo.mjs delete-notepad --id <notepad_id>`

### Interpretations, Phrases & Notes (释义 / 例句 / 助记)
All list/create commands accept `--spelling <word>` directly (auto-resolves `voc_id`) or `--voc-id <id>`:
- Interpretations:
  - `list-interpretations --spelling apple`
  - `create-interpretation --spelling apple --interpretation "n. 苹果" --tags "日常" --status UNPUBLISHED`
  - `update-interpretation --id <id> --interpretation "n. 苹果；苹果树" --tags "日常" --status UNPUBLISHED`
  - `delete-interpretation --id <id>`
- Phrases (例句):
  - `list-phrases --spelling ubiquitous`
  - `create-phrase --spelling ubiquitous --phrase "Smartphones have become ubiquitous." --interpretation "智能手机已变得无处不在。" --tags "日常" --origin "AI"`
  - `update-phrase --id <id> --phrase "..." --interpretation "..." --tags "日常" --origin "AI"`
  - `delete-phrase --id <id>`
- Notes (助记):
  - `list-notes --spelling ubiquitous`
  - `create-note --spelling ubiquitous --type "词根词缀" --note "ubique(处处) + -ous(形容词后缀) -> 无处不在的"`
  - `update-note --id <id> --type "词根词缀" --note "..."`
  - `delete-note --id <id>`

### Study Data (学习数据 - 公测)
Requires Auto Sync enabled in the MaiMemo App:
- Today's study progress:
  `node <SKILL_DIR>/scripts/maimemo.mjs study-progress`
- Today's study items (`--finished false` for remaining words, `--new true` for new words):
  `node <SKILL_DIR>/scripts/maimemo.mjs today-items --finished false --limit 50`
- Query study records or count (Beijing time ISO 8601, e.g. `+08:00`):
  `node <SKILL_DIR>/scripts/maimemo.mjs study-records --end "2026-12-15T23:59:59+08:00" --as-count true`
  `node <SKILL_DIR>/scripts/maimemo.mjs study-records --tags STICKING --limit 50`
- Add words directly to study plan (`--advance true` also schedules immediate review):
  `node <SKILL_DIR>/scripts/maimemo.mjs add-study-words --spellings "ubiquitous,ephemeral" --advance false`
- Advance already-planned words to immediate review (requires level 10+):
  `node <SKILL_DIR>/scripts/maimemo.mjs advance-study --spellings "ubiquitous"`

## Important Constraints
- **Rate limits**: 20 req / 10s, 40 req / 60s, 2000 req / 5h; max 600 created items (interpretations + phrases + notes) per day. Batch queries and word additions whenever possible.
- **Notepad format**: Chapter mode starts with `#章节名` followed by one word per line; text mode omits `#` (prefix `//` to lemmatize).
- **Destructive calls**: Always confirm before deleting a notepad, interpretation, phrase, or note unless explicitly instructed.
