// The work the user does in other coding agents on this machine (Claude Code, Codex, Cursor, Grok),
// found by reading their session files. Only read, never written, and kept on this machine: the
// index and digests live in the server's own data folder. Agents read them when they need them,
// so nothing is pushed into a conversation.
import * as NodeOS from "node:os";

import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../config.ts";
import {
  AGENT_LABEL,
  type AgentName,
  clip,
  jsonLines,
  oneLine,
  sessionFacts,
  type Turn,
} from "./agentTranscripts.ts";

export interface AgentSession {
  /** `<agent>:<session id>`. */
  readonly id: string;
  readonly agent: AgentName;
  readonly file: string;
  readonly cwd: string;
  /** The project folder: the git checkout the session ran in, its main one for a worktree. */
  readonly root: string;
  readonly title: string;
  readonly lastAsk: string | null;
  readonly lastAt: number;
}

export interface AgentProject {
  readonly root: string;
  readonly name: string;
  readonly lastAt: number;
  readonly sessions: number;
  readonly agents: ReadonlyArray<AgentName>;
}

export class DuetAgentWork extends Context.Service<
  DuetAgentWork,
  {
    /** Recent sessions, newest first, and the projects they ran in. */
    readonly list: Effect.Effect<{
      readonly sessions: ReadonlyArray<AgentSession>;
      readonly projects: ReadonlyArray<AgentProject>;
    }>;
    /** A session's last turns, read from its file now. */
    readonly session: (id: string) => Effect.Effect<{
      readonly session: AgentSession;
      readonly turns: ReadonlyArray<Turn>;
    } | null>;
    /** The short index agents read when they need it. */
    readonly indexFile: string;
    /** Scans now and then every few minutes, for the server's life. */
    readonly start: () => Effect.Effect<void, never, import("effect/Scope").Scope>;
  }
>()("t3/duet/AgentWork/DuetAgentWork") {}

// Work older than this is not "what the user is doing".
const WINDOW = Duration.days(30);
const HEAD_BYTES = 64 * 1024;
const TAIL_BYTES = 192 * 1024;
const MAX_TAIL_BYTES = 16 * 1024 * 1024;
const DIGEST_TURNS = 10;
const DIGEST_TURN_CHARS = 1_200;
const INDEX_PROJECTS = 25;
const INDEX_SESSIONS_PER_PROJECT = 4;
const LISTED_SESSIONS = 200;

const Entry = Schema.Struct({
  file: Schema.String,
  agent: Schema.Literals(["claude", "codex", "cursor", "grok"]),
  mtime: Schema.Number,
  size: Schema.Number,
  /** Automated, outside any project, or unreadable: kept only so the file is not read again. */
  skip: Schema.Boolean,
  sessionId: Schema.String,
  cwd: Schema.String,
  root: Schema.String,
  title: Schema.String,
  lastAsk: Schema.NullOr(Schema.String),
});
type Entry = typeof Entry.Type;
const Cache = Schema.Array(Entry);
const decodeCache = Schema.decodeUnknownEffect(Schema.fromJsonString(Cache));
const encodeCache = Schema.encodeEffect(Schema.fromJsonString(Cache));

const sessionOf = (entry: Entry): AgentSession => ({
  id: `${entry.agent}:${entry.sessionId}`,
  agent: entry.agent,
  file: entry.file,
  cwd: entry.cwd,
  root: entry.root,
  title: entry.title,
  lastAsk: entry.lastAsk,
  lastAt: entry.mtime,
});

