import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  type AuthEnvironmentScope,
  CommandId,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import { readTailscaleOwnerLogin } from "@t3tools/tailscale";
import * as NodeOS from "node:os";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import { SAFE_IMAGE_FILE_EXTENSIONS } from "../imageMime.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import { DuetAgentWork } from "./AgentWork.ts";
import { SaveChannelInput, DuetChannels } from "./Channels.ts";
import { channelMemoryFile, channelThreadId, ensureChannelSession } from "./Conductor.ts";
import { channelRole, DuetHeartbeat, providerKey } from "./Heartbeat.ts";
import { DuetPush, PushSubscription } from "./Push.ts";

// Same session as the web app (cookie, origin-checked by EnvironmentAuth), same scopes as its RPCs.
const authorized = Effect.fn("DuetHttp.authorized")(function* <E, R>(
  scope: AuthEnvironmentScope,
  handler: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
) {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const auth = yield* EnvironmentAuth.EnvironmentAuth;
  const session = yield* auth.authenticateHttpRequest(request).pipe(Effect.option);
  if (session._tag === "None") return HttpServerResponse.text("Unauthorized", { status: 401 });
  if (!session.value.scopes.includes(scope)) {
    return HttpServerResponse.text("Forbidden", { status: 403 });
  }
  return yield* handler;
});

const badRequest = () => Effect.succeed(HttpServerResponse.text("Bad Request", { status: 400 }));

const pushKeyRoute = HttpRouter.add(
  "GET",
  "/api/duet/push/key",
  authorized(
    AuthOrchestrationReadScope,
    Effect.gen(function* () {
      const push = yield* DuetPush;
      return HttpServerResponse.jsonUnsafe({ publicKey: push.publicKey });
    }),
  ),
);

const subscribeRoute = HttpRouter.add(
  "POST",
  "/api/duet/push/subscribe",
  authorized(
    AuthOrchestrationOperateScope,
    Effect.gen(function* () {
      const push = yield* DuetPush;
      const subscription = yield* HttpServerRequest.schemaBodyJson(PushSubscription);
      yield* push.subscribe(subscription);
      yield* push.send({
        title: "openduet",
        body: "Đã bật thông báo trên thiết bị này.",
        tag: "openduet-welcome",
      });
      return HttpServerResponse.jsonUnsafe({ ok: true });
    }).pipe(Effect.catchTags({ SchemaError: badRequest, HttpServerError: badRequest })),
  ),
);

const unsubscribeRoute = HttpRouter.add(
  "POST",
  "/api/duet/push/unsubscribe",
  authorized(
    AuthOrchestrationOperateScope,
    Effect.gen(function* () {
      const push = yield* DuetPush;
      const { endpoint } = yield* HttpServerRequest.schemaBodyJson(
        Schema.Struct({ endpoint: Schema.String }),
      );
      yield* push.unsubscribe(endpoint);
      return HttpServerResponse.jsonUnsafe({ ok: true });
    }).pipe(Effect.catchTags({ SchemaError: badRequest, HttpServerError: badRequest })),
  ),
);

const tasksRoute = HttpRouter.add(
  "GET",
  "/api/duet/tasks",
  authorized(
    AuthOrchestrationReadScope,
    Effect.gen(function* () {
      const heartbeat = yield* DuetHeartbeat;
      return yield* pollJson({ tasks: yield* heartbeat.listTasks });
    }),
  ),
);

const notFound = () => HttpServerResponse.text("Not Found", { status: 404 });

// A phone on mobile data asks again with the tag it holds; an unchanged answer costs a 304, no body.
const unchanged = (request: HttpServerRequest.HttpServerRequest, etag: string) =>
  (request.headers["if-none-match"] ?? "")
    .split(",")
    .some((tag) => tag.trim().replace(/^W\//, "") === etag.replace(/^W\//, ""));

const notModified = (etag: string) =>
  HttpServerResponse.empty({
    status: 304,
    headers: { ETag: etag, "Cache-Control": "private, no-cache" },
  });

const encodeJson = Schema.encodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));

