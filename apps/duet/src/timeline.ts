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