const digestName = (id: string) => `${id.replace(/[^A-Za-z0-9_-]/g, "-")}.md`;

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = NodeOS.homedir();
  const dir = path.join(config.baseDir, "duet", "agent-work");
  const digestDir = path.join(dir, "sessions");
  const cacheFile = path.join(dir, "cache.json");
  const indexFile = path.join(dir, "index.md");

  const cache = yield* Ref.make(new Map<string, Entry>());
  const roots = new Map<string, string>();
  const decoded = new Map<string, string | null>();

  // Temporary, app-internal and T3's own folders are never the user's project.
  const appData = [
    path.join(home, "Library"),
    path.join(home, "AppData"),
    NodeOS.tmpdir(),
    config.baseDir,
  ];
  const outside = (folder: string) => {
    const real = folder.replace(/[\\/]+$/, "");
    const parts = real.split(/[\\/]/);
    return (
      real === "" ||
      real === home ||
      !path.isAbsolute(real) ||
      /^\/(private\/)?(tmp|var)\//.test(`${real}/`) ||
      appData.some((prefix) => real.startsWith(prefix)) ||
      parts.includes(".t3") ||
      parts.includes("scratchpad")
    );
  };

  /** The git checkout a folder belongs to, the main one for a worktree; the folder itself if none. */
  const rootOf = Effect.fn("DuetAgentWork.rootOf")(function* (folder: string) {
    const known = roots.get(folder);
    if (known !== undefined) return known;
    let current = folder;
    let found = folder;
    while (current !== path.dirname(current) && current !== home) {
      const dotGit = path.join(current, ".git");
      const info = yield* fs.stat(dotGit).pipe(Effect.orElseSucceed(() => null));
      if (info?.type === "Directory") {
        found = current;
        break;
      }
      if (info?.type === "File") {
        const link = yield* fs.readFileString(dotGit).pipe(Effect.orElseSucceed(() => ""));
        const main = /gitdir:\s*(.+?)\/\.git\/worktrees\//.exec(link)?.[1];
        found = main ?? current;
        break;
      }
      current = path.dirname(current);
    }
    roots.set(folder, found);
    return found;
  });

  const walkFolder: (at: string, rest: ReadonlyArray<string>) => Effect.Effect<string | null> =
    Effect.fn("DuetAgentWork.walkFolder")(function* (at: string, rest: ReadonlyArray<string>) {
      if (rest.length === 0) return at;
      for (let take = rest.length; take >= 1; take--) {
        const name = rest.slice(0, take).join("-");
        for (const candidate of [name, `.${name}`]) {
          const next = path.join(at, candidate);
          const info = yield* fs.stat(next).pipe(Effect.orElseSucceed(() => null));
          if (info?.type !== "Directory") continue;
          const done = yield* walkFolder(next, rest.slice(take));
          if (done !== null) return done;
        }
      }
      return null;
    });

  /**
   * Cursor and Grok name a project's folder by its path with every `/` turned into `-`, which
   * loses dashes in names: rebuilt by walking the disk for the names that exist.
   */
  const decodeFolder = Effect.fn("DuetAgentWork.decodeFolder")(function* (encoded: string) {
    // The dash naming only reads back on paths that start at "/".
    if (path.sep !== "/") return null;
    if (decoded.has(encoded)) return decoded.get(encoded) ?? null;
    const parts = encoded.split("-").filter((part) => part !== "");
    const folder = yield* walkFolder("/", parts);
    decoded.set(encoded, folder);
    return folder;
  });

  const readText = (file: string, position: number, length: number) =>
    Effect.scoped(
      Effect.gen(function* () {
        const handle = yield* fs.open(file, { flag: "r" });
        const bytes = yield* handle.readAlloc(length, { position: BigInt(position) });
        return Option.isSome(bytes) ? new TextDecoder().decode(bytes.value) : "";
      }),
    ).pipe(Effect.orElseSucceed(() => ""));

  /**
   * Facts from a file's head and tail; the whole file once if it is small. A long run of tool
   * output can leave no user turn in the tail, so it reads further back, up to a bound.
   */
  const readFacts = Effect.fn("DuetAgentWork.readFacts")(function* (
    agent: AgentName,
    file: string,
    size: number,
    keepTurns: number,
  ) {
    if (size <= HEAD_BYTES + TAIL_BYTES) {
      const all = jsonLines(yield* readText(file, 0, size));
      return sessionFacts(agent, all, all, keepTurns);
    }
    const head = jsonLines(yield* readText(file, 0, HEAD_BYTES));
    let window = TAIL_BYTES;
    for (;;) {
      const start = Math.max(HEAD_BYTES, size - window);
      const facts = sessionFacts(
        agent,
        head,
        jsonLines(yield* readText(file, start, size - start)),
        keepTurns,
      );
      if (facts.lastAsk !== null || start === HEAD_BYTES || window >= MAX_TAIL_BYTES) return facts;
      window *= 4;
    }
  });

  /** Every session file, with the agent and the folder its path names (Cursor and Grok). */
  const sessionFiles = Effect.fn("DuetAgentWork.sessionFiles")(function* () {
    const found: Array<{ file: string; agent: AgentName; folderName?: string; id: string }> = [];
    const list = (folder: string) => fs.readDirectory(folder).pipe(Effect.orElseSucceed(() => []));
    const claude = path.join(home, ".claude", "projects");
    for (const project of yield* list(claude)) {
      for (const name of yield* list(path.join(claude, project))) {
        if (name.endsWith(".jsonl")) {
          found.push({
            file: path.join(claude, project, name),
            agent: "claude",
            id: name.slice(0, -6),
          });
        }
      }
    }
    for (const folder of [
      path.join(home, ".codex", "sessions"),
      path.join(home, ".codex", "archived_sessions"),
    ]) {
      const names = yield* fs
        .readDirectory(folder, { recursive: true })
        .pipe(Effect.orElseSucceed(() => []));
      for (const name of names) {
        if (name.endsWith(".jsonl")) {
          found.push({ file: path.join(folder, name), agent: "codex", id: "" });
        }
      }
    }
    for (const [agent, base] of [
      ["cursor", path.join(home, ".cursor", "projects")],
      ["grok", path.join(home, ".grok", "agent-host-daemon", "projects")],
    ] as const) {
      for (const project of yield* list(base)) {
        const transcripts = path.join(base, project, "agent-transcripts");
        for (const id of yield* list(transcripts)) {
          for (const file of [
            path.join(transcripts, id, `${id}.jsonl`),
            path.join(transcripts, id),
          ]) {
            if (file.endsWith(".jsonl")) {
              found.push({ file, agent, folderName: project, id: id.replace(/\.jsonl$/, "") });
            }
          }
        }
      }
    }
    return found;
  });

  /** Codex keeps its thread names apart from the sessions. */
  const codexTitles = Effect.fn("DuetAgentWork.codexTitles")(function* () {
    const titles = new Map<string, string>();
    const text = yield* fs
      .readFileString(path.join(home, ".codex", "session_index.jsonl"))
      .pipe(Effect.orElseSucceed(() => ""));
    for (const line of jsonLines(text)) {
      if (typeof line["id"] === "string" && typeof line["thread_name"] === "string") {
        titles.set(line["id"], line["thread_name"]);
      }
    }
    return titles;
  });

  const writeDigest = (session: AgentSession, turns: ReadonlyArray<Turn>) =>
    fs
      .writeFileString(
        path.join(digestDir, digestName(session.id)),
        [
          `# ${session.title}`,
          "",
          `- Agent: ${AGENT_LABEL[session.agent]} (${session.id})`,
          `- Thư mục: ${session.cwd}`,
          `- File gốc (đầy đủ, rất dài, chỉ đọc đoạn cần): ${session.file}`,
          "",
          `## ${turns.length} lượt cuối`,
          "",
          ...turns.map(
            (item) =>
              `**${item.role === "user" ? "Người dùng" : "Agent"}${item.at === null ? "" : ` · ${item.at}`}:** ${clip(item.text, DIGEST_TURN_CHARS)}\n`,
          ),
        ].join("\n"),
      )
      .pipe(Effect.ignore);

  const listNow = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const since = now - Duration.toMillis(WINDOW);
    const sessions = [...(yield* Ref.get(cache)).values()]
      .filter((entry) => !entry.skip && entry.mtime >= since)
      .map(sessionOf)
      .toSorted((a, b) => b.lastAt - a.lastAt);
    const byRoot = new Map<string, Array<AgentSession>>();
    for (const session of sessions) {
      byRoot.set(session.root, [...(byRoot.get(session.root) ?? []), session]);
    }
    const projects = [...byRoot].map(([root, list]): AgentProject => ({
      root,
      name: path.basename(root),
      lastAt: list[0]!.lastAt,
      sessions: list.length,
      agents: [...new Set(list.map((session) => session.agent))],
    }));
    return { sessions, projects, byRoot };
  });

  const writeIndex = Effect.gen(function* () {
    const { projects, byRoot } = yield* listNow;
    const lines = [
      "# Việc người dùng làm ở các agent khác (30 ngày gần đây)",
      "",
      "Mỗi dự án: thư mục, số phiên, agent. Dưới đó là các phiên mới nhất: id, tên, giờ sửa cuối, câu hỏi cuối.",
      `Chi tiết một phiên: file ${digestDir}/<id, thay ":" bằng "-">.md (vài lượt cuối).`,
      "",
    ];
    for (const project of projects.slice(0, INDEX_PROJECTS)) {
      lines.push(
        `## ${project.name} · ${project.root} · ${project.sessions} phiên · ${project.agents.map((agent) => AGENT_LABEL[agent]).join(", ")}`,
      );
      for (const session of (byRoot.get(project.root) ?? []).slice(0, INDEX_SESSIONS_PER_PROJECT)) {
        lines.push(
          `- ${session.id} · "${oneLine(session.title, 60)}" · ${DateTime.formatIso(DateTime.makeUnsafe(session.lastAt)).slice(0, 16)}Z${session.lastAsk === null ? "" : ` · hỏi cuối: "${oneLine(session.lastAsk, 90)}"`}`,
        );
      }
      lines.push("");
    }
    yield* fs.writeFileString(indexFile, lines.join("\n")).pipe(Effect.ignore);
  });

  const scan = Effect.fn("DuetAgentWork.scan")(function* () {
    const now = yield* Clock.currentTimeMillis;
    const since = now - Duration.toMillis(WINDOW);
    const titles = yield* codexTitles();
    const files = yield* sessionFiles();
    const known = yield* Ref.get(cache);
    const next = new Map<string, Entry>();
    let changed = 0;
    yield* Effect.forEach(
      files,
      (found) =>
        Effect.gen(function* () {
          const info = yield* fs.stat(found.file).pipe(Effect.orElseSucceed(() => null));
          if (info === null) return;
          const mtime = Option.getOrUndefined(info.mtime)?.getTime() ?? 0;
          if (mtime < since) return;
          const size = Number(info.size);
          const before = known.get(found.file);
          if (before !== undefined && before.mtime === mtime && before.size === size) {
            // Codex names a thread after it runs, so its title can change with no new line.
            const title =
              before.agent === "codex"
                ? (titles.get(before.sessionId) ?? before.title)
                : before.title;
            next.set(found.file, { ...before, title });
            return;
          }
          changed += 1;
          const facts = yield* readFacts(found.agent, found.file, size, DIGEST_TURNS);
          const cwd =
            found.folderName === undefined ? facts.cwd : yield* decodeFolder(found.folderName);
          const sessionId = facts.id ?? found.id;
          const usable = cwd !== null && !facts.automated && !outside(cwd) && facts.tail.length > 0;
          const root = usable ? yield* rootOf(cwd) : "";
          const title =
            (found.agent === "codex" ? titles.get(sessionId) : undefined) ??
            facts.title ??
            (facts.firstAsk === null ? path.basename(root) : oneLine(facts.firstAsk, 80));
          const entry: Entry = {
            file: found.file,
            agent: found.agent,
            mtime,
            size,
            skip: !usable || outside(root),
            sessionId,
            cwd: cwd ?? "",
            root,
            title,
            lastAsk: facts.lastAsk === null ? null : oneLine(facts.lastAsk, 300),
          };
          next.set(found.file, entry);
          if (!entry.skip) yield* writeDigest(sessionOf(entry), facts.tail);
        }),
      { concurrency: 4, discard: true },
    );
    yield* Ref.set(cache, next);
    // Digests of sessions that aged out or went away.
    const keep = new Set(
      [...next.values()]
        .filter((entry) => !entry.skip)
        .map((entry) => digestName(sessionOf(entry).id)),
    );
    for (const name of yield* fs.readDirectory(digestDir).pipe(Effect.orElseSucceed(() => []))) {
      if (!keep.has(name)) yield* fs.remove(path.join(digestDir, name)).pipe(Effect.ignore);
    }
    yield* encodeCache([...next.values()]).pipe(
      Effect.flatMap((text) => fs.writeFileString(cacheFile, text)),
      Effect.ignore,
    );
    yield* writeIndex;
    if (changed > 0) {
      yield* Effect.logInfo("openduet read other agents' sessions", {
        files: files.length,
        changed,
        listed: [...next.values()].filter((entry) => !entry.skip).length,
      });
    }
  });

  const start = Effect.fn("DuetAgentWork.start")(function* () {
    yield* fs.makeDirectory(digestDir, { recursive: true }).pipe(Effect.ignore);
    const saved = yield* fs.readFileString(cacheFile).pipe(
      Effect.flatMap(decodeCache),
      Effect.orElseSucceed((): ReadonlyArray<Entry> => []),
    );
    yield* Ref.set(cache, new Map(saved.map((entry) => [entry.file, entry])));
    yield* scan().pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("reading other agents' sessions failed", { cause }),
      ),
      Effect.repeat(Schedule.spaced(Duration.minutes(3))),
      Effect.delay(Duration.seconds(20)),
      Effect.forkScoped,
    );
  });

  const session = Effect.fn("DuetAgentWork.session")(function* (id: string) {
    const entry = [...(yield* Ref.get(cache)).values()].find(
      (candidate) => !candidate.skip && sessionOf(candidate).id === id,
    );
    if (entry === undefined) return null;
    const info = yield* fs.stat(entry.file).pipe(Effect.orElseSucceed(() => null));
    const size = info === null ? entry.size : Number(info.size);
    const facts = yield* readFacts(entry.agent, entry.file, size, DIGEST_TURNS * 2);
    return { session: sessionOf(entry), turns: facts.tail };
  });

  return {
    list: listNow.pipe(
      Effect.map(({ sessions, projects }) => ({
        sessions: sessions.slice(0, LISTED_SESSIONS),
        projects,
      })),
    ),
    session,
    indexFile,
    start,
  } satisfies DuetAgentWork["Service"];
});

export const layer = Layer.effect(DuetAgentWork, make);
