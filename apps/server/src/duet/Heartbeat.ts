// openduet heartbeat (SPEC section 4): plain code, no model calls. It watches the main session and
// the sub-sessions it launched, pushes what needs the user, and notices work that went quiet.
import {
  type ChatAttachment,
  CommandId,
  MessageId,
  type ProjectId,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2Run,
  type OrchestrationV2RuntimeRequest,
  type RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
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
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import { forkParked } from "../serverActivation.ts";
import { DuetChannels } from "./Channels.ts";
import { channelThreadId, DUET_MAIN_THREAD_ID, isConductorThread } from "./Conductor.ts";
import { DuetPush, type PushMessage } from "./Push.ts";

const STUCK_AFTER = Duration.minutes(10);
// A secretary run this long without any event is hung; stopping it lets the next message start.
const CONDUCTOR_HUNG_AFTER = Duration.minutes(15);
// T3 holds a thread's queue after a provider failure until someone presses resume, and every
// message sent meanwhile joins the hold. The phone has no such button, so the heartbeat resumes
// it; a provider that keeps failing gets five tries per ten minutes, then the next window.
const RESUME_DELAY = Duration.seconds(5);
const RESUME_WINDOW = Duration.minutes(10);
const MAX_RESUMES_PER_WINDOW = 5;
// A turn cut off mid-reply (the model connection dropped) gets one automatic "continue".
const CONTINUE_DELAY = Duration.seconds(5);
const CONTINUE_PREFIX = "openduet:continue:";
const CONTINUE_TEXT =
  "[openduet] Lượt trước bị ngắt giữa chừng do lỗi kết nối tới model. Đoạn bạn đang viết lúc bị ngắt không tới người dùng: đừng cho rằng họ đã đọc bảng, danh sách hay kết quả nào không có trong chat. Làm tiếp từ chỗ dừng, rồi viết lại đầy đủ những gì cần báo, kể cả phần đã viết trước khi bị ngắt. Lệnh nào làm thay đổi trạng thái thì kiểm tra xem nó đã chạy hay đang chạy chưa trước khi chạy lại.";
// Codex lets one client write to a conversation; another app holding it is no connection error.
const HELD_ELSEWHERE = /open in another Codex client|already has an active writer/i;
const HELD_ELSEWHERE_TEXT =
  "Codex đang mở cuộc này ở một app khác (như ChatGPT/Codex trên Mac). Đóng cuộc đó ở app kia, openduet sẽ tự gửi lại tin đang chờ.";
const SWEEP_TRACKED_FOR = Duration.days(3);
// A sub-session's end reaches its secretary as a queued message, which a secretary run cut off by a
// server restart never reads. An end the secretary has not answered this long after is sent again.
const UNREPORTED_AFTER = Duration.minutes(3);
const UNREPORTED_CHECK_EVERY = Duration.minutes(5);
const DIRECT_QUIET_FOR = Duration.minutes(1);
const DIRECT_RECENT_MS = Duration.toMillis(Duration.days(1));
const BATCH_WINDOW = Duration.seconds(3);
const MAX_LISTED = 40;
const QUIET_FROM_HOUR = 22;
const QUIET_UNTIL_HOUR = 7;

const ACTIVE = new Set(["preparing", "queued", "starting", "running", "waiting"]);

/**
 * What clients name and draw an agent by: its driver, except ACP agents, which share one driver
 * and are told apart by their instance id (such as `qwen`).
 */
export const providerKey = (provider: {
  readonly driver: string;
  readonly instanceId: string;
}): string => (provider.driver === "acpRegistry" ? provider.instanceId : provider.driver);

export interface DuetTask {
  readonly threadId: ThreadId;
  /** The secretary session that launched it. */
  readonly parent: ThreadId;
  readonly title: string;
  readonly projectId: string;
  readonly projectTitle: string;
  /** Provider driver kind, such as `claudeAgent` or `codex`; clients pick the logo from it. */
  readonly provider: string;
  readonly createdAt: string;
  readonly status: "running" | "waiting" | "done" | "failed" | "stopped" | "idle";
  readonly stuck: boolean;
  /** The run going on now, so the app can offer Stop. */
  readonly runId: string | null;
  readonly sideChats: ReadonlyArray<string>;
  /** Commands its turn left running in the background; the session counts as working till they end. */
  readonly background: number;
  /** How many of those are subagents. */
  readonly agents: number;
  readonly startedAt: string | null;
  /** When the secretary sent this session more work after launching it. */
  readonly followUps: ReadonlyArray<string>;
  readonly completedAt: string | null;
  /** Why the last run failed, for the user; `null` unless the status is `failed`. */
  readonly failure: string | null;
  readonly approval: {
    readonly requestId: RuntimeRequestId;
    readonly kind: string;
    readonly detail: string | null;
  } | null;
}

const isProviderNotice = (message: {
  readonly role: string;
  readonly notification?: unknown;
  readonly creationSource?: string;
}) =>
  message.role === "user" &&
  message.notification !== undefined &&
  message.notification !== null &&
  message.creationSource === "provider";

const startedByUser = (message: { readonly role: string; readonly createdBy?: string }) =>
  message.role === "user" && message.createdBy === "user";

export interface DuetTaskMessage {
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly fromAgent: boolean;
  /** A provider's own notice (a monitor ending) rather than work someone asked for. */
  readonly notice: boolean;
  readonly text: string;
  readonly attachments: ReadonlyArray<ChatAttachment>;
  readonly createdAt: string;
  readonly streaming: boolean;
  /** Set while the message waits behind the running turn: the run that would carry it. */
  readonly queuedRunId?: string;
}

export class DuetHeartbeat extends Context.Service<
  DuetHeartbeat,
  {
    readonly start: () => Effect.Effect<void, never, Scope.Scope>;
    readonly listTasks: Effect.Effect<ReadonlyArray<DuetTask>>;
    /** A tracked sub-session's conversation; `null` for any other thread. */
    readonly taskMessages: (
      threadId: ThreadId,
    ) => Effect.Effect<ReadonlyArray<DuetTaskMessage> | null>;
    /** The run going on in a thread, so the phone can stop it. */
    readonly activeRunId: (threadId: ThreadId) => Effect.Effect<string | null>;
    /**
     * A secretary session's whole conversation and the answers given to its questions; its live
     * stream is a bounded window of the latest turns. `null` for any other thread.
     */
    readonly secretaryHistory: (threadId: ThreadId) => Effect.Effect<{
      readonly messages: ReadonlyArray<{
        readonly id: string;
        readonly role: "user" | "assistant";
        readonly authored: boolean;
        readonly text: string;
        readonly attachments: ReadonlyArray<ChatAttachment>;
        readonly createdAt: string;
      }>;
      readonly answers: ReadonlyArray<Readonly<Record<string, unknown>>>;
    } | null>;
    /**
     * Tells a new secretary session where its channel's notes are. With `remember` it also gets
     * those notes and the recent chat of the first of `carryFrom` that has any (the session just
     * replaced may itself have been a blank start); without, the notes are cleared.
     */
    readonly briefSession: (input: {
      readonly to: ThreadId;
      readonly memoryFile: string;
      readonly remember: boolean;
      readonly carryFrom: ReadonlyArray<ThreadId>;
    }) => Effect.Effect<void>;
  }
>()("t3/duet/Heartbeat/DuetHeartbeat") {}

/** What a channel's secretary is told about itself, before its first turn. */
export const channelRole = (memoryFile: string) =>
  `Bạn là thư ký của một kênh, không phải thư ký chính (threadId ${DUET_MAIN_THREAD_ID}); việc quan trọng gửi lên theo mục "Các tầng báo cáo" trong chỉ dẫn. Sổ nhớ của kênh này là file ${memoryFile}. Ghi vào đó theo mục "Sổ nhớ" trong chỉ dẫn.`;

// Enough of the old chat to pick up where it left off, small enough not to crowd the new session.
const CARRY_MESSAGES = 40;
const CARRY_MESSAGE_CHARS = 1_500;

const TrackedJson = Schema.Array(
  Schema.Struct({
    threadId: Schema.String,
    trackedAt: Schema.Number,
    // Absent in files written before channels had their own sessions: the main session.
    parent: Schema.optionalKey(Schema.String),
    followUps: Schema.optionalKey(Schema.Array(Schema.Number)),
    directToldAt: Schema.optionalKey(Schema.Number),
    sideChats: Schema.optionalKey(Schema.Array(Schema.String)),
  }),
);

const encodeTracked = Schema.encodeEffect(Schema.fromJsonString(TrackedJson));

interface Tracked {
  readonly trackedAt: number;
  /** The secretary session that launched it, which its questions and reports go back to. */
  readonly parent: ThreadId;
  /** Times the secretary sent it more work; the last one not yet reported back is pending. */
  followUps: Array<number>;
  followUpPending: boolean;
  /** The last turn the user had in the session itself that the secretary was told about. */
  directToldAt: number;
  lastActivityAt: number;
  stuckNotified: boolean;
  /** Hidden forks the user opened to ask about the session without steering it, oldest first. */
  sideChats: Array<ThreadId>;
}

/** A message the launch itself carries can update for a while; later ones are new work. */
const FOLLOW_UP_AFTER_MS = 10_000;
const MAX_FOLLOW_UPS = 20;

const isApproval = (request: OrchestrationV2RuntimeRequest) =>
  request.kind !== "user_input" &&
  request.kind !== "dynamic_tool_call" &&
  request.kind !== "auth_refresh";

const APPROVAL_LABEL: Record<string, string> = {
  command: "chạy lệnh",
  "file-read": "đọc file",
  "file-change": "sửa file",
  "mcp-elicitation": "công cụ MCP",
  permission: "quyền truy cập",
};

const clip = (text: string, max: number) => {
  const flat = text
    .replace(/\[([^\]]+)\]\([^)\s]+\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`;
};

const isQuietHour = (epochMillis: number) => {
  const hour = DateTime.getPart(
    DateTime.setZone(DateTime.makeUnsafe(epochMillis), DateTime.zoneMakeLocal()),
    "hour",
  );
  return hour >= QUIET_FROM_HOUR || hour < QUIET_UNTIL_HOUR;
};

const make = Effect.gen(function* () {
  const engine = yield* Orchestrator.OrchestratorV2;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const push = yield* DuetPush;
  const channels = yield* DuetChannels;
  const projects = yield* ProjectService.ProjectService;
  const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const trackedFile = path.join(config.baseDir, "duet", "tasks.json");
  const nowMillis = DateTime.now.pipe(Effect.map(DateTime.toEpochMillis));

  const loaded = yield* fileSystem.readFileString(trackedFile).pipe(
    Effect.flatMap(Schema.decodeEffect(Schema.fromJsonString(TrackedJson))),
    Effect.orElseSucceed(() => []),
  );
  const startedAt = yield* nowMillis;
  const tracked = new Map<ThreadId, Tracked>(
    loaded.map((entry) => [
      ThreadId.make(entry.threadId),
      {
        trackedAt: entry.trackedAt,
        parent: ThreadId.make(entry.parent ?? "openduet-main"),
        followUps: [...(entry.followUps ?? [])],
        followUpPending: false,
        directToldAt: entry.directToldAt ?? 0,
        lastActivityAt: startedAt,
        stuckNotified: false,
        sideChats: (entry.sideChats ?? []).map((id) => ThreadId.make(id)),
      },
    ]),
  );
  const saveTracked = Effect.suspend(() =>
    encodeTracked(
      [...tracked].map(([threadId, entry]) => ({
        threadId,
        trackedAt: entry.trackedAt,
        parent: entry.parent,
        followUps: entry.followUps,
        directToldAt: entry.directToldAt,
        ...(entry.sideChats.length === 0 ? {} : { sideChats: entry.sideChats }),
      })),
    ),
  ).pipe(
    Effect.flatMap((text) => fileSystem.writeFileString(trackedFile, text)),
    Effect.catchCause((cause) => Effect.logWarning("saving openduet tasks failed", { cause })),
  );

  // Close events become one notification; outside the blocking ones, quiet hours hold them back.
  const batch = yield* Ref.make<ReadonlyArray<PushMessage>>([]);
  const held = yield* Ref.make<ReadonlyArray<PushMessage>>([]);
  const flushScheduled = yield* Ref.make(false);

  const combine = (messages: ReadonlyArray<PushMessage>): PushMessage | null => {
    if (messages.length === 0) return null;
    if (messages.length === 1) return messages[0]!;
    return {
      title: `openduet: ${messages.length} cập nhật`,
      body: clip(messages.map((message) => message.body).join(" · "), 220),
      tag: "openduet-batch",
      urgency: messages.some((message) => message.urgency === "high") ? "high" : "normal",
    };
  };

  const flush = Effect.gen(function* () {
    yield* Ref.set(flushScheduled, false);
    const messages = yield* Ref.getAndSet(batch, []);
    const combined = combine(messages);
    if (combined !== null) yield* push.send(combined);
  });

  const notify = Effect.fn("DuetHeartbeat.notify")(function* (
    message: PushMessage,
    blocking: boolean,
    scope: Scope.Scope,
  ) {
    if (!blocking && isQuietHour(yield* nowMillis)) {
      yield* Ref.update(held, (all) => [...all, message]);
      return;
    }
    yield* Ref.update(batch, (all) => [...all, message]);
    if (yield* Ref.getAndSet(flushScheduled, true)) return;
    yield* flush.pipe(Effect.delay(BATCH_WINDOW), Effect.forkIn(scope));
  });

  const conductors = new Map<ThreadId, { lastActivityAt: number }>([
    [DUET_MAIN_THREAD_ID, { lastActivityAt: startedAt }],
  ]);
  const conductorState = (threadId: ThreadId, now: number) => {
    const known = conductors.get(threadId);
    if (known !== undefined) return known;
    const created = { lastActivityAt: now };
    conductors.set(threadId, created);
    return created;
  };
  const resumesAt = new Map<ThreadId, Array<number>>();
  const resumeNotified = new Set<ThreadId>();
  const interruptedByUs = new Set<string>();
  const heldElsewhereNotified = new Set<ThreadId>();

  // Reading a thread's turn items decodes all of them, tens of megabytes for a long session, and
  // the task list asks every few seconds from each open device. A failed run's message and an
  // approval's prompt never change, so each is read once.
  const readOnce = new Map<string, string | null>();
  // A subagent's thread never runs on its own, so its shell stays idle; the parent's subagent
  // record says whether it still runs. An ended one never changes, so it is read once.
  const subagentEnds = new Map<
    ThreadId,
    { status: "done" | "failed" | "stopped"; at: string | null }
  >();
  const subagentEnd = Effect.fn("Heartbeat.subagentEnd")(function* (
    threadId: ThreadId,
    parent: ThreadId,
  ) {
    const known = subagentEnds.get(threadId);
    if (known !== undefined) return known;
    const { subagents } = yield* threads
      .getThreadRecords(parent, ["subagents"])
      .pipe(Effect.orElseSucceed(() => ({ subagents: [] })));
    const record = subagents.find((candidate) => candidate.childThreadId === threadId);
    if (record === undefined) return null;
    const status =
      record.status === "completed"
        ? "done"
        : record.status === "failed"
          ? "failed"
          : record.status === "cancelled" || record.status === "interrupted"
            ? "stopped"
            : null;
    if (status === null) return { status: "running", at: null } as const;
    const ended = {
      status,
      at: record.completedAt === null ? null : DateTime.formatIso(record.completedAt),
    } as const;
    if (subagentEnds.size >= 500) subagentEnds.clear();
    subagentEnds.set(threadId, ended);
    return ended;
  });
  const remember = (key: string, value: string | null) => {
    if (readOnce.size >= 500) readOnce.clear();
    readOnce.set(key, value);
  };
  const failureOf = (threadId: ThreadId, runId: string) => {
    const key = `failure\u0000${threadId}\u0000${runId}`;
    if (readOnce.has(key)) return Effect.succeed(readOnce.get(key) ?? null);
    return threads.getThreadRecords(threadId, ["turnItems"]).pipe(
      Effect.map(({ turnItems }) => {
        const item = turnItems.findLast(
          (candidate) => candidate.type === "error" && candidate.runId === runId,
        );
        return item?.type === "error" ? item.failure.message : null;
      }),
      Effect.tap((message) => Effect.sync(() => remember(key, message))),
      Effect.orElseSucceed(() => null),
    );
  };
  const failureText = (message: string) =>
    HELD_ELSEWHERE.test(message) ? HELD_ELSEWHERE_TEXT : clip(message, 300);

  const isWatched = (threadId: ThreadId) => isConductorThread(threadId) || tracked.has(threadId);
  const nameOf = (threadId: ThreadId) =>
    isConductorThread(threadId) ? Effect.succeed("Thư ký") : titleOf(threadId);

  const resumeHeldQueue = Effect.fn("DuetHeartbeat.resumeHeldQueue")(function* (
    threadId: ThreadId,
    scope: Scope.Scope,
  ) {
    const { runs } = yield* threads.getThreadRecords(threadId, ["runs"]);
    if (!runs.some((run) => run.status === "queued" && run.queueHeld === true)) return;
    const now = yield* nowMillis;
    const recent = (resumesAt.get(threadId) ?? []).filter(
      (at) => now - at < Duration.toMillis(RESUME_WINDOW),
    );
    if (recent.length >= MAX_RESUMES_PER_WINDOW) {
      resumesAt.set(threadId, recent);
      if (resumeNotified.has(threadId)) return;
      resumeNotified.add(threadId);
      yield* notify(
        {
          title: "openduet",
          body: `${yield* nameOf(threadId)} lỗi nhiều lần liên tiếp. Tin của bạn vẫn giữ nguyên, vài phút nữa sẽ tự thử lại.`,
          tag: `held:${threadId}`,
          urgency: "high",
        },
        true,
        scope,
      );
      return;
    }
    resumesAt.set(threadId, [...recent, now]);
    yield* engine
      .dispatch({
        type: "queue.resume",
        commandId: CommandId.make(`openduet:resume:${threadId}:${now}`),
        threadId,
      })
      .pipe(
        Effect.delay(RESUME_DELAY),
        Effect.tap(() => Effect.logInfo("openduet resumed a held queue", { threadId })),
        Effect.catchCause((cause) =>
          Effect.logWarning("resuming openduet queue failed", { threadId, cause }),
        ),
        Effect.forkIn(scope),
      );
  });

  // The message id is the run's, so the server applies it once however often this runs.
  const continueCutRun = Effect.fn("DuetHeartbeat.continueCutRun")(function* (
    threadId: ThreadId,
    run: OrchestrationV2Run,
    scope: Scope.Scope,
  ) {
    const cut =
      run.status === "failed" || (run.status === "interrupted" && interruptedByUs.has(run.id));
    if (!cut) return;
    // A run that never started cut nothing off; the held-queue retry sends it again.
    if (run.status === "failed" && run.startedAt === null) {
      const failure = yield* failureOf(threadId, run.id);
      if (failure === null || !HELD_ELSEWHERE.test(failure)) return;
      if (heldElsewhereNotified.has(threadId)) return;
      heldElsewhereNotified.add(threadId);
      yield* notify(
        {
          title: "openduet",
          body: `${yield* nameOf(threadId)}: ${HELD_ELSEWHERE_TEXT}`,
          tag: `held:${threadId}`,
          urgency: "high",
        },
        true,
        scope,
      );
      return;
    }
    if (run.userMessageId.startsWith(CONTINUE_PREFIX)) {
      yield* notify(
        {
          title: "openduet",
          body: `${yield* nameOf(threadId)} bị ngắt lần nữa sau khi tự làm tiếp. Mở app nhắn một tin để thử lại.`,
          tag: `cut:${threadId}`,
          urgency: "high",
        },
        true,
        scope,
      );
      return;
    }
    const id = `${CONTINUE_PREFIX}${run.id}`;
    yield* Effect.gen(function* () {
      const { runs } = yield* threads.getThreadRecords(threadId, ["runs"]);
      // A message sent since (or T3's own restart continuation) already moves the thread on.
      if (runs.some((other) => other.ordinal > run.ordinal)) return;
      yield* engine.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(id),
        threadId,
        messageId: MessageId.make(id),
        text: CONTINUE_TEXT,
        notification: {
          source: { kind: "system" },
          outcome: "updated",
          summary: "Continue after a cut-off turn",
        },
        attachments: [],
        dispatchMode: { type: "queue_after_active" },
        createdBy: "agent",
        creationSource: "server",
      });
      yield* Effect.logInfo("openduet continued a cut-off turn", { threadId, runId: run.id });
    }).pipe(
      Effect.delay(CONTINUE_DELAY),
      Effect.catchCause((cause) =>
        Effect.logWarning("continuing an openduet turn failed", { threadId, cause }),
      ),
      Effect.forkIn(scope),
    );
  });

  const recover = Effect.fn("DuetHeartbeat.recover")(function* (
    threadId: ThreadId,
    run: OrchestrationV2Run,
    scope: Scope.Scope,
  ) {
    if (run.status === "completed") {
      resumesAt.delete(threadId);
      resumeNotified.delete(threadId);
      heldElsewhereNotified.delete(threadId);
    }
    yield* continueCutRun(threadId, run, scope);
    yield* resumeHeldQueue(threadId, scope);
  });

  const titleOf = (threadId: ThreadId) =>
    threads.getThreadShell(threadId).pipe(
      Effect.map((shell) => shell?.title ?? "phiên phụ"),
      Effect.orElseSucceed(() => "phiên phụ"),
    );

  const onMainRunEnded = Effect.fn("DuetHeartbeat.onMainRunEnded")(function* (
    conductor: ThreadId,
    run: OrchestrationV2Run,
    scope: Scope.Scope,
  ) {
    if (run.status === "failed") {
      yield* notify(
        { title: "openduet", body: "Thư ký gặp lỗi, mở app để xem.", tag: "main" },
        false,
        scope,
      );
      return;
    }
    if (run.status !== "completed") return;
    const { messages } = yield* threads.getThreadRecords(conductor, ["messages"]);
    const reply = messages.findLast(
      (message) => message.role === "assistant" && message.runId === run.id && !message.streaming,
    );
    if (reply === undefined || reply.text.trim() === "") return;
    yield* notify({ title: "openduet", body: clip(reply.text, 200), tag: "main" }, false, scope);
  });

  const onMainRequest = Effect.fn("DuetHeartbeat.onMainRequest")(function* (
    conductor: ThreadId,
    request: OrchestrationV2RuntimeRequest,
    scope: Scope.Scope,
  ) {
    const { turnItems } = yield* threads.getThreadRecords(conductor, ["turnItems"]);
    const item = turnItems.findLast(
      (candidate) => candidate.type === "user_input_request" && candidate.requestId === request.id,
    );
    const question = item?.type === "user_input_request" ? item.questions[0]?.question : undefined;
    yield* notify(
      {
        title: "openduet cần bạn chọn",
        body: clip(question ?? "Có câu hỏi đang chờ bạn.", 200),
        tag: `ask:${request.id}`,
        urgency: "high",
      },
      true,
      scope,
    );
  });

  const onSubSessionRequest = Effect.fn("DuetHeartbeat.onSubSessionRequest")(function* (
    threadId: ThreadId,
    parent: ThreadId,
    request: OrchestrationV2RuntimeRequest,
    scope: Scope.Scope,
  ) {
    const title = yield* titleOf(threadId);
    if (isApproval(request)) {
      yield* notify(
        {
          title: "Cần duyệt",
          body: `${title}: xin ${APPROVAL_LABEL[request.kind] ?? request.kind}`,
          tag: `approve:${request.id}`,
          urgency: "high",
        },
        true,
        scope,
      );
      return;
    }
    if (request.kind !== "user_input") return;
    // The main session can answer a sub-session's question (not approvals), or ask the user.
    const key = `${threadId}:${request.id}`;
    yield* engine.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make(`openduet:sub-question:${key}`),
      threadId: parent,
      messageId: MessageId.make(`openduet:sub-question:${key}`),
      text: `Phiên phụ "${title}" đang hỏi. Đọc bằng t3_pending_request action read, threadId ${threadId}, requestId ${request.id}. Nếu câu trả lời đã rõ từ đề bài hoặc ý người dùng thì trả lời bằng action respond; nếu không, hỏi người dùng bằng câu hỏi có lựa chọn rồi trả lời giúp. Trả lời bằng respond là đủ: câu trả lời tự tới phiên, đừng gửi thêm tin nhắc lại.`,
      notification: {
        source: { kind: "system" },
        outcome: "updated",
        summary: "Sub-session question",
      },
      attachments: [],
      dispatchMode: { type: "queue_after_active" },
      createdBy: "agent",
      creationSource: "server",
    });
  });

  const reportFollowUp = Effect.fn("DuetHeartbeat.reportFollowUp")(function* (
    threadId: ThreadId,
    parent: ThreadId,
    run: OrchestrationV2Run,
    _scope: Scope.Scope,
  ) {
    const title = yield* titleOf(threadId);
    const outcome = run.status === "completed" ? "đã xong" : "gặp lỗi";
    const id = `openduet:follow-up-done:${run.id}`;
    yield* engine.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make(id),
      threadId: parent,
      messageId: MessageId.make(id),
      text: `Phiên phụ "${title}" ${outcome} phần việc bạn giao thêm (threadId ${threadId}). Đọc kết quả bằng t3_thread_read rồi báo người dùng theo mục "Khi phiên phụ xong".`,
      notification: {
        source: { kind: "system" },
        outcome: "updated",
        summary: "Follow-up finished",
      },
      attachments: [],
      dispatchMode: { type: "queue_after_active" },
      createdBy: "agent",
      creationSource: "server",
    });
  });

  const handle = Effect.fn("DuetHeartbeat.handle")(function* (
    event: OrchestrationV2DomainEvent,
    scope: Scope.Scope,
  ) {
    const now = yield* nowMillis;
    if (
      event.type === "message.updated" &&
      event.payload.senderThreadId !== undefined &&
      event.payload.senderThreadId !== null &&
      isConductorThread(event.payload.senderThreadId) &&
      !isConductorThread(event.threadId) &&
      !tracked.has(event.threadId)
    ) {
      tracked.set(event.threadId, {
        trackedAt: now,
        parent: event.payload.senderThreadId,
        followUps: [],
        followUpPending: false,
        directToldAt: 0,
        lastActivityAt: now,
        stuckNotified: false,
        sideChats: [],
      });
      yield* saveTracked;
      return;
    }
    // A side chat is the user's own aside: it is listed with its session and never reported.
    if (event.type === "thread.created" && event.payload.lineage.sideChat === true) {
      const parentId = event.payload.lineage.parentThreadId;
      const owner = parentId === null ? undefined : tracked.get(parentId);
      if (owner !== undefined && !owner.sideChats.includes(event.threadId)) {
        owner.sideChats.push(event.threadId);
        yield* saveTracked;
      }
      return;
    }
    if (isConductorThread(event.threadId)) {
      conductorState(event.threadId, now).lastActivityAt = now;
      if (event.type === "run.updated") {
        yield* onMainRunEnded(event.threadId, event.payload, scope);
        yield* recover(event.threadId, event.payload, scope);
      }
      if (event.type === "runtime-request.updated" && event.payload.status === "pending") {
        yield* onMainRequest(event.threadId, event.payload, scope);
      }
      return;
    }
    const task = tracked.get(event.threadId);
    if (task === undefined) return;
    task.lastActivityAt = now;
    task.stuckNotified = false;
    // The secretary sending a launched session more work: T3 only reports the launch back, so the
    // follow-up's end is reported here.
    if (
      event.type === "message.updated" &&
      event.payload.senderThreadId === task.parent &&
      event.payload.role === "user"
    ) {
      const at = DateTime.toEpochMillis(event.payload.createdAt);
      if (at - task.trackedAt > FOLLOW_UP_AFTER_MS && !task.followUps.includes(at)) {
        task.followUps = [...task.followUps, at].slice(-MAX_FOLLOW_UPS);
        task.followUpPending = true;
        yield* saveTracked;
      }
    }
    if (event.type === "run.updated") {
      yield* recover(event.threadId, event.payload, scope);
      const lastFollowUp = task.followUps.at(-1) ?? 0;
      if (
        task.followUpPending &&
        (event.payload.status === "completed" || event.payload.status === "failed")
      ) {
        // An earlier run ending (the follow-up queued behind it) leaves the follow-up pending.
        if (DateTime.toEpochMillis(event.payload.requestedAt) + 2000 < lastFollowUp) return;
        task.followUpPending = false;
        yield* reportFollowUp(event.threadId, task.parent, event.payload, scope);
      }
    }
    if (event.type === "runtime-request.updated" && event.payload.status === "pending") {
      yield* onSubSessionRequest(event.threadId, task.parent, event.payload, scope);
    }
  });

  const tellDirectWork = Effect.fn("DuetHeartbeat.tellDirectWork")(function* (
    parent: ThreadId,
    fresh: ReadonlyArray<{
      readonly threadId: ThreadId;
      readonly turns: ReadonlyArray<{ readonly at: number; readonly text: string }>;
    }>,
  ) {
    if (fresh.length === 0) return;
    const lines: Array<string> = [];
    for (const session of fresh) {
      const said = session.turns.map((turn) => `"${clip(turn.text.replace(/\s+/g, " "), 160)}"`);
      lines.push(
        `- "${yield* titleOf(session.threadId)}" (threadId ${session.threadId}), ${session.turns.length} lượt. Người dùng nhắn: ${said.slice(-5).join("; ")}`,
      );
    }
    const latest = Math.max(...fresh.flatMap((session) => session.turns.map((turn) => turn.at)));
    // Keyed by the latest turn, so the server applies it once however often this runs.
    const id = `openduet:direct:${parent}:${latest}`;
    yield* engine.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make(id),
      threadId: parent,
      messageId: MessageId.make(id),
      text: `Người dùng đã nhắn thẳng vào phiên phụ, không qua bạn, và đã xem kết quả ở đó:\n${lines.join("\n")}\nĐọc từng phiên bằng t3_thread_read để biết nó đang ở đâu. Cập nhật sổ nhớ kênh nếu có quyết định mới. Người dùng đã thấy kết quả trong phiên nên đừng kể lại từng bước, nhưng tin của bạn phải đọc riêng vẫn hiểu: nói phiên vừa làm ra gì (đưa ảnh hay đoạn chính nếu cần duyệt) và người dùng cần quyết gì tiếp, nêu rõ các lựa chọn; không còn gì cần quyết thì nói thẳng vậy. Kết thúc bằng khối **Đề xuất:** viết lại theo trạng thái mới (bỏ đề xuất đã cũ), mỗi dòng phải rõ thuộc việc nào.`,
      notification: {
        source: { kind: "system" },
        outcome: "updated",
        summary: "User worked in sub-sessions directly",
      },
      attachments: [],
      dispatchMode: { type: "queue_after_active" },
      createdBy: "agent",
      creationSource: "server",
    });
    for (const session of fresh) {
      const task = tracked.get(session.threadId);
      if (task !== undefined) {
        task.directToldAt = Math.max(...session.turns.map((turn) => turn.at));
      }
    }
    yield* saveTracked;
    yield* Effect.logInfo("openduet told a secretary about direct sub-session work", {
      parent,
      count: fresh.length,
    });
  });

  let unreportedCheckedAt = 0;
  const nudgeUnreported = Effect.fn("DuetHeartbeat.nudgeUnreported")(function* (now: number) {
    // Only the secretary each chat uses now; an earlier one's report would reach no one.
    const current = new Set<ThreadId>([DUET_MAIN_THREAD_ID]);
    for (const channel of (yield* channels.list).channels) {
      const session = yield* channels.sessionOf(channel.id);
      current.add(session === undefined ? channelThreadId(channel.id) : ThreadId.make(session));
    }
    type Ended = { readonly threadId: ThreadId; readonly at: number; readonly failed: boolean };
    // Turns the user started by typing in a session: the secretary should know, not report them.
    type Talked = {
      readonly threadId: ThreadId;
      readonly turns: ReadonlyArray<{ readonly at: number; readonly text: string }>;
    };
    const byParent = new Map<ThreadId, { ended: Array<Ended>; talked: Array<Talked> }>();
    const entry = (parent: ThreadId) => {
      const found = byParent.get(parent) ?? { ended: [], talked: [] };
      byParent.set(parent, found);
      return found;
    };
    for (const [threadId, task] of tracked) {
      if (!current.has(task.parent)) continue;
      if (now - task.trackedAt > Duration.toMillis(SWEEP_TRACKED_FOR)) continue;
      const { runs } = yield* threads.getThreadRecords(threadId, ["runs"]);
      const { messages } = yield* threads.getThreadRecords(threadId, ["messages"]);
      // A run a monitor ending started produced no new result, and one the user started by typing in
      // the session itself was read by the user there: neither is an end to report.
      const quietRuns = new Set(
        messages
          .filter((message) => isProviderNotice(message) || startedByUser(message))
          .map((message) => message.runId),
      );
      const last = runs.reduce<OrchestrationV2Run | undefined>(
        (latest, run) =>
          quietRuns.has(run.id)
            ? latest
            : latest === undefined || run.ordinal > latest.ordinal
              ? run
              : latest,
        undefined,
      );
      if (
        last !== undefined &&
        last.completedAt !== null &&
        (last.status === "completed" || last.status === "failed")
      ) {
        const at = DateTime.toEpochMillis(last.completedAt);
        if (now - at >= Duration.toMillis(UNREPORTED_AFTER)) {
          entry(task.parent).ended.push({ threadId, at, failed: last.status === "failed" });
        }
      }
      if (runs.some((run) => ACTIVE.has(run.status))) continue;
      const ends = new Map(
        runs.flatMap((run) =>
          run.completedAt === null ? [] : [[run.id, DateTime.toEpochMillis(run.completedAt)]],
        ),
      );
      const turns = messages.filter(startedByUser).flatMap((message) => {
        const at = message.runId === null ? undefined : ends.get(message.runId);
        // Older talk is history; the secretary's own notes cover it.
        return at === undefined || at <= task.directToldAt || now - at > DIRECT_RECENT_MS
          ? []
          : [{ at, text: message.text }];
      });
      const latest = Math.max(0, ...turns.map((turn) => turn.at));
      // Soon after each turn the user had there, so the channel's open items never lag behind it.
      if (turns.length > 0 && now - latest >= Duration.toMillis(DIRECT_QUIET_FOR)) {
        entry(task.parent).talked.push({ threadId, turns });
      }
    }
    for (const [parent, { ended: sessions, talked }] of byParent) {
      const { runs } = yield* threads.getThreadRecords(parent, ["runs"]);
      if (runs.some((run) => ACTIVE.has(run.status))) continue;
      // A secretary turn that finished after a session ended has read that end.
      const answeredAt = Math.max(
        0,
        ...runs.flatMap((run) =>
          run.status === "completed" && run.completedAt !== null
            ? [DateTime.toEpochMillis(run.completedAt)]
            : [],
        ),
      );
      yield* tellDirectWork(parent, talked);
      const missed = sessions.filter((session) => session.at > answeredAt);
      if (missed.length === 0) continue;
      const lines: Array<string> = [];
      for (const session of missed) {
        lines.push(
          `- "${yield* titleOf(session.threadId)}" ${session.failed ? "gặp lỗi" : "đã xong"} (threadId ${session.threadId})`,
        );
      }
      // Keyed by the latest end, so the server applies it once however often this runs.
      const id = `openduet:unreported:${parent}:${Math.max(...missed.map((session) => session.at))}`;
      yield* engine.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(id),
        threadId: parent,
        messageId: MessageId.make(id),
        text: `Lượt trước của bạn bị ngắt nên chưa báo người dùng các phiên phụ sau:\n${lines.join("\n")}\nĐọc kết quả từng phiên bằng t3_thread_read rồi báo người dùng theo mục "Khi phiên phụ xong", gộp vào một tin.`,
        notification: {
          source: { kind: "system" },
          outcome: "updated",
          summary: "Unreported sub-sessions",
        },
        attachments: [],
        dispatchMode: { type: "queue_after_active" },
        createdBy: "agent",
        creationSource: "server",
      });
      yield* Effect.logInfo("openduet re-sent unreported sub-session ends", {
        parent,
        count: missed.length,
      });
    }
  });

  const tick = Effect.fn("DuetHeartbeat.tick")(function* (scope: Scope.Scope) {
    const now = yield* nowMillis;
    if (now - unreportedCheckedAt >= Duration.toMillis(UNREPORTED_CHECK_EVERY)) {
      unreportedCheckedAt = now;
      yield* nudgeUnreported(now).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("openduet unreported-session check failed", { cause }),
        ),
      );
    }
    if (!isQuietHour(now)) {
      const waiting = yield* Ref.getAndSet(held, []);
      const combined = combine(waiting);
      if (combined !== null) yield* push.send(combined);
    }
    for (const [conductor, state] of conductors) {
      if (now - state.lastActivityAt < Duration.toMillis(CONDUCTOR_HUNG_AFTER)) continue;
      const { runs } = yield* threads.getThreadRecords(conductor, ["runs"]);
      const hung = runs.find((run) => run.status === "running" || run.status === "starting");
      if (hung === undefined) continue;
      state.lastActivityAt = now;
      interruptedByUs.add(hung.id);
      yield* Effect.logWarning("openduet interrupting a hung secretary run", {
        conductor,
        runId: hung.id,
      });
      yield* engine.dispatch({
        type: "run.interrupt",
        commandId: CommandId.make(`openduet:hung:${hung.id}`),
        threadId: conductor,
        runId: hung.id,
        reason: "openduet: no progress",
      });
    }
    // Catches holds that no event will report, such as one left from before a server restart.
    const sweep = [
      ...conductors.keys(),
      ...[...tracked]
        .filter(([, task]) => now - task.trackedAt < Duration.toMillis(SWEEP_TRACKED_FOR))
        .map(([threadId]) => threadId),
    ];
    for (const threadId of sweep) {
      if (!isWatched(threadId)) continue;
      yield* resumeHeldQueue(threadId, scope).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("openduet held-queue sweep failed", { threadId, cause }),
        ),
      );
    }
    for (const [threadId, task] of tracked) {
      if (task.stuckNotified || now - task.lastActivityAt < Duration.toMillis(STUCK_AFTER))
        continue;
      const shell = yield* threads.getThreadShell(threadId).pipe(Effect.orElseSucceed(() => null));
      if (shell?.activityRunStatus !== "running" && shell?.activityRunStatus !== "starting")
        continue;
      task.stuckNotified = true;
      yield* notify(
        {
          title: "Có vẻ bị kẹt",
          body: `${shell.title}: ${Math.round((now - task.lastActivityAt) / 60_000)} phút không có tiến triển.`,
          tag: `stuck:${threadId}`,
        },
        false,
        scope,
      );
    }
  });

  const isStuck = (threadId: ThreadId) => tracked.get(threadId)?.stuckNotified === true;

  const listTasks = Effect.gen(function* () {
    const providers = yield* providerRegistry.getProviders;
    const driverOf = new Map(
      providers.map((provider) => [provider.instanceId, providerKey(provider)]),
    );
    const projectTitles = new Map<string, string>();
    const projectTitle = Effect.fn("DuetHeartbeat.projectTitle")(function* (projectId: ProjectId) {
      const known = projectTitles.get(projectId);
      if (known !== undefined) return known;
      const shell = yield* projects.getShell(projectId).pipe(Effect.orElseSucceed(Option.none));
      const title = Option.isSome(shell) ? shell.value.title : "dự án";
      projectTitles.set(projectId, title);
      return title;
    });
    const newest = [...tracked]
      .toSorted(([, a], [, b]) => b.trackedAt - a.trackedAt)
      .slice(0, MAX_LISTED);
    const result: Array<DuetTask> = [];
    for (const [threadId, entry] of newest) {
      const shell = yield* threads.getThreadShell(threadId).pipe(Effect.orElseSucceed(() => null));
      if (shell === null || shell.archivedAt !== null || shell.deletedAt !== null) continue;
      const completedAt = shell.latestRunCompletedAt ?? null;
      const ended =
        shell.status === "idle" && threadId.startsWith("thread:subagent:")
          ? yield* subagentEnd(threadId, entry.parent)
          : null;
      const holding = (shell.pendingBackgroundTasks ?? []).filter((task) =>
        backgroundWorkHoldsCompletion([task]),
      );
      const background = holding.length;
      const agents = holding.filter((task) => task.kind === "subagent").length;
      const active =
        ACTIVE.has(shell.status) ||
        (background > 0 && (shell.status === "completed" || shell.status === "idle"));
      let approval: DuetTask["approval"] = null;
      const pending = shell.pendingRuntimeRequest;
      if (
        pending !== null &&
        pending.kind !== "user_input" &&
        pending.kind !== "dynamic_tool_call"
      ) {
        const key = `approval\u0000${threadId}\u0000${pending.id}`;
        let detail = readOnce.get(key) ?? null;
        if (!readOnce.has(key)) {
          const { turnItems } = yield* threads.getThreadRecords(threadId, ["turnItems"]);
          const item = turnItems.findLast(
            (candidate) =>
              candidate.type === "approval_request" && candidate.requestId === pending.id,
          );
          detail = item?.type === "approval_request" ? (item.prompt ?? item.reason ?? null) : null;
          remember(key, detail);
        }
        approval = {
          requestId: pending.id,
          kind: APPROVAL_LABEL[pending.kind] ?? pending.kind,
          detail: detail === null ? null : clip(detail, 300),
        };
      }
      let failure: string | null = null;
      if (shell.status === "failed") {
        const { runs } = yield* threads.getThreadRecords(threadId, ["runs"]);
        const last = runs.findLast((run) => run.status === "failed");
        const message = last === undefined ? null : yield* failureOf(threadId, last.id);
        failure = message === null ? null : failureText(message);
      }
      result.push({
        threadId,
        parent: entry.parent,
        title: shell.title,
        projectId: shell.projectId,
        projectTitle: yield* projectTitle(shell.projectId),
        provider: driverOf.get(shell.providerInstanceId) ?? shell.providerInstanceId,
        createdAt: DateTime.formatIso(shell.createdAt),
        // An async question the run keeps working past leaves the session working, not waiting.
        status:
          (shell.status === "waiting" || pending !== null) && pending?.blocking !== false
            ? "waiting"
            : active
              ? "running"
              : shell.status === "completed"
                ? "done"
                : shell.status === "failed"
                  ? "failed"
                  : ended !== null
                    ? ended.status
                    : shell.status === "idle"
                      ? "idle"
                      : "stopped",
        stuck: active && isStuck(threadId),
        runId: shell.activeRunId ?? null,
        sideChats: entry.sideChats,
        background,
        agents,
        startedAt:
          shell.latestRunStartedAt == null ? null : DateTime.formatIso(shell.latestRunStartedAt),
        followUps: entry.followUps.map((at) => DateTime.formatIso(DateTime.makeUnsafe(at))),
        completedAt: completedAt === null ? (ended?.at ?? null) : DateTime.formatIso(completedAt),
        failure,
        approval,
      });
    }
    return result;
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("listing openduet tasks failed", { cause }).pipe(Effect.as([])),
    ),
  );

  const taskMessages = Effect.fn("DuetHeartbeat.taskMessages")(
    function* (threadId: ThreadId) {
      if (
        !tracked.has(threadId) &&
        ![...tracked.values()].some((task) => task.sideChats.includes(threadId))
      )
        return null;
      const { messages, runs } = yield* threads.getThreadRecords(threadId, ["messages", "runs"]);
      const queued = new Map(
        runs.flatMap((run) => (run.status === "queued" ? [[run.userMessageId, run.id]] : [])),
      );
      // A queued message the user took back never reached the agent.
      const withdrawn = new Set(
        runs.flatMap((run) =>
          run.status === "cancelled" && run.startedAt === null ? [run.userMessageId] : [],
        ),
      );
      return messages
        .filter(
          (message) =>
            message.role !== "system" &&
            !withdrawn.has(message.id) &&
            (message.text.trim() !== "" || message.attachments.length > 0),
        )
        .map((message): DuetTaskMessage => {
          const queuedRunId = queued.get(message.id);
          return {
            ...(queuedRunId === undefined ? {} : { queuedRunId }),
            id: message.id,
            role: message.role === "assistant" ? "assistant" : "user",
            fromAgent: message.createdBy !== "user",
            notice: isProviderNotice(message),
            text: message.text,
            attachments: message.attachments,
            createdAt: DateTime.formatIso(message.createdAt),
            streaming: message.streaming,
          };
        });
    },
    Effect.catchCause((cause) =>
      Effect.logWarning("reading openduet task failed", { cause }).pipe(Effect.as(null)),
    ),
  );

  const start = Effect.fn("DuetHeartbeat.start")(function* () {
    const scope = yield* Effect.scope;
    yield* forkParked(
      Stream.runForEach(engine.streamDomainEvents, (event) =>
        handle(event, scope).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("openduet heartbeat event failed", { type: event.type, cause }),
          ),
        ),
      ).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("openduet heartbeat stream failed", { cause }),
        ),
      ),
    );
    yield* forkParked(
      tick(scope).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("openduet heartbeat tick failed", { cause }),
        ),
        Effect.repeat(Schedule.spaced(Duration.minutes(1))),
      ),
    );
  });

  const recentChat = Effect.fn("DuetHeartbeat.recentChat")(function* (
    candidates: ReadonlyArray<ThreadId>,
  ) {
    for (const candidate of candidates) {
      const { messages } = yield* threads.getThreadRecords(candidate, ["messages"]);
      if (!messages.some((message) => message.createdBy === "user")) continue;
      const lines = messages
        .filter((message) => message.role !== "system" && message.text.trim() !== "")
        .slice(-CARRY_MESSAGES)
        .map((message) => {
          const who =
            message.role === "assistant"
              ? "Thư ký"
              : message.createdBy === "user"
                ? "Người dùng"
                : "Hệ thống";
          const text = message.text.trim();
          return `${who}: ${text.length > CARRY_MESSAGE_CHARS ? `${text.slice(0, CARRY_MESSAGE_CHARS)}…` : text}`;
        });
      return { from: candidate, text: lines.join("\n\n") };
    }
    return null;
  });

  const briefSession = Effect.fn("DuetHeartbeat.briefSession")(
    function* (input: {
      readonly to: ThreadId;
      readonly memoryFile: string;
      readonly remember: boolean;
      readonly carryFrom: ReadonlyArray<ThreadId>;
    }) {
      yield* fileSystem.makeDirectory(path.dirname(input.memoryFile), { recursive: true });
      if (!input.remember) {
        yield* fileSystem.remove(input.memoryFile, { force: true });
      }
      const notes = input.remember
        ? (yield* fileSystem
            .readFileString(input.memoryFile)
            .pipe(Effect.orElseSucceed(() => ""))).trim()
        : "";
      const chat = input.remember ? yield* recentChat(input.carryFrom) : null;
      // Nothing to remember: no turn just to say hello. The role rides on the user's first message.
      if (notes === "" && chat === null) return;
      const parts = [channelRole(input.memoryFile)];
      if (notes !== "") parts.push(`Sổ nhớ hiện có:\n\n${notes}`);
      if (chat !== null) {
        parts.push(
          `Đoạn chat gần nhất của phiên thư ký trước (threadId ${chat.from}; đọc thêm bằng t3_thread_read nếu cần, cả các phiên phụ nó đã giao):\n\n${chat.text}`,
        );
      }
      parts.push(
        "Đây là phiên mới, người dùng muốn bạn nhớ việc cũ. Viết lại sổ nhớ cho đủ, rồi trả lời người dùng bằng bản tóm tắt ngắn những gì bạn nhớ: việc đang làm, đã quyết gì, còn dở gì, phiên phụ nào đang chạy. Không kèm đề xuất.",
      );
      yield* engine.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(`openduet:brief:${input.to}`),
        threadId: input.to,
        messageId: MessageId.make(`openduet:brief:${input.to}`),
        text: parts.join("\n\n"),
        notification: {
          source: { kind: "system" },
          outcome: "updated",
          summary: "New secretary session",
        },
        attachments: [],
        dispatchMode: { type: "queue_after_active" },
        createdBy: "agent",
        creationSource: "server",
      });
    },
    Effect.catchCause((cause) => Effect.logWarning("briefing openduet session failed", { cause })),
  );

  const activeRunId = (threadId: ThreadId) =>
    threads.getThreadShell(threadId).pipe(
      Effect.map((shell) => shell?.activeRunId ?? null),
      Effect.orElseSucceed(() => null),
    );

  const secretaryHistory = Effect.fn("DuetHeartbeat.secretaryHistory")(
    function* (threadId: ThreadId) {
      if (!threadId.startsWith("openduet-")) return null;
      const { messages, runtimeRequests } = yield* threads.getThreadRecords(threadId, [
        "messages",
        "runtimeRequests",
      ]);
      return {
        messages: messages
          .filter(
            (message) =>
              message.role !== "system" &&
              (message.text.trim() !== "" || message.attachments.length > 0),
          )
          .map((message) => ({
            id: message.id,
            role: message.role === "assistant" ? ("assistant" as const) : ("user" as const),
            authored: message.createdBy === "user",
            text: message.text,
            attachments: message.attachments,
            createdAt: DateTime.formatIso(message.createdAt),
          })),
        answers: runtimeRequests.flatMap((request) =>
          request.kind === "user_input" &&
          request.status === "resolved" &&
          request.answers !== undefined
            ? [request.answers]
            : [],
        ),
      };
    },
    Effect.catchCause((cause) =>
      Effect.logWarning("reading openduet history failed", { cause }).pipe(Effect.as(null)),
    ),
  );

  return {
    start,
    listTasks,
    taskMessages,
    activeRunId,
    secretaryHistory,
    briefSession,
  } satisfies DuetHeartbeat["Service"];
});

export const layer = Layer.effect(DuetHeartbeat, make);
