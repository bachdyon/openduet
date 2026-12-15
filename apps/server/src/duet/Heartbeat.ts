// openduet heartbeat (SPEC section 4): plain code, no model calls. It watches the main session and
// the sub-sessions it launched, pushes what needs the user, and notices work that went quiet.
import {
  CommandId,
  MessageId,
  type ProjectId,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2Run,
  type OrchestrationV2RuntimeRequest,
  type RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts";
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
import { isConductorThread } from "./Conductor.ts";
import { DuetPush, type PushMessage } from "./Push.ts";

const STUCK_AFTER = Duration.minutes(10);
// A secretary run this long without any event is hung; stopping it lets the next message start.
const CONDUCTOR_HUNG_AFTER = Duration.minutes(15);
// T3 holds a thread's queue after a provider failure until someone presses resume. The phone has
// no such button, so the heartbeat resumes it, with a cap so a provider that keeps failing does
// not loop.
const RESUME_DELAY = Duration.seconds(5);
const MAX_RESUMES = 5;
const BATCH_WINDOW = Duration.seconds(3);
const MAX_LISTED = 40;
const QUIET_FROM_HOUR = 22;
const QUIET_UNTIL_HOUR = 7;

const ACTIVE = new Set(["preparing", "queued", "starting", "running", "waiting"]);

export interface DuetTask {
  readonly threadId: ThreadId;
  readonly title: string;
  readonly projectId: string;
  readonly projectTitle: string;
  /** Provider driver kind, such as `claudeAgent` or `codex`; clients pick the logo from it. */
  readonly provider: string;
  readonly createdAt: string;
  readonly status: "running" | "waiting" | "done" | "failed" | "stopped" | "idle";
  readonly stuck: boolean;
  readonly startedAt: string | null;
  readonly completedAt: string | null;
  readonly approval: {
    readonly requestId: RuntimeRequestId;
    readonly kind: string;
    readonly detail: string | null;
  } | null;
}

export interface DuetTaskMessage {
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly fromAgent: boolean;
  readonly text: string;
  readonly createdAt: string;
  readonly streaming: boolean;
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
  }
>()("t3/duet/Heartbeat/DuetHeartbeat") {}

const TrackedJson = Schema.Array(
  Schema.Struct({
    threadId: Schema.String,
    trackedAt: Schema.Number,
    // Absent in files written before channels had their own sessions: the main session.
    parent: Schema.optionalKey(Schema.String),
  }),
);

const encodeTracked = Schema.encodeEffect(Schema.fromJsonString(TrackedJson));

interface Tracked {
  readonly trackedAt: number;
  /** The secretary session that launched it, which its questions and reports go back to. */
  readonly parent: ThreadId;
  lastActivityAt: number;
  stuckNotified: boolean;
}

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
        lastActivityAt: startedAt,
        stuckNotified: false,
      },
    ]),
  );
  const saveTracked = Effect.suspend(() =>
    encodeTracked(
      [...tracked].map(([threadId, entry]) => ({
        threadId,
        trackedAt: entry.trackedAt,
        parent: entry.parent,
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

  const conductors = new Map<ThreadId, { lastActivityAt: number; resumes: number }>();
  const conductorState = (threadId: ThreadId, now: number) => {
    const known = conductors.get(threadId);
    if (known !== undefined) return known;
    const created = { lastActivityAt: now, resumes: 0 };
    conductors.set(threadId, created);
    return created;
  };

  const resumeHeldQueue = Effect.fn("DuetHeartbeat.resumeHeldQueue")(function* (
    conductor: ThreadId,
    scope: Scope.Scope,
  ) {
    const { runs } = yield* threads.getThreadRecords(conductor, ["runs"]);
    if (!runs.some((run) => run.status === "queued" && run.queueHeld === true)) return;
    const state = conductorState(conductor, yield* nowMillis);
    if (state.resumes >= MAX_RESUMES) return;
    state.resumes += 1;
    if (state.resumes === MAX_RESUMES) {
      yield* notify(
        {
          title: "openduet",
          body: "Thư ký lỗi nhiều lần liên tiếp. Tin của bạn vẫn còn, gửi lại một tin để thử tiếp.",
          tag: `held:${conductor}`,
          urgency: "high",
        },
        true,
        scope,
      );
    }
    const now = yield* nowMillis;
    yield* engine
      .dispatch({
        type: "queue.resume",
        commandId: CommandId.make(`openduet:resume:${conductor}:${now}`),
        threadId: conductor,
      })
      .pipe(
        Effect.delay(RESUME_DELAY),
        Effect.tap(() => Effect.logInfo("openduet resumed a held queue", { conductor })),
        Effect.catchCause((cause) =>
          Effect.logWarning("resuming openduet queue failed", { conductor, cause }),
        ),
        Effect.forkIn(scope),
      );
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
      text: `Phiên phụ "${title}" đang hỏi. Đọc bằng t3_pending_request action read, threadId ${threadId}, requestId ${request.id}. Nếu câu trả lời đã rõ từ đề bài hoặc ý người dùng thì trả lời bằng action respond; nếu không, hỏi người dùng bằng câu hỏi có lựa chọn rồi trả lời giúp.`,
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
        lastActivityAt: now,
        stuckNotified: false,
      });
      yield* saveTracked;
      return;
    }
    if (isConductorThread(event.threadId)) {
      const state = conductorState(event.threadId, now);
      state.lastActivityAt = now;
      if (event.type === "run.updated") {
        if (event.payload.status === "completed") state.resumes = 0;
        yield* onMainRunEnded(event.threadId, event.payload, scope);
        yield* resumeHeldQueue(event.threadId, scope);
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
    if (event.type === "runtime-request.updated" && event.payload.status === "pending") {
      yield* onSubSessionRequest(event.threadId, task.parent, event.payload, scope);
    }
  });

  const tick = Effect.fn("DuetHeartbeat.tick")(function* (scope: Scope.Scope) {
    const now = yield* nowMillis;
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
    const driverOf = new Map(providers.map((provider) => [provider.instanceId, provider.driver]));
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
    for (const [threadId] of newest) {
      const shell = yield* threads.getThreadShell(threadId).pipe(Effect.orElseSucceed(() => null));
      if (shell === null || shell.archivedAt !== null || shell.deletedAt !== null) continue;
      const completedAt = shell.latestRunCompletedAt ?? null;
      const active = ACTIVE.has(shell.status);
      let approval: DuetTask["approval"] = null;
      const pending = shell.pendingRuntimeRequest;
      if (
        pending !== null &&
        pending.kind !== "user_input" &&
        pending.kind !== "dynamic_tool_call"
      ) {
        const { turnItems } = yield* threads.getThreadRecords(threadId, ["turnItems"]);
        const item = turnItems.findLast(
          (candidate) =>
            candidate.type === "approval_request" && candidate.requestId === pending.id,
        );
        const detail =
          item?.type === "approval_request" ? (item.prompt ?? item.reason ?? null) : null;
        approval = {
          requestId: pending.id,
          kind: APPROVAL_LABEL[pending.kind] ?? pending.kind,
          detail: detail === null ? null : clip(detail, 300),
        };
      }
      result.push({
        threadId,
        title: shell.title,
        projectId: shell.projectId,
        projectTitle: yield* projectTitle(shell.projectId),
        provider: driverOf.get(shell.providerInstanceId) ?? shell.providerInstanceId,
        createdAt: DateTime.formatIso(shell.createdAt),
        status:
          shell.status === "waiting" || pending !== null
            ? "waiting"
            : active
              ? "running"
              : shell.status === "completed"
                ? "done"
                : shell.status === "failed"
                  ? "failed"
                  : shell.status === "idle"
                    ? "idle"
                    : "stopped",
        stuck: active && isStuck(threadId),
        startedAt:
          shell.latestRunStartedAt == null ? null : DateTime.formatIso(shell.latestRunStartedAt),
        completedAt: completedAt === null ? null : DateTime.formatIso(completedAt),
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
      if (!tracked.has(threadId)) return null;
      const { messages } = yield* threads.getThreadRecords(threadId, ["messages"]);
      return messages
        .filter((message) => message.role !== "system" && message.text.trim() !== "")
        .map((message): DuetTaskMessage => ({
          id: message.id,
          role: message.role === "assistant" ? "assistant" : "user",
          fromAgent: message.createdBy !== "user",
          text: message.text,
          createdAt: DateTime.formatIso(message.createdAt),
          streaming: message.streaming,
        }));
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

  return { start, listTasks, taskMessages } satisfies DuetHeartbeat["Service"];
});

export const layer = Layer.effect(DuetHeartbeat, make);