/** JSON the app polls: tagged by its content, so an unchanged poll answers 304. */
const pollJson = Effect.fn("duet.pollJson")(function* (body: unknown) {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const text = yield* encodeJson(body).pipe(Effect.orDie);
  const digest = yield* Digest.Digest;
  const etag = `"${(yield* digest.digestHex(Digest.sha256, new TextEncoder().encode(text))).slice(0, 32)}"`;
  if (unchanged(request, etag)) return notModified(etag);
  return HttpServerResponse.text(text, {
    contentType: "application/json",
    headers: { ETag: etag, "Cache-Control": "private, no-cache" },
  });
});

const taskMessagesRoute = HttpRouter.add(
  "GET",
  "/api/duet/task-messages",
  authorized(
    AuthOrchestrationReadScope,
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const threadId = new URL(request.url, "http://duet.invalid").searchParams.get("threadId");
      if (threadId === null || threadId === "") return notFound();
      const heartbeat = yield* DuetHeartbeat;
      const messages = yield* heartbeat.taskMessages(ThreadId.make(threadId));
      if (messages === null) return notFound();
      return yield* pollJson({
        messages,
        runId: yield* heartbeat.activeRunId(ThreadId.make(threadId)),
      });
    }),
  ),
);

const threadHistoryRoute = HttpRouter.add(
  "GET",
  "/api/duet/thread-history",
  authorized(
    AuthOrchestrationReadScope,
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const threadId = new URL(request.url, "http://duet.invalid").searchParams.get("threadId");
      if (threadId === null || threadId === "") return notFound();
      const heartbeat = yield* DuetHeartbeat;
      const history = yield* heartbeat.secretaryHistory(ThreadId.make(threadId));
      if (history === null) return notFound();
      return yield* pollJson(history);
    }),
  ),
);

// Agents show pictures, videos and sound clips as markdown of files on this machine; the phone gets
// them here. Only media, and only inside a project folder or the folder where Codex keeps the pictures
// it draws: no SVG, which could run script on this origin.
const IMAGE_EXTENSIONS = new Set([...SAFE_IMAGE_FILE_EXTENSIONS].filter((ext) => ext !== ".svg"));
// Served in byte ranges, so the phone can seek in them.
const STREAMED_TYPES: Record<string, string> = {
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".aac": "audio/aac",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
};
const isMedia = (ext: string) => IMAGE_EXTENSIONS.has(ext) || ext in STREAMED_TYPES;
const imageType = (ext: string) =>
  `image/${ext === "jpg" ? "jpeg" : ext === "ico" ? "x-icon" : ext === "tif" ? "tiff" : ext}`;

// Phones only play and seek a video when the server answers byte ranges.
const byteRange = (header: string | undefined, size: number) => {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? "");
  if (match === null || (match[1] === "" && match[2] === "")) return null;
  const start = match[1] === "" ? Math.max(0, size - Number(match[2])) : Number(match[1]);
  const end = match[1] === "" || match[2] === "" ? size - 1 : Math.min(Number(match[2]), size - 1);
  return start <= end && start < size ? { start, end } : "unsatisfiable";
};

