// Reads the session files other coding agents keep on this machine. Pure: the caller hands in
// the lines it read from the head and the tail of a file.

export type AgentName = "claude" | "codex" | "cursor" | "grok";

export const AGENT_LABEL: Record<AgentName, string> = {
  claude: "Claude Code",
  codex: "Codex",
  cursor: "Cursor",
  grok: "Grok",
};

export interface Turn {
  readonly role: "user" | "assistant";
  readonly text: string;
  /** ISO time when the file records one. */
  readonly at: string | null;
}

/** What one line of a session file tells. */
interface LineFacts {
  readonly cwd?: string;
  readonly title?: string;
  readonly id?: string;
  /** Run by a script or by T3 itself rather than by the user: not the user's own work. */
  readonly automated?: true;
  readonly turn?: Turn;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const str = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);

/** Text blocks of a message's content, or `null` when it carries a tool result instead. */
const blocksText = (content: unknown, types: ReadonlyArray<string>): string | null => {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return null;
  const parts: Array<string> = [];
  for (const block of content) {
    if (!isRecord(block)) continue;
    if (block["type"] === "tool_result") return null;
    const value = str(block["text"]);
    if (types.includes(String(block["type"])) && value !== undefined) parts.push(value);
  }
  return parts.length === 0 ? null : parts.join("\n");
};

/** A user's own words: not system text the agent wrapped in tags, and not empty. */
const askOf = (raw: string | null): string | null => {
  if (raw === null) return null;
  const cleaned = raw
    .replace(/<timestamp>[\s\S]*?<\/timestamp>/g, "")
    .replace(/<\/?user_query>/g, "")
    .trim();
  if (cleaned === "" || cleaned.startsWith("<") || cleaned.startsWith("# AGENTS.md")) return null;
  return cleaned;
};

const turn = (role: Turn["role"], value: string | null, at: unknown): LineFacts =>
  value === null || value.trim() === ""
    ? {}
    : { turn: { role, text: value.trim(), at: str(at) ?? null } };

const claudeLine = (line: Record<string, unknown>): LineFacts => {
  const entrypoint = str(line["entrypoint"]);
  const cwd = str(line["cwd"]);
  const base: LineFacts = {
    ...(cwd === undefined ? {} : { cwd }),
    ...(entrypoint === "t3-code" || entrypoint === "sdk-cli" ? { automated: true as const } : {}),
  };
  const title = str(line["customTitle"]);
  if (line["type"] === "custom-title" && title !== undefined) return { ...base, title };
  // A compacted session starts again from a summary written as a user turn.
  if (
    line["isSidechain"] === true ||
    line["isMeta"] === true ||
    line["isCompactSummary"] === true
  ) {
    return base;
  }
  const message = isRecord(line["message"]) ? line["message"] : null;
  if (message === null) return base;
  if (line["type"] === "user") {
    return {
      ...base,
      ...turn("user", askOf(blocksText(message["content"], ["text"])), line["timestamp"]),
    };
  }
  if (line["type"] === "assistant") {
    return {
      ...base,
      ...turn("assistant", blocksText(message["content"], ["text"]), line["timestamp"]),
    };
  }
  return base;
};

const codexLine = (line: Record<string, unknown>): LineFacts => {
  const payload = isRecord(line["payload"]) ? line["payload"] : null;
  if (payload === null) return {};
  const cwd = str(payload["cwd"]);
  if (line["type"] === "session_meta") {
    const originator = str(payload["originator"]);
    const source = payload["source"];
    const id = str(payload["id"]);
    return {
      ...(cwd === undefined ? {} : { cwd }),
      ...(id === undefined ? {} : { id }),
      ...(originator === "codex_exec" ||
      originator === "T3 Code" ||
      (isRecord(source) && "subagent" in source)
        ? { automated: true as const }
        : {}),
    };
  }
  if (line["type"] === "turn_context") return cwd === undefined ? {} : { cwd };
  if (line["type"] !== "response_item" || payload["type"] !== "message") return {};
  if (payload["role"] === "user") {
    return turn("user", askOf(blocksText(payload["content"], ["input_text"])), line["timestamp"]);
  }
  if (payload["role"] === "assistant") {
    return turn("assistant", blocksText(payload["content"], ["output_text"]), line["timestamp"]);
  }
  return {};
};

// Cursor and Grok keep the same transcript shape, with no times and no folder in it.
const transcriptLine = (line: Record<string, unknown>): LineFacts => {
  const message = isRecord(line["message"]) ? line["message"] : null;
  if (message === null) return {};
  if (line["role"] === "user") {
    return turn("user", askOf(blocksText(message["content"], ["text"])), null);
  }
  if (line["role"] === "assistant") {
    return turn("assistant", blocksText(message["content"], ["text"]), null);
  }
  return {};
};

const LINE_READERS: Record<AgentName, (line: Record<string, unknown>) => LineFacts> = {
  claude: claudeLine,
  codex: codexLine,
  cursor: transcriptLine,
  grok: transcriptLine,
};

/** Parses JSON lines, skipping any that do not parse (a cut first or last line, mostly). */
export const jsonLines = (chunk: string): ReadonlyArray<Record<string, unknown>> => {
  const lines: Array<Record<string, unknown>> = [];
  for (const raw of chunk.split("\n")) {
    if (raw.trim() === "") continue;
    try {
      const value: unknown = JSON.parse(raw);
      if (isRecord(value)) lines.push(value);
    } catch {
      // A line cut by the head or tail window.
    }
  }
  return lines;
};

export interface SessionFacts {
  readonly cwd: string | null;
  readonly title: string | null;
  readonly id: string | null;
  readonly automated: boolean;
  readonly firstAsk: string | null;
  readonly lastAsk: string | null;
  /** The last turns, oldest first. */
  readonly tail: ReadonlyArray<Turn>;
}

/** Facts from a file's head and tail lines; for a small file both are the whole file. */
export const sessionFacts = (
  agent: AgentName,
  head: ReadonlyArray<Record<string, unknown>>,
  tail: ReadonlyArray<Record<string, unknown>>,
  keepTurns: number,
): SessionFacts => {
  const read = LINE_READERS[agent];
  let cwd: string | null = null;
  let title: string | null = null;
  let id: string | null = null;
  let automated = false;
  let firstAsk: string | null = null;
  for (const line of head) {
    const facts = read(line);
    cwd ??= facts.cwd ?? null;
    id ??= facts.id ?? null;
    if (facts.title !== undefined) title = facts.title;
    if (facts.automated) automated = true;
    if (firstAsk === null && facts.turn?.role === "user") firstAsk = facts.turn.text;
  }
  const turns: Array<Turn> = [];
  let lastAsk: string | null = null;
  for (const line of tail) {
    const facts = read(line);
    if (facts.title !== undefined) title = facts.title;
    if (facts.cwd !== undefined) cwd = facts.cwd;
    if (facts.turn === undefined) continue;
    turns.push(facts.turn);
    if (facts.turn.role === "user") lastAsk = facts.turn.text;
  }
  return {
    cwd,
    title,
    id,
    automated,
    firstAsk,
    lastAsk,
    tail: turns.slice(-keepTurns),
  };
};

/** One line, cut to `max` characters, for lists. */
export const oneLine = (value: string, max: number): string => {
  const flat = value.replace(/\s+/g, " ").trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`;
};

/** A turn's text cut to `max` characters, keeping its line breaks. */
export const clip = (value: string, max: number): string =>
  value.length <= max ? value : `${value.slice(0, max - 1)}…`;
