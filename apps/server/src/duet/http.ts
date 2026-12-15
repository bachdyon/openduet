import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  type AuthEnvironmentScope,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import { SaveChannelInput, DuetChannels } from "./Channels.ts";
import { channelMemoryFile, channelThreadId, ensureChannelSession } from "./Conductor.ts";
import { DuetHeartbeat } from "./Heartbeat.ts";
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
      return HttpServerResponse.jsonUnsafe({ tasks: yield* heartbeat.listTasks });
    }),
  ),
);

const notFound = () => HttpServerResponse.text("Not Found", { status: 404 });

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
      return messages === null ? notFound() : HttpServerResponse.jsonUnsafe({ messages });
    }),
  ),
);

const machineRoute = HttpRouter.add(
  "GET",
  "/api/duet/machine",
  authorized(
    AuthOrchestrationReadScope,
    Effect.gen(function* () {
      const registry = yield* ProviderRegistry.ProviderRegistry;
      const providers = yield* registry.getProviders;
      return HttpServerResponse.jsonUnsafe({
        providers: providers
          .filter((provider) => provider.enabled)
          .map((provider) => ({
            driver: provider.driver,
            name: provider.displayName ?? provider.driver,
            status: provider.status,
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
      return HttpServerResponse.jsonUnsafe(yield* channels.list);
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
      return HttpServerResponse.jsonUnsafe({ threadId });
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

export const routes = Layer.mergeAll(
  channelsRoute,
  channelSessionRoute,
  todoDoneRoute,
  saveChannelRoute,
  removeChannelRoute,
  pushKeyRoute,
  subscribeRoute,
  unsubscribeRoute,
  tasksRoute,
  taskMessagesRoute,
  machineRoute,
);
