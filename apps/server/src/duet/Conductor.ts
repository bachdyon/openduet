// openduet main session (ADR-0006): one long-lived thread in a home folder that hands work to
// sub-sessions, plus one more such thread per channel, opened the first time the channel is used.
import {
  CommandId,
  type ModelSelection,
  ProjectId,
  ScheduledTaskId,
  type ServerProvider,
  ThreadId,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { resolveNewThreadModelSelection } from "@t3tools/shared/usageLimits";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";

import * as ServerConfig from "../config.ts";
import * as ThreadLaunch from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ScheduledTasks from "../scheduledTasks/ScheduledTaskService.ts";
import * as ServerSettings from "../serverSettings.ts";
import { DuetChannels } from "./Channels.ts";
import { CONDUCTOR_AGENTS_MD, CONDUCTOR_CLAUDE_MD } from "./conductorInstructions.ts";

export const DUET_HOME_PROJECT_ID = ProjectId.make("openduet-home");
export const DUET_MAIN_THREAD_ID = ThreadId.make("openduet-main");
const CHANNEL_THREAD_PREFIX = "openduet-ch-";

export const channelThreadId = (channelId: string) =>
  ThreadId.make(`${CHANNEL_THREAD_PREFIX}${channelId.replace(/[^\w-]/g, "-")}`);

/** The main session and every channel's session: threads that hand work out and get reports. */
export const isConductorThread = (threadId: string) =>
  threadId === DUET_MAIN_THREAD_ID || threadId.startsWith(CHANNEL_THREAD_PREFIX);
const PREFERRED_MODEL = "claude-sonnet-5-5";

const preferClaude = (providers: ReadonlyArray<ServerProvider>): ModelSelection | undefined => {
  const claude = providers.find(
    (provider) =>
      provider.driver === "claudeAgent" &&
      provider.enabled &&
      (provider.status === "ready" || provider.status === "warning"),
  );
  const model =
    claude?.models.find((candidate) => candidate.slug === PREFERRED_MODEL) ?? claude?.models[0];
  return claude === undefined || model === undefined
    ? undefined
    : { instanceId: claude.instanceId, model: model.slug };
};

// The morning sweep files what it finds under the channel it belongs to: each channel's secretary
// tells the user there, and the main chat only gets what matters most.
const morningSweep = (channelsFile: string) =>
  [
    "Quét sáng. Gom những gì mới từ hôm qua, xếp vào đúng kênh, rồi báo.",
    "1. Email: nếu bạn có công cụ đọc email, đọc thư mới từ hôm qua, bỏ thư rác và quảng cáo. Không có công cụ thì bỏ qua bước này.",
    "2. Việc còn treo: với mỗi kênh, đọc tin cuối của phiên thư ký kênh đó (t3_thread_read) để biết danh sách đề xuất còn mở.",
    "3. Phiên phụ chạy qua đêm: t3_thread_list, đọc những phiên vừa xong hoặc gặp lỗi.",
    `Danh sách kênh ở file ${channelsFile}: mảng channels (id, title, purpose, projectId) và sessions (id kênh → threadId phiên thư ký hiện tại). Kênh không có trong sessions dùng threadId "openduet-ch-" + id kênh, thay mọi ký tự không phải chữ, số, gạch dưới, gạch ngang bằng "-". Mỗi dự án đã có phiên phụ cũng là một kênh, id "project:<projectId>".`,
    "Xếp mỗi mục vào kênh hợp với nó nhất theo tên, mục đích và dự án. Với mỗi kênh có mục mới, gửi đúng một tin vào phiên thư ký của kênh đó bằng t3_thread_send, mở đầu bằng [Quét sáng], liệt kê ngắn các mục của kênh đó kèm đủ chi tiết để thư ký kênh xử lý. Mục không thuộc kênh nào thì giữ ở đây.",
    "Cuối cùng trả lời ở đây, tối đa 5 dòng: chỉ những gì quan trọng nhất trên mọi kênh, mỗi dòng nói thuộc kênh nào. Không có gì đáng kể thì nói một câu ngắn. Nếu không đọc được email, thêm một dòng nói rõ. Kết thúc bằng khối đề xuất của kênh chính. Đừng giao việc mới.",
  ].join("\n");

const digests = (channelsFile: string) =>
  [
    {
      id: "openduet-digest-morning",
      title: "Quét sáng",
      timeOfDay: "06:00",
      prompt: morningSweep(channelsFile),
    },
    {
      id: "openduet-digest-evening",
      title: "Tổng kết tối",
      timeOfDay: "21:00",
      prompt:
        "Tổng kết tối. Xem các phiên phụ bạn đã giao hôm nay. Viết tối đa 5 dòng: đã xong gì, còn dở gì, có gì cần người dùng quyết trước khi ngủ. Không có gì thì nói một câu ngắn. Đừng giao việc mới.",
    },
  ] as const;

// Runs in the main session, so the reply reaches the user as a chat message and a push.
const ensureDigests = Effect.fn("DuetConductor.ensureDigests")(function* (projectId: ProjectId) {
  const scheduled = yield* ScheduledTasks.ScheduledTaskService;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const shell = yield* threads.getThreadShell(DUET_MAIN_THREAD_ID);
  if (shell === null) return;
  const config = yield* ServerConfig.ServerConfig;
  const path = yield* Path.Path;
  for (const digest of digests(path.join(config.baseDir, "duet", "channels.json"))) {
    const id = ScheduledTaskId.make(digest.id);
    const existing = yield* scheduled.find(id);
    // Rewritten when openduet changes what it asks; a user's on/off choice is kept.
    if (
      existing !== null &&
      existing.prompt === digest.prompt &&
      existing.title === digest.title &&
      existing.schedule.type === "fixed_time" &&
      existing.schedule.timeOfDay === digest.timeOfDay
    ) {
      continue;
    }
    yield* scheduled.upsert({
      id,
      title: digest.title,
      prompt: digest.prompt,
      enabled: existing?.enabled ?? true,
      schedule: { type: "fixed_time", timeOfDay: digest.timeOfDay },
      projectId,
      threadId: DUET_MAIN_THREAD_ID,
      threadMode: "continue",
      workspaceStrategy: { type: "root" },
      modelSelection: shell.modelSelection,
      runtimeMode: shell.runtimeMode,
      interactionMode: shell.interactionMode,
      createdBy: "system",
      creationSource: "server",
    });
  }
});

const launchConductor = Effect.fn("DuetConductor.launchConductor")(function* (
  projectId: ProjectId,
  threadId: ThreadId,
  title: string,
) {
  const projects = yield* ProjectService.ProjectService;
  const launches = yield* ThreadLaunch.ThreadLaunchService;
  const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
  const settingsService = yield* ServerSettings.ServerSettingsService;
  const project = yield* projects.getById(projectId);
  if (Option.isNone(project)) return yield* Effect.fail("openduet home project vanished");
  const settings = resolveProjectSettings(
    yield* settingsService.getSettings,
    projectId,
    project.value,
  ).settings;
  const providers = yield* providerRegistry.getProviders;
  const modelSelection =
    preferClaude(providers) ??
    resolveNewThreadModelSelection({
      defaultSelection: settings.defaultModelSelection,
      fallbackSelection: settings.fallbackModelSelection,
      providers,
      settings,
      projectId,
      now: DateTime.toEpochMillis(yield* DateTime.now),
    }).selection ??
    undefined;
  // Providers report ready a few seconds after start; the caller retries that window.
  if (modelSelection === undefined) return yield* Effect.fail("no ready provider yet");
  yield* launches.launch({
    commandId: CommandId.make(`openduet:conductor:${threadId}`),
    threadId,
    projectId,
    title,
    titleRenamed: true,
    modelSelection,
    runtimeMode: settings.defaultRuntimeMode,
    interactionMode: "default",
    workspaceStrategy: { type: "root" },
    createdBy: "system",
    creationSource: "server",
  });
});

const ensureMainSession = Effect.fn("DuetConductor.ensureMainSession")(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const projects = yield* ProjectService.ProjectService;
  const threads = yield* ThreadManagement.ThreadManagementService;

  const home = path.join(config.baseDir, "duet-home");
  yield* fileSystem.makeDirectory(home, { recursive: true });
  // Product-owned files: rewritten on every start so instruction updates ship with the server.
  yield* fileSystem.writeFileString(path.join(home, "AGENTS.md"), CONDUCTOR_AGENTS_MD);
  yield* fileSystem.writeFileString(path.join(home, "CLAUDE.md"), CONDUCTOR_CLAUDE_MD);

  const existing = yield* projects.getByWorkspaceRoot(home);
  const projectId = Option.isSome(existing)
    ? existing.value.id
    : (yield* projects.bootstrap({
        commandId: CommandId.make("openduet:home-project"),
        projectId: DUET_HOME_PROJECT_ID,
        title: "openduet",
        workspaceRoot: home,
      })).project.id;

  if ((yield* threads.getThreadShell(DUET_MAIN_THREAD_ID)) === null) {
    yield* launchConductor(projectId, DUET_MAIN_THREAD_ID, "openduet");
    yield* Effect.logInfo("openduet main session created", { threadId: DUET_MAIN_THREAD_ID });
  }
  yield* ensureDigests(projectId);
  return projectId;
});