const mediaRoute = HttpRouter.add(
  "GET",
  "/api/duet/media",
  authorized(
    AuthOrchestrationReadScope,
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const asked = new URL(request.url, "http://duet.invalid").searchParams.get("path");
      const path = yield* Path.Path;
      if (asked === null || !path.isAbsolute(asked)) return notFound();
      if (!isMedia(path.extname(asked).toLowerCase())) return notFound();
      const fs = yield* FileSystem.FileSystem;
      const real = yield* fs.realPath(asked).pipe(Effect.orElseSucceed(() => null));
      if (real === null || !isMedia(path.extname(real).toLowerCase())) return notFound();
      const projects = yield* ProjectService.ProjectService;
      const shells = yield* projects.listShells().pipe(Effect.orElseSucceed(() => []));
      const roots: Array<string> = [];
      const folders = [
        ...shells.map((shell) => shell.workspaceRoot),
        path.join(NodeOS.homedir(), ".codex", "generated_images"),
      ];
      for (const folder of folders) {
        const root = yield* fs.realPath(folder).pipe(Effect.orElseSucceed(() => null));
        if (root !== null) roots.push(root);
      }
      const inside = roots.some((root) => {
        const relative = path.relative(root, real);
        return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
      });
      if (!inside) return notFound();
      const ext = path.extname(real).toLowerCase();
      const headers = { "Cache-Control": "private, no-cache", "X-Content-Type-Options": "nosniff" };
      const stat = yield* fs.stat(real).pipe(Effect.orElseSucceed(() => null));
      if (stat === null) return notFound();
      const modified = Option.getOrUndefined(stat.mtime)?.getTime() ?? 0;
      const etag = `"${Number(stat.size).toString(16)}-${modified.toString(16)}"`;
      if (unchanged(request, etag)) return notModified(etag);
      const video = STREAMED_TYPES[ext];
      if (video === undefined) {
        return yield* HttpServerResponse.file(real, {
          contentType: imageType(ext.slice(1)),
          headers,
        }).pipe(Effect.orElseSucceed(notFound));
      }
      const info = yield* fs.stat(real).pipe(Effect.orElseSucceed(() => null));
      if (info === null) return notFound();
      const size = Number(info.size);
      const range = byteRange(request.headers["range"], size);
      if (range === "unsatisfiable") {
        return HttpServerResponse.empty({
          status: 416,
          headers: { ...headers, "Content-Range": `bytes */${size}` },
        });
      }
      return yield* HttpServerResponse.file(real, {
        contentType: video,
        ...(range === null
          ? { headers: { ...headers, "Accept-Ranges": "bytes" } }
          : {
              status: 206,
              offset: range.start,
              bytesToRead: range.end - range.start + 1,
              headers: {
                ...headers,
                "Accept-Ranges": "bytes",
                "Content-Range": `bytes ${range.start}-${range.end}/${size}`,
              },
            }),
      }).pipe(Effect.orElseSucceed(notFound));
    }),
  ),
);

const machineRoute = HttpRouter.add(
  "GET",
  "/api/duet/machine",
  authorized(
    AuthOrchestrationReadScope,
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const registry = yield* ProviderRegistry.ProviderRegistry;
      if (new URL(request.url, "http://duet.invalid").searchParams.get("limits") === "1") {
        // A slow provider read must not hold the page; the next open shows what it brings.
        yield* registry
          .refreshUsageLimits()
          .pipe(Effect.timeout(Duration.seconds(8)), Effect.ignore);
      }
      const providers = yield* registry.getProviders;
      return HttpServerResponse.jsonUnsafe({
        providers: providers
          // The dev server's free replay agent is for UI checks, not a helper the user picks.
          .filter((provider) => provider.enabled && provider.instanceId !== "devReplay")
          .map((provider) => ({
            driver: providerKey(provider),
            name: provider.displayName ?? provider.driver,
            status: provider.status,
            usage:
              provider.usageLimits === undefined
                ? null
                : {
                    checkedAt: provider.usageLimits.checkedAt,
                    needsAccess: provider.usageLimits.needsUsageAccess === true,
                    windows: provider.usageLimits.windows
                      .filter((window) => window.kind === "session" || window.kind === "weekly")
                      .map((window) => ({
                        kind: window.kind,
                        label: window.label,
                        usedPercent: window.usedPercent,
                        resetsAt: window.resetsAt ?? null,
                        minutes: window.windowDurationMins ?? null,
                      })),
                  },
          })),
      });
    }),
  ),
);

const channelsRoute = HttpRouter.add(
  "GET",
  "/api/duet/channels",
  authorized(
    AuthOrchestrationReadScope,
    Effect.gen(function* () {
      const channels = yield* DuetChannels;
      return yield* pollJson(yield* channels.list);
    }),
  ),
);

const saveChannelRoute = HttpRouter.add(
  "POST",
  "/api/duet/channels/save",
  authorized(
    AuthOrchestrationOperateScope,
    Effect.gen(function* () {
      const channels = yield* DuetChannels;
      const input = yield* HttpServerRequest.schemaBodyJson(SaveChannelInput);
      const channel = yield* channels.save(input);
      return channel === null ? notFound() : HttpServerResponse.jsonUnsafe({ channel });
    }).pipe(Effect.catchTags({ SchemaError: badRequest, HttpServerError: badRequest })),
  ),
);

