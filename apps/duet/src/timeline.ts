// Turns the main session's messages and the sub-session list into what a channel shows.
// Everything here is derived: the server sends plain messages and tasks, nothing is stored.
import type { ChannelState, DuetTask } from "./api.ts";

export interface MainMessage {
  readonly id: string;
  readonly role: "user" | "assistant";
  /** Written by the user, not a wake note from the server or a sub-session. */
  readonly authored: boolean;
  readonly text: string;
  readonly at: number;
}

export type TimelineItem =
  | { readonly kind: "user"; readonly id: string; readonly text: string }
  | {
      readonly kind: "assistant";
      readonly id: string;
      readonly text: string;
      /** The sub-session this reply reports on. */
      readonly task: DuetTask | null;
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

export const stripChannelPrefix = (text: string) => text.replace(CHANNEL_PREFIX, "");

// Wake notes name the sub-session as `threadId <id>` (T3's completion notice and the heartbeat's
// question relay both do).
const NOTE_THREAD = /threadId ([\w:-]+)/;

export function buildTimeline(
  messages: ReadonlyArray<MainMessage>,
  tasks: ReadonlyArray<DuetTask>,
  channel: Channel,
): ReadonlyArray<TimelineItem> {
  const byId = new Map(tasks.map((task) => [task.threadId, task]));
  const launchedAt = tasks
    .map((task) => ({ task, at: Date.parse(task.createdAt) }))
    .toSorted((a, b) => a.at - b.at);

  // First pass over the whole conversation: who each reply is about, and what it launched.
  const all: Array<TimelineItem & { readonly channelTitle: string | null }> = [];
  let about: DuetTask | null = null;
  let replyingToChannel: string | null = null;
  let launchCursor = 0;
  const pendingLaunches: Array<DuetTask> = [];
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index]!;
    while (launchCursor < launchedAt.length && launchedAt[launchCursor]!.at <= message.at) {
      pendingLaunches.push(launchedAt[launchCursor]!.task);
      launchCursor += 1;
    }
    if (message.role === "user") {
      if (message.authored) {
        about = null;
        replyingToChannel = CHANNEL_PREFIX.exec(message.text)?.[1] ?? null;
        all.push({
          kind: "user",
          id: message.id,
          text: stripChannelPrefix(message.text),
          channelTitle: replyingToChannel,
        });
      } else {
        const threadId = NOTE_THREAD.exec(message.text)?.[1];
        about = threadId === undefined ? null : (byId.get(threadId) ?? null);
      }
      continue;
    }
    const launched = pendingLaunches.splice(0);
    all.push({
      kind: "assistant",
      id: message.id,
      text: message.text,
      task: about,
      launched,
      channelTitle: replyingToChannel,
    });
  }

  if (channel.id === MAIN_CHANNEL_ID) return all;

  // A project channel keeps what concerns its sub-sessions: the request that launched one,
  // the launch reply, reports on them, and messages sent from inside the channel.
  const inChannel = (task: DuetTask | null) =>
    task !== null && task.projectId === channel.projectId;
  const titles = new Set([channel.title, ...channel.aliases]);
  const keep = new Set<number>();
  all.forEach((item, index) => {
    if (item.channelTitle !== null && titles.has(item.channelTitle)) keep.add(index);
    if (item.kind !== "assistant") return;
    if (inChannel(item.task)) keep.add(index);
    if (item.launched.some(inChannel)) {
      keep.add(index);
      const request = all.findLastIndex((other, at) => at < index && other.kind === "user");
      if (request >= 0) keep.add(request);
    }
  });
  return all.filter((_, index) => keep.has(index));
}

export function buildChannels(
  tasks: ReadonlyArray<DuetTask>,
  mainQuestions: number,
  stored: ChannelState,
): ReadonlyArray<Channel> {
  const approvals = (list: ReadonlyArray<DuetTask>) =>
    list.filter((task) => task.approval !== null).length;
  const byProject = new Map<string, Array<DuetTask>>();
  for (const task of tasks) {
    const list = byProject.get(task.projectId) ?? [];
    list.push(task);
    byProject.set(task.projectId, list);
  }
  const recent = (list: ReadonlyArray<DuetTask>) =>
    list.toSorted((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const projectSubtitle = (list: ReadonlyArray<DuetTask>) => {
    if (list.length === 0) return "Chưa có việc nào";
    const running = list.filter((task) => task.status === "running").length;
    if (running > 0) return `${running} việc đang làm`;
    return `${list[0]!.title} · ${TASK_STATUS[list[0]!.status].toLowerCase()}`;
  };

  const storedById = new Map(stored.channels.map((channel) => [channel.id, channel]));
  const projectTitles = new Map(stored.projects.map((project) => [project.id, project.title]));
  const channels: Array<Channel & { readonly at: number }> = [];
  const seen = new Set<string>();
  for (const [projectId, list] of byProject) {
    if (stored.hiddenProjects.includes(projectId)) continue;
    const sorted = recent(list);
    const id = `project:${projectId}`;
    const saved = storedById.get(id);
    seen.add(id);
    channels.push({
      id,
      projectId,
      projectTitle: sorted[0]!.projectTitle,
      title: saved?.title ?? sorted[0]!.projectTitle,
      icon: saved?.icon ?? "",
      purpose: saved?.purpose ?? "",
      aliases: saved?.aliases ?? [],
      subtitle: projectSubtitle(sorted),
      attention: approvals(sorted),
      at: Date.parse(sorted[0]!.createdAt),
    });
  }
  for (const channel of stored.channels) {
    if (seen.has(channel.id)) continue;
    const projectTitle =
      channel.projectId === null ? null : (projectTitles.get(channel.projectId) ?? null);
    channels.push({
      ...channel,
      projectTitle,
      subtitle:
        channel.purpose !== ""
          ? channel.purpose
          : channel.projectId === null
            ? "Chủ đề"
            : projectSubtitle([]),
      attention: 0,
      at: Date.parse(channel.createdAt),
    });
  }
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
    },
    ...channels.toSorted((a, b) => b.at - a.at),
  ];
}

