// Turns the main session's messages and the sub-session list into what a channel shows.
// Everything here is derived: the server sends plain messages and tasks, nothing is stored.
import type { DuetTask } from "./api.ts";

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

export interface Channel {
  /** `null` is the main channel ("Mọi thứ"). */
  readonly projectId: string | null;
  readonly title: string;
  readonly subtitle: string;
  readonly attention: number;
}

const CHANNEL_PREFIX = /^\[Kênh ([^\]]+)\] /;

export const channelPrefix = (title: string) => `[Kênh ${title}] `;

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

  if (channel.projectId === null) return all;

  // A project channel keeps what concerns its sub-sessions: the request that launched one,
  // the launch reply, reports on them, and messages sent from inside the channel.
  const inChannel = (task: DuetTask | null) =>
    task !== null && task.projectId === channel.projectId;
  const keep = new Set<number>();
  all.forEach((item, index) => {
    if (item.channelTitle === channel.title) keep.add(index);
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
): ReadonlyArray<Channel> {
  const approvals = (list: ReadonlyArray<DuetTask>) =>
    list.filter((task) => task.approval !== null).length;
  const byProject = new Map<string, Array<DuetTask>>();
  for (const task of tasks) {
    const list = byProject.get(task.projectId) ?? [];
    list.push(task);
    byProject.set(task.projectId, list);
  }
  const projects = [...byProject.values()]
    .map((list) => list.toSorted((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)))
    .toSorted((a, b) => Date.parse(b[0]!.createdAt) - Date.parse(a[0]!.createdAt));
  return [
    {
      projectId: null,
      title: "Mọi thứ",
      subtitle: "Kênh chính · thư ký của bạn",
      attention: approvals(tasks) + mainQuestions,
    },
    ...projects.map((list) => {
      const running = list.filter((task) => task.status === "running").length;
      return {
        projectId: list[0]!.projectId,
        title: list[0]!.projectTitle,
        subtitle:
          running > 0
            ? `${running} việc đang làm`
            : `${list[0]!.title} · ${TASK_STATUS[list[0]!.status].toLowerCase()}`,
        attention: approvals(list),
      };
    }),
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
