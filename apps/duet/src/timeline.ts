// Turns the main session's messages and the sub-session list into what a channel shows.
// Everything here is derived: the server sends plain messages and tasks, nothing is stored.
import type { ChatAttachment } from "@t3tools/contracts";

import type { ChannelState, DuetTask } from "./api.ts";

/** Sent as the text of a message that is only attachments; the chat shows the files alone. */
export const ATTACHMENTS_ONLY = "(Gửi kèm tệp)";

export interface MainMessage {
  readonly id: string;
  readonly role: "user" | "assistant";
  /** Written by the user, not a wake note from the server or a sub-session. */
  readonly authored: boolean;
  readonly text: string;
  readonly attachments?: ReadonlyArray<ChatAttachment>;
  readonly at: number;
}

export type TimelineItem =
  | {
      readonly kind: "user";
      readonly id: string;
      readonly text: string;
      readonly at: number;
      readonly attachments?: ReadonlyArray<ChatAttachment>;
    }
  | {
      readonly kind: "assistant";
      readonly id: string;
      readonly text: string;
      readonly at: number;
      /** The sub-session this reply reports on. */
      readonly task: DuetTask | null;
      /**
       * Every sub-session this reply reports on (several when they finished together), each with
       * what the user had asked when it was launched.
       */
      readonly reports: ReadonlyArray<{
        readonly task: DuetTask;
        readonly askedFor: string | null;
      }>;
      /** Sub-sessions this reply launched. */
      readonly launched: ReadonlyArray<DuetTask>;
    };

export const MAIN_CHANNEL_ID = "main";

export interface Channel {
  /** `MAIN_CHANNEL_ID` for "Mọi thứ", `project:<id>` or `topic:<name>` otherwise. */
  readonly id: string;
  /** Set for a project channel; `null` for the main channel and topic channels. */
  readonly projectId: string | null;
  readonly projectTitle: string | null;
  readonly title: string;
  /** `<glyph>:<tone>` the user picked, or "" for the default mark. */
  readonly icon: string;
  readonly purpose: string;
  /** Titles the channel had before; their messages still belong to it. */
  readonly aliases: ReadonlyArray<string>;
  readonly subtitle: string;
  readonly attention: number;
  /** Sub-sessions of this channel working now. */
  readonly running: number;
}

const CHANNEL_PREFIX = /^\[Kênh ([^\]·]+?)(?: · [^\]]*)?\] /;

export const channelPrefix = (channel: Channel) => {
  const parts = [channel.title];
  if (channel.projectTitle !== null && channel.projectTitle !== channel.title) {
    parts.push(`dự án ${channel.projectTitle}`);
  }
  if (channel.purpose !== "") parts.push(`mục đích: ${channel.purpose}`);
  return `[Kênh ${parts.join(" · ")}] `;
};

// What a new channel session is told about itself, sent ahead of the user's first message.
const BRIEF = /^<openduet-brief>[\s\S]*?<\/openduet-brief>\n\n/;
export const stripChannelPrefix = (text: string) =>
  text.replace(BRIEF, "").replace(CHANNEL_PREFIX, "");

// Wake notes name the sub-session as `threadId <id>` (T3's completion notice and the heartbeat's
// question relay both do); the heartbeat's re-sent ends name several.
const NOTE_THREAD = /threadId ([\w:-]+)/g;

