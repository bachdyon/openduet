// Web Push straight from this machine to the browser vendors' push services; no openduet server.
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import { HttpClient, HttpClientRequest } from "effect/http";

import * as ServerConfig from "../config.ts";
import {
  buildPushRequest,
  generateVapidKeys,
  type PushSubscriptionJson,
  type VapidKeys,
} from "./webPush.ts";

export const PushSubscription = Schema.Struct({
  endpoint: Schema.String.check(Schema.isStartingWith("https://")),
  keys: Schema.Struct({ p256dh: Schema.String, auth: Schema.String }),
});

const VapidKeysJson = Schema.Struct({ publicKey: Schema.String, privateKey: Schema.String });
const SubscriptionsJson = Schema.Array(PushSubscription);

export interface PushMessage {
  readonly title: string;
  readonly body: string;
  /** Same tag replaces the earlier notification on the phone instead of stacking. */
  readonly tag?: string;
  readonly urgency?: "normal" | "high";
}

export class DuetPush extends Context.Service<
  DuetPush,
  {
    readonly publicKey: string;
    readonly subscribe: (subscription: PushSubscriptionJson) => Effect.Effect<void>;
    readonly unsubscribe: (endpoint: string) => Effect.Effect<void>;
    readonly hasSubscribers: Effect.Effect<boolean>;
    readonly send: (message: PushMessage) => Effect.Effect<void>;
  }
>()("t3/duet/Push/DuetPush") {}

// Push services take this as the operator's contact; a local install has no public one.
const VAPID_SUBJECT = "mailto:openduet@localhost";

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const http = yield* HttpClient.HttpClient;

  const dir = path.join(config.baseDir, "duet");
  yield* fileSystem.makeDirectory(dir, { recursive: true });
  const keysFile = path.join(dir, "vapid.json");
  const subscriptionsFile = path.join(dir, "push-subscriptions.json");

  const readJson = <S extends Schema.Top>(file: string, schema: S) =>
    fileSystem
      .readFileString(file)
      .pipe(Effect.flatMap(Schema.decodeEffect(Schema.fromJsonString(schema))), Effect.option);
  const writePrivate = <S extends Schema.Top>(file: string, schema: S, value: S["Type"]) =>
    Schema.encodeEffect(Schema.fromJsonString(schema))(value).pipe(
      Effect.flatMap((text) => fileSystem.writeFileString(file, text, { mode: 0o600 })),
    );

  const stored = yield* readJson(keysFile, VapidKeysJson);
  const keys: VapidKeys =
    stored._tag === "Some"
      ? stored.value
      : yield* Effect.sync(generateVapidKeys).pipe(
          Effect.tap((fresh) => writePrivate(keysFile, VapidKeysJson, fresh)),
        );

  const initial = yield* readJson(subscriptionsFile, SubscriptionsJson);
  const subscriptions = yield* Ref.make<ReadonlyArray<PushSubscriptionJson>>(
    initial._tag === "Some" ? initial.value : [],
  );
  const save = Ref.get(subscriptions).pipe(
    Effect.flatMap((all) => writePrivate(subscriptionsFile, SubscriptionsJson, all)),
    Effect.catchCause((cause) => Effect.logWarning("saving push subscriptions failed", { cause })),
  );

  const unsubscribe = Effect.fn("DuetPush.unsubscribe")(function* (endpoint: string) {
    yield* Ref.update(subscriptions, (all) => all.filter((entry) => entry.endpoint !== endpoint));
    yield* save;
  });

  const subscribe = Effect.fn("DuetPush.subscribe")(function* (subscription: PushSubscriptionJson) {
    yield* Ref.update(subscriptions, (all) => [
      ...all.filter((entry) => entry.endpoint !== subscription.endpoint),
      subscription,
    ]);
    yield* save;
  });

  const deliver = Effect.fn("DuetPush.deliver")(function* (
    subscription: PushSubscriptionJson,
    message: PushMessage,
  ) {
    const now = yield* DateTime.now;
    const request = buildPushRequest({
      subscription,
      payload: { title: message.title, body: message.body, tag: message.tag, url: "/duet/" },
      keys,
      subject: VAPID_SUBJECT,
      nowSeconds: Math.floor(DateTime.toEpochMillis(now) / 1000),
      urgency: message.urgency ?? "normal",
    });
    const response = yield* http.execute(
      HttpClientRequest.post(request.url).pipe(
        HttpClientRequest.setHeaders(request.headers),
        HttpClientRequest.bodyUint8Array(request.body, "application/octet-stream"),
      ),
    );
    // 404 and 410 mean the browser dropped this subscription for good.
    if (response.status === 404 || response.status === 410) {
      yield* unsubscribe(subscription.endpoint);
    } else if (response.status >= 400) {
      yield* Effect.logWarning("push service refused a notification", {
        status: response.status,
        host: new URL(subscription.endpoint).host,
      });
    }
  });

  const send = Effect.fn("DuetPush.send")(function* (message: PushMessage) {
    const all = yield* Ref.get(subscriptions);
    yield* Effect.forEach(
      all,
      (subscription) =>
        deliver(subscription, message).pipe(
          Effect.catchCause((cause) => Effect.logWarning("sending a push failed", { cause })),
        ),
      { concurrency: 4, discard: true },
    );
  });

  return {
    publicKey: keys.publicKey,
    subscribe,
    unsubscribe,
    hasSubscribers: Ref.get(subscriptions).pipe(Effect.map((all) => all.length > 0)),
    send,
  } satisfies DuetPush["Service"];
});

export const layer = Layer.effect(DuetPush, make);