const removeChannelRoute = HttpRouter.add(
  "POST",
  "/api/duet/channels/remove",
  authorized(
    AuthOrchestrationOperateScope,
    Effect.gen(function* () {
      const channels = yield* DuetChannels;
      const input = yield* HttpServerRequest.schemaBodyJson(
        Schema.Struct({ id: Schema.String, projectId: Schema.NullOr(Schema.String) }),
      );
      yield* channels.remove(input);
      return HttpServerResponse.jsonUnsafe({ ok: true });
    }).pipe(Effect.catchTags({ SchemaError: badRequest, HttpServerError: badRequest })),
  ),
);

const channelSessionRoute = HttpRouter.add(
  "POST",
  "/api/duet/channels/session",
  authorized(
    AuthOrchestrationOperateScope,
    Effect.gen(function* () {
      const input = yield* HttpServerRequest.schemaBodyJson(
        Schema.Struct({
          id: Schema.String.check(Schema.isMaxLength(120)),
          title: Schema.String.check(Schema.isMaxLength(80)),
          fresh: Schema.optional(Schema.Boolean),
          /** With `fresh`: the new session gets the old one's recent conversation. */
          remember: Schema.optional(Schema.Boolean),
        }),
      );
      const channels = yield* DuetChannels;
      const previous = input.fresh === true ? yield* channels.sessionOf(input.id) : undefined;
      const { threadId, created } = yield* ensureChannelSession(
        input.id,
        input.title,
        input.fresh ?? false,
      );
      if (created) {
        const heartbeat = yield* DuetHeartbeat;
        const remember = input.fresh !== true || input.remember === true;
        yield* heartbeat.briefSession({
          to: threadId,
          memoryFile: yield* channelMemoryFile(input.id),
          remember,
          carryFrom:
            input.fresh === true && remember
              ? [
                  ...(previous === undefined ? [] : [ThreadId.make(previous)]),
                  channelThreadId(input.id),
                ]
              : [],
        });
      }
      // The client puts this before the first message of a session that has none yet.
      const brief = `<openduet-brief>\n${channelRole(yield* channelMemoryFile(input.id))}\n</openduet-brief>`;
      return HttpServerResponse.jsonUnsafe({ threadId, brief });
    }).pipe(
      Effect.catchTags({ SchemaError: badRequest, HttpServerError: badRequest }),
      Effect.catchCause((cause) =>
        Effect.logWarning("opening openduet channel session failed", { cause }).pipe(
          Effect.as(HttpServerResponse.text("Unavailable", { status: 503 })),
        ),
      ),
    ),
  ),
);

const todoDoneRoute = HttpRouter.add(
  "POST",
  "/api/duet/todos/done",
  authorized(
    AuthOrchestrationOperateScope,
    Effect.gen(function* () {
      const channels = yield* DuetChannels;
      const input = yield* HttpServerRequest.schemaBodyJson(
        Schema.Struct({ id: Schema.String.check(Schema.isMaxLength(200)), done: Schema.Boolean }),
      );
      yield* channels.setTodoDone(input);
      return HttpServerResponse.jsonUnsafe({ ok: true });
    }).pipe(Effect.catchTags({ SchemaError: badRequest, HttpServerError: badRequest })),
  ),
);

const todoTapRoute = HttpRouter.add(
  "POST",
  "/api/duet/todo-tap",
  authorized(
    AuthOrchestrationOperateScope,
    Effect.gen(function* () {
      const channels = yield* DuetChannels;
      const input = yield* HttpServerRequest.schemaBodyJson(
        Schema.Struct({ todoTap: Schema.Literals(["send", "fill"]) }),
      );
      yield* channels.setTodoTap(input.todoTap);
      return HttpServerResponse.jsonUnsafe({ ok: true });
    }).pipe(Effect.catchTags({ SchemaError: badRequest, HttpServerError: badRequest })),
  ),
);

// ADR-0003: the owner signs in without pairing, either in a browser on this machine or from a
// device on the same Tailscale account. `tailscale serve` sets Tailscale-User-Login and drops any
// copy the client sent; both servers listen on loopback only, so nothing else reaches them.
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);
let ownerLogin: string | null = null;