export function buildTimeline(
  messages: ReadonlyArray<MainMessage>,
  tasks: ReadonlyArray<DuetTask>,
  /** The secretary session these messages are from: only its own sessions get cards here. */
  secretary?: string,
): ReadonlyArray<TimelineItem> {
  const byId = new Map(tasks.map((task) => [task.threadId, task]));
  // A launch, or more work sent to a session already running or done, shows its card in the reply.
  const launchedAt = tasks
    .flatMap((task) =>
      secretary !== undefined && task.parent !== secretary
        ? []
        : [
            { task, at: Date.parse(task.createdAt) },
            ...(task.followUps ?? []).map((at) => ({ task, at: Date.parse(at) })),
          ],
    )
    .toSorted((a, b) => a.at - b.at);

  // First pass over the whole conversation: who each reply is about, and what it launched.
  const all: Array<TimelineItem & { readonly channelTitle: string | null }> = [];
  let about: DuetTask | null = null;
  let replyingToChannel: string | null = null;
  // Sub-sessions from before this conversation began were launched by another secretary session.
  const firstAt = messages[0]?.at ?? Number.POSITIVE_INFINITY;
  let launchCursor = launchedAt.findIndex((entry) => entry.at >= firstAt);
  if (launchCursor < 0) launchCursor = launchedAt.length;
  const pendingLaunches: Array<DuetTask> = [];
  // The user wrote and has had no reply yet.
  let userWaiting = false;
  let lastUserText: string | null = null;
  const askedFor = new Map<string, string>();
  // Sessions whose completion notes came in since the last reply.
  let finished: Array<DuetTask> = [];
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index]!;
    while (launchCursor < launchedAt.length && launchedAt[launchCursor]!.at <= message.at) {
      pendingLaunches.push(launchedAt[launchCursor]!.task);
      launchCursor += 1;
    }
    if (message.role === "user") {
      if (message.authored) {
        about = null;
        userWaiting = true;
        lastUserText = stripChannelPrefix(message.text);
        replyingToChannel = CHANNEL_PREFIX.exec(message.text)?.[1] ?? null;
        all.push({
          kind: "user",
          id: message.id,
          text: stripChannelPrefix(message.text),
          at: message.at,
          ...(message.attachments === undefined ? {} : { attachments: message.attachments }),
          channelTitle: replyingToChannel,
        });
      } else {
        const named = [...message.text.matchAll(NOTE_THREAD)].flatMap((match) => {
          const task = byId.get(match[1]!);
          return task === undefined ? [] : [task];
        });
        about = named[0] ?? null;
        for (const task of named) if (!finished.includes(task)) finished.push(task);
      }
      continue;
    }
    // A reply shows, with the sessions it launched, once it has text.
    if (message.text.trim() === "") continue;
    const launched = [...new Set(pendingLaunches.splice(0))];
    // A report that lands while the user waits is often answered after them: the reply that
    // launches the user's work answers the user, and the report is the next one.
    // The reply carrying a session's card is never the report on it, even when the session ends
    // before the reply is written.
    const answersUser =
      (userWaiting && launched.length > 0) ||
      (about !== null && launched.some((task) => task.threadId === about?.threadId));
    userWaiting = false;
    for (const task of launched) {
      if (lastUserText !== null) askedFor.set(task.threadId, lastUserText);
    }
    const reports = (
      answersUser || about === null ? [] : finished.length > 0 ? finished : [about]
    ).map((task) => ({ task, askedFor: askedFor.get(task.threadId) ?? null }));
    if (!answersUser) finished = [];
    all.push({
      kind: "assistant",
      id: message.id,
      text: message.text,
      at: message.at,
      task: answersUser ? null : about,
      reports,
      launched,
      channelTitle: replyingToChannel,
    });
  }

  return all;
}

/** Whether this channel's secretary, in its current session or one it replaced, launched the task. */
export function launchedBy(channelId: string, task: DuetTask): boolean {
  // Mirrors channelThreadId in the server's Conductor.ts; replacements add "--<suffix>".
  const base = `openduet-ch-${channelId.replace(/[^\w-]/g, "-")}`;
  return task.parent === base || task.parent.startsWith(`${base}--`);
}

