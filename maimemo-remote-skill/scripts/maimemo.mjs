#!/usr/bin/env node
/**
 * MaiMemo (墨墨背单词) OpenAPI CLI Helper for Antigravity Remote Agents
 * Zero-dependency Node.js + curl client.
 *
 * Authentication:
 *  - Preferred in Remote Agents: configure a Network Secret for host `open.maimemo.com`
 *    with type `Bearer token` (Antigravity's proxy injects Authorization automatically).
 *  - Fallback / local use: set environment variable `MAIMEMO_TOKEN`.
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

const BASE_URL = (process.env.MAIMEMO_BASE_URL || "https://open.maimemo.com/open").replace(/\/+$/, "");
const TOKEN = (process.env.MAIMEMO_TOKEN || "").trim();
const CURL_BIN = process.platform === "win32" ? "curl.exe" : "curl";

function parseArgs(argv) {
  const command = argv[0];
  const flags = {};
  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith("--")) {
      const eqIdx = arg.indexOf("=");
      if (eqIdx !== -1) {
        flags[arg.slice(2, eqIdx)] = arg.slice(eqIdx + 1);
      } else {
        const key = arg.slice(2);
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith("--")) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = "true";
        }
      }
    }
  }

  let payload = {};
  if (flags["json-file"]) {
    payload = JSON.parse(fs.readFileSync(flags["json-file"], "utf8"));
  } else if (flags.json) {
    payload = JSON.parse(flags.json);
  }

  return { command, flags: { ...payload, ...flags } };
}

function toList(val) {
  if (val === undefined || val === null || val === "") return undefined;
  if (Array.isArray(val)) return val.map((v) => String(v).trim()).filter(Boolean);
  const str = String(val).trim();
  if (str.startsWith("[")) {
    try {
      const arr = JSON.parse(str);
      if (Array.isArray(arr)) return arr.map((v) => String(v).trim()).filter(Boolean);
    } catch {
      // fall through to comma split
    }
  }
  return str.split(/[,，\n]/).map((s) => s.trim()).filter(Boolean);
}

function toBool(val) {
  if (val === undefined || val === null) return undefined;
  if (typeof val === "boolean") return val;
  const s = String(val).trim().toLowerCase();
  if (s === "true" || s === "1" || s === "yes") return true;
  if (s === "false" || s === "0" || s === "no") return false;
  return undefined;
}

function toInt(val) {
  if (val === undefined || val === null || val === "") return undefined;
  const n = Number.parseInt(String(val), 10);
  return Number.isNaN(n) ? undefined : n;
}

function apiRequest(method, apiPath, { query, body } = {}) {
  let url = `${BASE_URL}${apiPath}`;
  if (query) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined || value === null) continue;
      if (Array.isArray(value)) {
        for (const item of value) {
          if (item !== undefined && item !== null) params.append(key, String(item));
        }
      } else {
        params.append(key, String(value));
      }
    }
    const qs = params.toString();
    if (qs) url += `?${qs}`;
  }

  const curlArgs = [
    "--silent",
    "--show-error",
    "--request",
    method,
    "--header",
    "Accept: application/json",
    "--write-out",
    "\n__HTTP_STATUS__:%{http_code}",
  ];

  let tmpBodyPath = null;
  let stdinConfig = undefined;

  if (TOKEN) {
    // Pass Authorization via curl stdin config so token never appears in process arguments
    const authValue = /^Bearer\s+/i.test(TOKEN) ? TOKEN : `Bearer ${TOKEN}`;
    const escaped = authValue.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    curlArgs.push("--config", "-");
    stdinConfig = `header = "Authorization: ${escaped}"\n`;
  }

  try {
    if (body !== undefined) {
      tmpBodyPath = path.join(os.tmpdir(), `maimemo-req-${crypto.randomUUID()}.json`);
      fs.writeFileSync(tmpBodyPath, JSON.stringify(body), "utf8");
      curlArgs.push("--header", "Content-Type: application/json");
      curlArgs.push("--data-binary", `@${tmpBodyPath}`);
    }

    curlArgs.push(url);

    const output = execFileSync(CURL_BIN, curlArgs, {
      input: stdinConfig,
      encoding: "utf8",
      maxBuffer: 20 * 1024 * 1024,
    });

    const marker = "\n__HTTP_STATUS__:";
    const idx = output.lastIndexOf(marker);
    const rawBody = idx !== -1 ? output.slice(0, idx) : output;
    const statusCode = idx !== -1 ? Number.parseInt(output.slice(idx + marker.length).trim(), 10) : 0;

    let parsed;
    try {
      parsed = rawBody ? JSON.parse(rawBody) : {};
    } catch {
      if (statusCode < 200 || statusCode >= 300) {
        throw new Error(`HTTP ${statusCode}: ${rawBody}`);
      }
      return { raw: rawBody };
    }

    if (statusCode === 401 || statusCode === 403) {
      throw new Error(
        `Authentication failed (HTTP ${statusCode}). Configure a Network Secret for host "open.maimemo.com" (Bearer token) or set MAIMEMO_TOKEN in Settings > Environment. Details: ${rawBody}`
      );
    }

    if (statusCode < 200 || statusCode >= 300 || parsed?.success === false) {
      const errs = Array.isArray(parsed?.errors) && parsed.errors.length > 0
        ? JSON.stringify(parsed.errors)
        : rawBody;
      throw new Error(`MaiMemo API error (HTTP ${statusCode}): ${errs}`);
    }

    return parsed?.data !== undefined ? parsed.data : parsed;
  } finally {
    if (tmpBodyPath) {
      try {
        fs.unlinkSync(tmpBodyPath);
      } catch {
        // ignore cleanup errors
      }
    }
  }
}

function resolveVocId(flags) {
  const vocId = flags["voc-id"] || flags.voc_id;
  if (vocId) return vocId;
  const spelling = flags.spelling;
  if (!spelling) throw new Error("Provide either --spelling or --voc-id.");
  const data = apiRequest("GET", "/api/v1/memo/vocabulary", {
    query: { spelling: String(spelling).trim() },
  });
  const id = data?.voc?.id;
  if (!id) throw new Error(`Word not found in MaiMemo dictionary: ${spelling}`);
  return id;
}

function resolveVocIds(flags) {
  const ids = [...(toList(flags["voc-ids"] ?? flags.voc_ids) || [])];
  const spellings = toList(flags.spellings) || [];
  const missing = [];
  if (spellings.length > 0) {
    const unique = [...new Set(spellings)];
    const data = apiRequest("POST", "/api/v1/memo/vocabulary/query", {
      body: { spellings: unique },
    });
    const found = Array.isArray(data?.voc) ? data.voc : [];
    const map = new Map(found.map((v) => [v.spelling.toLowerCase(), v.id]));
    for (const w of unique) {
      const id = map.get(w.toLowerCase());
      if (id) ids.push(id);
      else missing.push(w);
    }
  }
  return { ids: [...new Set(ids)], missing };
}

function appendWordsToContent(existingContent, words, chapter) {
  const trimmed = (existingContent || "").replace(/\s+$/, "");
  const block = words.join("\n");
  if (!chapter) return trimmed ? `${trimmed}\n${block}` : block;

  const header = `#${String(chapter).replace(/^#+/, "").trim()}`;
  if (!trimmed) return `${header}\n${block}`;

  const lines = trimmed.split(/\r?\n/);
  const idx = lines.findIndex((l) => l.trim() === header);
  if (idx === -1) return `${trimmed}\n${header}\n${block}`;

  let insertAt = lines.length;
  for (let i = idx + 1; i < lines.length; i++) {
    if (lines[i].trim().startsWith("#")) {
      insertAt = i;
      break;
    }
  }
  lines.splice(insertAt, 0, ...words);
  return lines.join("\n");
}

function run(command, flags) {
  switch (command) {
    case "get-vocab":
      if (!flags.spelling) throw new Error("--spelling is required");
      return apiRequest("GET", "/api/v1/memo/vocabulary", {
        query: { spelling: String(flags.spelling).trim() },
      });

    case "query-vocab": {
      const spellings = toList(flags.spellings);
      const ids = toList(flags.ids);
      const body = {};
      if (spellings?.length) body.spellings = spellings;
      else if (ids?.length) body.ids = ids;
      else throw new Error("Provide --spellings or --ids.");
      return apiRequest("POST", "/api/v1/memo/vocabulary/query", { body });
    }

    case "list-notepads":
      return apiRequest("GET", "/api/v1/memo/notepads", {
        query: {
          limit: toInt(flags.limit) ?? 20,
          offset: toInt(flags.offset) ?? 0,
          ids: toList(flags.ids),
        },
      });

    case "get-notepad":
      if (!flags.id) throw new Error("--id is required");
      return apiRequest("GET", `/api/v1/memo/notepads/${encodeURIComponent(flags.id)}`);

    case "create-notepad":
      if (!flags.title || flags.content === undefined) {
        throw new Error("--title and --content are required");
      }
      return apiRequest("POST", "/api/v1/memo/notepads", {
        body: {
          notepad: {
            status: flags.status || "UNPUBLISHED",
            content: String(flags.content),
            title: String(flags.title),
            brief: flags.brief !== undefined ? String(flags.brief) : "",
            tags: toList(flags.tags) || [],
          },
        },
      });

    case "update-notepad": {
      if (!flags.id) throw new Error("--id is required");
      let existing = {};
      if (
        flags.title === undefined ||
        flags.content === undefined ||
        flags.brief === undefined ||
        flags.tags === undefined ||
        flags.status === undefined
      ) {
        existing = apiRequest("GET", `/api/v1/memo/notepads/${encodeURIComponent(flags.id)}`)?.notepad || {};
      }
      return apiRequest("POST", `/api/v1/memo/notepads/${encodeURIComponent(flags.id)}`, {
        body: {
          id: flags.id,
          notepad: {
            status: flags.status ?? existing.status ?? "UNPUBLISHED",
            content: flags.content !== undefined ? String(flags.content) : (existing.content ?? ""),
            title: flags.title !== undefined ? String(flags.title) : (existing.title ?? ""),
            brief: flags.brief !== undefined ? String(flags.brief) : (existing.brief ?? ""),
            tags: flags.tags !== undefined ? (toList(flags.tags) || []) : (existing.tags ?? []),
          },
        },
      });
    }

    case "append-words": {
      if (!flags.id) throw new Error("--id is required");
      const incoming = [...new Set(toList(flags.words) || [])];
      if (incoming.length === 0) throw new Error("--words must contain at least one word");
      const np = apiRequest("GET", `/api/v1/memo/notepads/${encodeURIComponent(flags.id)}`)?.notepad;
      if (!np) throw new Error(`Notepad not found: ${flags.id}`);

      const existingSet = new Set();
      if (Array.isArray(np.list)) {
        for (const item of np.list) {
          if (item?.type === "WORD" && item?.data?.word) {
            existingSet.add(String(item.data.word).trim().toLowerCase());
          }
        }
      }
      for (const line of String(np.content || "").split(/\r?\n/)) {
        const clean = line.trim();
        if (clean && !clean.startsWith("#")) existingSet.add(clean.toLowerCase());
      }

      const toAdd = [];
      const skipped = [];
      for (const word of incoming) {
        if (existingSet.has(word.toLowerCase())) skipped.push(word);
        else {
          toAdd.push(word);
          existingSet.add(word.toLowerCase());
        }
      }
      if (toAdd.length === 0) {
        return { added: [], skipped_existing: skipped, message: "All words already exist; no update needed." };
      }

      const newContent = appendWordsToContent(np.content || "", toAdd, flags.chapter);
      const updated = apiRequest("POST", `/api/v1/memo/notepads/${encodeURIComponent(flags.id)}`, {
        body: {
          id: flags.id,
          notepad: {
            status: np.status || "UNPUBLISHED",
            content: newContent,
            title: np.title || "",
            brief: np.brief ?? "",
            tags: Array.isArray(np.tags) ? np.tags : [],
          },
        },
      });
      return { added: toAdd, skipped_existing: skipped, notepad: updated?.notepad || updated };
    }

    case "delete-notepad":
      if (!flags.id) throw new Error("--id is required");
      return apiRequest("DELETE", `/api/v1/memo/notepads/${encodeURIComponent(flags.id)}`);

    case "list-interpretations":
      return apiRequest("GET", "/api/v1/memo/interpretations", { query: { voc_id: resolveVocId(flags) } });

    case "create-interpretation":
      if (!flags.interpretation) throw new Error("--interpretation is required");
      return apiRequest("POST", "/api/v1/memo/interpretations", {
        body: {
          interpretation: {
            voc_id: resolveVocId(flags),
            interpretation: String(flags.interpretation),
            tags: toList(flags.tags) || [],
            status: flags.status || "UNPUBLISHED",
          },
        },
      });

    case "update-interpretation":
      if (!flags.id || !flags.interpretation) throw new Error("--id and --interpretation are required");
      return apiRequest("POST", `/api/v1/memo/interpretations/${encodeURIComponent(flags.id)}`, {
        body: {
          id: flags.id,
          interpretation: {
            interpretation: String(flags.interpretation),
            tags: toList(flags.tags) || [],
            status: flags.status || "UNPUBLISHED",
          },
        },
      });

    case "delete-interpretation":
      if (!flags.id) throw new Error("--id is required");
      return apiRequest("DELETE", `/api/v1/memo/interpretations/${encodeURIComponent(flags.id)}`);

    case "list-phrases":
      return apiRequest("GET", "/api/v1/memo/phrases", { query: { voc_id: resolveVocId(flags) } });

    case "create-phrase":
      if (!flags.phrase || !flags.interpretation) throw new Error("--phrase and --interpretation are required");
      return apiRequest("POST", "/api/v1/memo/phrases", {
        body: {
          phrase: {
            voc_id: resolveVocId(flags),
            phrase: String(flags.phrase),
            interpretation: String(flags.interpretation),
            tags: toList(flags.tags) || [],
            origin: flags.origin || "AI",
          },
        },
      });

    case "update-phrase":
      if (!flags.id || !flags.phrase || !flags.interpretation) {
        throw new Error("--id, --phrase, and --interpretation are required");
      }
      return apiRequest("POST", `/api/v1/memo/phrases/${encodeURIComponent(flags.id)}`, {
        body: {
          id: flags.id,
          phrase: {
            phrase: String(flags.phrase),
            interpretation: String(flags.interpretation),
            tags: toList(flags.tags) || [],
            origin: flags.origin || "AI",
          },
        },
      });

    case "delete-phrase":
      if (!flags.id) throw new Error("--id is required");
      return apiRequest("DELETE", `/api/v1/memo/phrases/${encodeURIComponent(flags.id)}`);

    case "list-notes":
      return apiRequest("GET", "/api/v1/memo/notes", { query: { voc_id: resolveVocId(flags) } });

    case "create-note": {
      const noteType = flags.type || flags["note-type"] || flags.note_type;
      if (!noteType || !flags.note) throw new Error("--type and --note are required");
      return apiRequest("POST", "/api/v1/memo/notes", {
        body: {
          note: {
            voc_id: resolveVocId(flags),
            note_type: String(noteType),
            note: String(flags.note),
          },
        },
      });
    }

    case "update-note": {
      const noteType = flags.type || flags["note-type"] || flags.note_type;
      if (!flags.id || !noteType || !flags.note) throw new Error("--id, --type, and --note are required");
      return apiRequest("POST", `/api/v1/memo/notes/${encodeURIComponent(flags.id)}`, {
        body: {
          id: flags.id,
          note: {
            note_type: String(noteType),
            note: String(flags.note),
          },
        },
      });
    }

    case "delete-note":
      if (!flags.id) throw new Error("--id is required");
      return apiRequest("DELETE", `/api/v1/memo/notes/${encodeURIComponent(flags.id)}`);

    case "study-progress":
      return apiRequest("POST", "/api/v1/memo/study/get_study_progress", { body: {} });

    case "today-items": {
      const body = {};
      const isFinished = toBool(flags.finished ?? flags["is-finished"] ?? flags.is_finished);
      const isNew = toBool(flags.new ?? flags["is-new"] ?? flags.is_new);
      const vocIds = toList(flags["voc-ids"] ?? flags.voc_ids);
      const spellings = toList(flags.spellings);
      const limit = toInt(flags.limit);
      if (isFinished !== undefined) body.is_finished = isFinished;
      if (isNew !== undefined) body.is_new = isNew;
      if (vocIds?.length) body.voc_ids = vocIds;
      else if (spellings?.length) body.spellings = spellings;
      if (limit !== undefined) body.limit = limit;
      return apiRequest("POST", "/api/v1/memo/study/get_today_items", { body });
    }

    case "study-records": {
      const body = {};
      const start = flags.start || flags["next-study-date-start"];
      const end = flags.end || flags["next-study-date-end"];
      if (start || end) {
        body.next_study_date = {};
        if (start) body.next_study_date.start = start;
        if (end) body.next_study_date.end = end;
      }
      const vocIds = toList(flags["voc-ids"] ?? flags.voc_ids);
      const spellings = toList(flags.spellings);
      if (vocIds?.length) body.voc_ids = vocIds;
      else if (spellings?.length) body.spellings = spellings;
      if (flags.tags) body.tags = flags.tags;
      const asCount = toBool(flags["as-count"] ?? flags.as_count);
      if (asCount !== undefined) body.as_count = asCount;
      const limit = toInt(flags.limit);
      if (limit !== undefined) body.limit = limit;
      return apiRequest("POST", "/api/v1/memo/study/query_study_records", { body });
    }

    case "add-study-words": {
      const { ids, missing } = resolveVocIds(flags);
      if (ids.length === 0) {
        throw new Error(missing.length ? `Words not found: ${missing.join(", ")}` : "Provide --spellings or --voc-ids.");
      }
      const res = apiRequest("POST", "/api/v1/memo/study/add_words", {
        body: {
          words: ids.map((id) => ({ id })),
          advance: Boolean(toBool(flags.advance)),
        },
      });
      return { ...res, resolved_count: ids.length, not_found_spellings: missing };
    }

    case "advance-study": {
      const { ids, missing } = resolveVocIds(flags);
      if (ids.length === 0) {
        throw new Error(missing.length ? `Words not found: ${missing.join(", ")}` : "Provide --spellings or --voc-ids.");
      }
      const res = apiRequest("POST", "/api/v1/memo/study/advance_study", {
        body: { voc_ids: ids },
      });
      return { ...res, resolved_count: ids.length, not_found_spellings: missing };
    }

    default:
      throw new Error(
        `Unknown or missing command: ${command || "(none)"}. Available commands: get-vocab, query-vocab, list-notepads, get-notepad, create-notepad, update-notepad, append-words, delete-notepad, list-interpretations, create-interpretation, update-interpretation, delete-interpretation, list-phrases, create-phrase, update-phrase, delete-phrase, list-notes, create-note, update-note, delete-note, study-progress, today-items, study-records, add-study-words, advance-study.`
      );
  }
}

try {
  const { command, flags } = parseArgs(process.argv.slice(2));
  const result = run(command, flags);
  console.log(JSON.stringify(result, null, 2));
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}