// The secretary ends a report with a "**Việc cho bạn:**" list when the user has something to do
// (conductorInstructions.ts asks for exactly that shape).
const TODO_HEADER = /^[*_#\s]*việc cho bạn\s*:?[*_\s]*:?\s*$/i;
const LIST_ITEM = /^\s*(?:[-*•]|\d+[.)])\s+(.+)$/;

/** Splits a report into the prose to show and the "Việc cho bạn" lines, shown as a checklist. */
export function splitReport(text: string): {
  readonly body: string;
  readonly todos: ReadonlyArray<string>;
} {
  const lines = text.split("\n");
  const start = lines.findIndex((line) => TODO_HEADER.test(line));
  if (start < 0) return { body: text, todos: [] };
  const todos: Array<string> = [];
  let end = start + 1;
  for (; end < lines.length; end += 1) {
    const line = lines[end]!;
    if (line.trim() === "" && todos.length === 0) continue;
    const item = LIST_ITEM.exec(line)?.[1];
    if (item === undefined) break;
    todos.push(item.replace(/\*\*|`/g, "").trim());
  }
  if (todos.length === 0) return { body: text, todos: [] };
  const body = [...lines.slice(0, start), ...lines.slice(end)].join("\n").trim();
  return { body, todos };
}

export const reportTodos = (text: string) => splitReport(text).todos;

export interface Todo {
  /** Stable across reloads: the report's message id and the line's position in it. */
  readonly id: string;
  readonly text: string;
  readonly task: DuetTask | null;
  readonly channelIds: ReadonlyArray<string>;
  readonly at: number;
}

/** Which channels show each message, so a to-do lands where its report did. */
function channelsByMessage(
  messages: ReadonlyArray<MainMessage>,
  tasks: ReadonlyArray<DuetTask>,
  channels: ReadonlyArray<Channel>,
): Map<string, Array<string>> {
  const byMessage = new Map<string, Array<string>>();
  for (const channel of channels) {
    if (channel.id === MAIN_CHANNEL_ID) continue;
    for (const item of buildTimeline(messages, tasks, channel)) {
      const list = byMessage.get(item.id) ?? [];
      list.push(channel.id);
      byMessage.set(item.id, list);
    }
  }
  return byMessage;
}

const firstSentence = (text: string) => {
  const plain = text
    .replace(/[*_`#>]/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  return /^.*?[.!?](?=\s|$)/.exec(plain)?.[0] ?? plain;
};

export const todoId = (scope: string, text: string) =>
  `${scope}:${text.toLowerCase().replace(/\s+/g, " ").trim()}`;

export function buildTodos(
  messages: ReadonlyArray<MainMessage>,
  tasks: ReadonlyArray<DuetTask>,
  channels: ReadonlyArray<Channel>,
): {
  /** The current to-dos: each sub-session's latest report replaces what its earlier ones listed. */
  readonly todos: ReadonlyArray<Todo>;
  /** Sub-sessions the secretary has reported on, so their raw failure needs no second row. */
  readonly reported: ReadonlySet<string>;
  /** First sentence of the latest report on each sub-session. */
  readonly summaries: ReadonlyMap<string, string>;
  /** Channels of the latest reply, where a question the secretary is asking right now belongs. */
  readonly questionChannelIds: ReadonlyArray<string>;
} {
  const main = channels.find((channel) => channel.id === MAIN_CHANNEL_ID)!;
  const byMessage = channelsByMessage(messages, tasks, channels);
  const at = new Map(messages.map((message) => [message.id, message.at]));
  const latest = new Map<string, ReadonlyArray<Todo>>();
  const reported = new Set<string>();
  const summaries = new Map<string, string>();
  let lastReply: string | null = null;
  for (const item of buildTimeline(messages, tasks, main)) {
    if (item.kind !== "assistant") continue;
    lastReply = item.id;
    const lines = reportTodos(item.text);
    // A report on a sub-session is its whole current list, even when empty; ordinary chat
    // replies only count when they carry a list.
    const scope = item.task?.threadId ?? "chat";
    if (item.task !== null) {
      reported.add(item.task.threadId);
      summaries.set(item.task.threadId, firstSentence(splitReport(item.text).body));
    } else if (lines.length === 0) continue;
    latest.set(
      scope,
      lines.map((text) => ({
        id: todoId(scope, text),
        text,
        task: item.task,
        channelIds: byMessage.get(item.id) ?? [],
        at: at.get(item.id) ?? 0,
      })),
    );
  }
  return {
    todos: [...latest.values()].toSorted((a, b) => (b[0]?.at ?? 0) - (a[0]?.at ?? 0)).flat(),
    reported,
    summaries,
    questionChannelIds: lastReply === null ? [] : (byMessage.get(lastReply) ?? []),
  };
}

export const TASK_STATUS: Record<DuetTask["status"], string> = {
  running: "Đang làm",
  waiting: "Chờ bạn",
  done: "Xong",
  failed: "Lỗi",
  stopped: "Đã dừng",
  idle: "Chưa chạy",
};

export const taskTone = (task: DuetTask) =>
  task.stuck
    ? "wait"
    : task.status === "done"
      ? "ok"
      : task.status === "waiting"
        ? "wait"
        : task.status === "running"
          ? "run"
          : task.status === "failed"
            ? "bad"
            : "muted";

export const taskLabel = (task: DuetTask) => (task.stuck ? "Có vẻ kẹt" : TASK_STATUS[task.status]);