/** "Mọi thứ" first, then only the channels the user made: a project is never a channel on its own. */
export function buildChannels(
  tasks: ReadonlyArray<DuetTask>,
  mainQuestions: number,
  stored: ChannelState,
): ReadonlyArray<Channel> {
  const approvals = (list: ReadonlyArray<DuetTask>) =>
    list.filter((task) => task.approval !== null).length;
  const projectTitles = new Map(stored.projects.map((project) => [project.id, project.title]));
  const channels = stored.channels.map((channel) => {
    const own = tasks
      .filter((task) => launchedBy(channel.id, task))
      .toSorted((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    const running = own.filter((task) => task.status === "running").length;
    const latest = own[0];
    return {
      ...channel,
      projectTitle:
        channel.projectId === null ? null : (projectTitles.get(channel.projectId) ?? null),
      subtitle:
        running > 0
          ? `${running} việc đang làm`
          : channel.purpose !== ""
            ? channel.purpose
            : latest !== undefined
              ? `${latest.title} · ${TASK_STATUS[latest.status].toLowerCase()}`
              : channel.projectId === null
                ? "Chủ đề"
                : "Chưa có việc nào",
      attention: approvals(own),
      running,
      at: Math.max(Date.parse(channel.createdAt), latest ? Date.parse(latest.createdAt) : 0),
    };
  });
  return [
    {
      id: MAIN_CHANNEL_ID,
      projectId: null,
      projectTitle: null,
      title: "Mọi thứ",
      icon: "",
      purpose: "",
      aliases: [],
      subtitle: "Kênh chính · thư ký của bạn",
      attention: approvals(tasks) + mainQuestions,
      running: tasks.filter((task) => task.status === "running").length,
    },
    ...channels.toSorted((a, b) => b.at - a.at),
  ];
}

// The secretary ends a report with a "**Đề xuất:**" list of things the user can start right here
// (conductorInstructions.ts asks for exactly that shape; older reports said "Việc cho bạn").
const TODO_HEADER = /^[*_#\s]*(?:việc cho bạn|đề xuất)\s*:?[*_\s]*:?\s*$/i;
const LIST_ITEM = /^\s*(?:[-*•]|\d+[.)])\s+(.+)$/;
/** "**Đề xuất:** không có": the secretary saying nothing is left for the user. */
const EMPTY_HEADER = /^[*_#\s]*đề xuất\s*:?[*_\s]*:?\s*(?:không có|không còn gì|trống)\W*$/i;

/** Splits a report into the prose to show and the suggestion lines, shown as a checklist. */
export function splitReport(text: string): {
  readonly body: string;
  readonly todos: ReadonlyArray<string>;
  /** The reply states the whole current list, possibly empty; without it the list stands. */
  readonly declared: boolean;
} {
  const lines = text.split("\n");
  const empty = lines.findIndex((line) => EMPTY_HEADER.test(line));
  if (empty >= 0) {
    const body = lines
      .filter((_, index) => index !== empty)
      .join("\n")
      .trim();
    return { body, todos: [], declared: true };
  }
  const start = lines.findIndex((line) => TODO_HEADER.test(line));
  if (start < 0) return { body: text, todos: [], declared: false };
  const todos: Array<string> = [];
  let end = start + 1;
  for (; end < lines.length; end += 1) {
    const line = lines[end]!;
    if (line.trim() === "" && todos.length === 0) continue;
    const item = LIST_ITEM.exec(line)?.[1];
    if (item === undefined) break;
    todos.push(item.replace(/\*\*|`/g, "").trim());
  }
  if (todos.length === 0) return { body: text, todos: [], declared: false };
  const body = [...lines.slice(0, start), ...lines.slice(end)].join("\n").trim();
  return { body, todos, declared: true };
}

export interface Todo {
  /** Stable across reloads: the report's message id and the line's position in it. */
  readonly id: string;
  readonly text: string;
  readonly task: DuetTask | null;
  readonly at: number;
  /** What the suggestion is about: the reply's last paragraph, where it states what it needs. */
  readonly context: string;
}

const plainText = (text: string) =>
  text
    .replace(/[*_`#>]/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();

// A closing "Mình báo ngay khi…" is the secretary's own promise, not what it needs from the user.
const lastParagraph = (text: string) => {
  const last = plainText(
    text
      .split(/\n\s*\n/)
      .map((part) => part.trim())
      .filter((part) => part !== "")
      .at(-1) ?? "",
  );
  return /^mình\s/i.test(last) ? "" : last;
};

const firstSentence = (text: string) => {
  const plain = text
    .replace(/[*_`#>]/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  return /^.*?[.!?](?=\s|$)/.exec(plain)?.[0] ?? plain;
};

// The secretary ends each suggestion with the sub-session it is about, "(MV Tam Quốc)", so it is
// listed under that session rather than under whichever one the reply was about.
const namedTask = (text: string, tasks: ReadonlyArray<DuetTask>) => {
  const name = /\(([^()]+)\)\s*$/.exec(text)?.[1]?.trim().toLowerCase();
  if (name === undefined || name === "") return undefined;
  const matches = tasks.filter((task) => task.title.toLowerCase().includes(name));
  return matches.length === 1 ? matches[0] : undefined;
};

export const todoId = (scope: string, text: string) =>
  `${scope}:${text.toLowerCase().replace(/\s+/g, " ").trim()}`;

export function buildTodos(
  messages: ReadonlyArray<MainMessage>,
  tasks: ReadonlyArray<DuetTask>,
  secretary?: string,
): {
  /**
   * The current to-dos: the secretary restates the channel's whole list in its replies, so the
   * latest reply that states one is it. A reply without a list leaves it as it was.
   */
  readonly todos: ReadonlyArray<Todo>;
  /** Sub-sessions the secretary has reported on, so their raw failure needs no second row. */
  readonly reported: ReadonlySet<string>;
  /** First sentence of the latest report on each sub-session. */
  readonly summaries: ReadonlyMap<string, string>;
} {
  const at = new Map(messages.map((message) => [message.id, message.at]));
  const ownTasks = tasks.filter((task) => secretary === undefined || task.parent === secretary);
  let current: ReadonlyArray<Todo> = [];
  const reported = new Set<string>();
  const summaries = new Map<string, string>();
  for (const item of buildTimeline(messages, tasks, secretary)) {
    if (item.kind !== "assistant") continue;
    const report = splitReport(item.text);
    for (const { task } of item.reports) {
      reported.add(task.threadId);
      summaries.set(task.threadId, firstSentence(report.body));
    }
    if (!report.declared) continue;
    const scope = item.task?.threadId ?? "chat";
    current = report.todos.map((text) => ({
      id: todoId(scope, text),
      text,
      task: namedTask(text, ownTasks) ?? item.task,
      at: at.get(item.id) ?? 0,
      context: lastParagraph(report.body),
    }));
  }
  // A sub-session started or sent more work after the list was written makes it stale: it is
  // already doing one of those things, so nothing shows until the secretary restates the list.
  const listAt = current[0]?.at ?? 0;
  const working = (task: DuetTask) => task.status === "running" || task.status === "idle";
  const workingSince = ownTasks.some(
    (task) =>
      working(task) &&
      [task.createdAt, task.startedAt, ...(task.followUps ?? [])].some(
        (time) => time !== null && Date.parse(time) > listAt,
      ),
  );
  return {
    // A suggestion about a sub-session that is still working waits until it stops.
    todos: workingSince ? [] : current.filter((todo) => todo.task === null || !working(todo.task)),
    reported,
    summaries,
  };
}

// Only these states reach the user. Waiting on an answer or stuck is the secretary's to handle in
// the chat, so it reads as still working rather than as something to go and look at. A stopped
// sub-session was interrupted on purpose (by the user or the secretary), so it is not an error.
export const TASK_STATUS: Record<DuetTask["status"], string> = {
  running: "Đang làm",
  waiting: "Chờ bạn",
  idle: "Đang làm",
  done: "Đã xong",
  failed: "Gặp lỗi",
  stopped: "Đã dừng",
};

export const taskTone = (task: DuetTask) =>
  task.status === "done"
    ? "ok"
    : task.status === "failed"
      ? "bad"
      : task.status === "stopped"
        ? "muted"
        : "run";

export const taskLabel = (task: DuetTask) => {
  const background = task.background ?? 0;
  if (task.status !== "running" || background === 0) return TASK_STATUS[task.status];
  const agents = task.agents ?? 0;
  if (agents === 0) return `Chạy nền ${background} việc`;
  const rest = background - agents;
  return rest > 0 ? `${agents} agent đang làm, ${rest} việc nền` : `${agents} agent đang làm`;
};