const signInRoute = HttpRouter.add(
  "POST",
  "/api/duet/sign-in",
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const login = request.headers["tailscale-user-login"];
    const host = (request.headers["host"] ?? "").replace(/:\d+$/, "");
    let label: string;
    if (login !== undefined && login !== "") {
      ownerLogin ??= yield* readTailscaleOwnerLogin.pipe(Effect.orElseSucceed(() => null));
      if (ownerLogin === null || ownerLogin.toLowerCase() !== login.toLowerCase()) {
        return HttpServerResponse.jsonUnsafe({ reason: "other-account" }, { status: 403 });
      }
      label = "openduet qua Tailscale";
    } else if (request.headers["x-forwarded-for"] === undefined && LOCAL_HOSTS.has(host)) {
      label = "openduet trên máy này";
    } else {
      return HttpServerResponse.jsonUnsafe({ reason: "unknown" }, { status: 403 });
    }
    const auth = yield* EnvironmentAuth.EnvironmentAuth;
    const link = yield* auth.createPairingLink({ ttl: Duration.minutes(1), label });
    return HttpServerResponse.jsonUnsafe({ credential: link.credential });
  }).pipe(
    Effect.catchCause(() =>
      Effect.succeed(HttpServerResponse.jsonUnsafe({ reason: "error" }, { status: 500 })),
    ),
  ),
);

const agentWorkRoute = HttpRouter.add(
  "GET",
  "/api/duet/agent-work",
  authorized(
    AuthOrchestrationReadScope,
    Effect.gen(function* () {
      const work = yield* DuetAgentWork;
      return yield* pollJson(yield* work.list);
    }),
  ),
);

const agentSessionRoute = HttpRouter.add(
  "GET",
  "/api/duet/agent-session",
  authorized(
    AuthOrchestrationReadScope,
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const id = new URL(request.url, "http://duet.invalid").searchParams.get("id");
      if (id === null) return notFound();
      const found = yield* (yield* DuetAgentWork).session(id);
      return found === null ? notFound() : HttpServerResponse.jsonUnsafe(found);
    }),
  ),
);

// Makes a project of a folder the user works in elsewhere, so a channel and sessions can use it.
// Only folders found in the user's own agent sessions, not any path a request names.
const agentProjectRoute = HttpRouter.add(
  "POST",
  "/api/duet/agent-project",
  authorized(
    AuthOrchestrationOperateScope,
    Effect.gen(function* () {
      const { root } = yield* HttpServerRequest.schemaBodyJson(
        Schema.Struct({ root: Schema.String }),
      );
      const { projects: found } = yield* (yield* DuetAgentWork).list;
      const project = found.find((candidate) => candidate.root === root);
      if (project === undefined) return notFound();
      const projects = yield* ProjectService.ProjectService;
      const random = yield* SecureRandom.SecureRandom;
      const id = yield* random.uuidV4();
      const result = yield* projects.bootstrap({
        commandId: CommandId.make(`openduet:agent-project:${id}`),
        projectId: ProjectId.make(id),
        title: project.name,
        workspaceRoot: project.root,
      });
      return HttpServerResponse.jsonUnsafe({
        projectId: result.project.id,
        title: result.project.title,
      });
    }).pipe(
      Effect.catchTags({ SchemaError: badRequest, HttpServerError: badRequest }),
      Effect.catchCause((cause) =>
        Effect.logWarning("openduet could not make a project of a folder", { cause }).pipe(
          Effect.as(HttpServerResponse.text("Không tạo được dự án", { status: 500 })),
        ),
      ),
    ),
  ),
);

export const routes = Layer.mergeAll(
  agentWorkRoute,
  agentSessionRoute,
  agentProjectRoute,
  signInRoute,
  channelsRoute,
  channelSessionRoute,
  todoDoneRoute,
  todoTapRoute,
  saveChannelRoute,
  removeChannelRoute,
  pushKeyRoute,
  subscribeRoute,
  unsubscribeRoute,
  tasksRoute,
  taskMessagesRoute,
  threadHistoryRoute,
  machineRoute,
  mediaRoute,
);