export const start = ensureMainSession().pipe(
  Effect.tapError((cause) => Effect.logWarning("openduet main session not ready", { cause })),
  // oxlint-disable-next-line t3code/no-unbounded-retry -- providers become ready at an unknown time after start; backs off to a minute
  Effect.retry({
    schedule: Schedule.exponential("2 seconds").pipe(
      Schedule.modifyDelay(({ duration }) =>
        Effect.succeed(Duration.min(duration, Duration.minutes(1))),
      ),
    ),
  }),
  Effect.ignore,
);

/** The channel's own secretary session, created on first use; returns its thread id. */
/** The secretary's own notes for a channel, which outlive its sessions. */
export const channelMemoryFile = Effect.fn("DuetConductor.channelMemoryFile")(function* (
  channelId: string,
) {
  const config = yield* ServerConfig.ServerConfig;
  const path = yield* Path.Path;
  return path.join(
    config.baseDir,
    "duet-home",
    "memory",
    `${channelId.replace(/[^\w-]/g, "-")}.md`,
  );
});

/** `fresh` starts the channel's secretary over in a new thread, with the current instructions. */
export const ensureChannelSession = Effect.fn("DuetConductor.ensureChannelSession")(function* (
  channelId: string,
  title: string,
  fresh = false,
) {
  const threads = yield* ThreadManagement.ThreadManagementService;
  const channels = yield* DuetChannels;
  const current = (yield* channels.sessionOf(channelId)) ?? channelThreadId(channelId);
  if (!fresh && (yield* threads.getThreadShell(ThreadId.make(current))) !== null) {
    return { threadId: ThreadId.make(current), created: false };
  }
  const threadId = fresh
    ? ThreadId.make(
        `${channelThreadId(channelId)}--${DateTime.toEpochMillis(yield* DateTime.now).toString(36)}`,
      )
    : ThreadId.make(current);
  if (fresh) yield* channels.setSession(channelId, threadId);
  const projectId = yield* ensureMainSession();
  yield* launchConductor(projectId, threadId, `openduet · ${title}`);
  yield* Effect.logInfo("openduet channel session created", { threadId });
  return { threadId, created: true };
});
