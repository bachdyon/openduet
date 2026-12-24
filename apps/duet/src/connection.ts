// One WebSocket RPC connection to the openduet server, scoped to one secretary session: the main
// one or a channel's.
// The session cookie (same origin) authenticates it; a pairing token in the URL hash mints that cookie.
import {
  type ChatAttachment,
  CommandId,
  isProviderSendTurnSupportedImageMimeType,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
  MessageId,
  ORCHESTRATION_PROTOCOL_VERSION,
  type OrchestrationV2ThreadProjection,
  RunId,
  RuntimeRequestId,
  ThreadId,
  WsRpcGroup,
} from "@t3tools/contracts";
import {
  applyThreadStreamItem,
  initialThreadStreamState,
  type ThreadStreamState,
} from "@t3tools/client-runtime/state/thread-stream";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { RpcClient, RpcSerialization } from "effect/rpc";
import * as Socket from "effect/socket/Socket";

export const MAIN_THREAD_ID = ThreadId.make("openduet-main");

type Rpc = RpcClient.FromGroup<typeof WsRpcGroup>;
type UploadSlotInput = Parameters<Rpc["attachments.createUploadUrl"]>[0];
type AssetUrlInput = Parameters<Rpc["assets.createUrl"]>[0];
interface Calls {
  readonly uploadSlot: (
    input: UploadSlotInput,
  ) => Promise<{ readonly attachmentId: string; readonly relativeUrl: string }>;
  readonly assetUrl: (input: AssetUrlInput) => Promise<string>;
}

type DispatchCommand = Parameters<
  RpcClient.FromGroup<typeof WsRpcGroup>["orchestration.dispatchCommand"]
>[0];

export type ConnectionStatus = "connecting" | "online" | "offline" | "signed-out";

export interface DuetConnection {
  /** `queue` waits for the active run; `steer` joins it where the agent allows, else queues. */
  readonly send: (
    text: string,
    delivery: "now" | "queue" | "steer",
    threadId?: string,
    attachments?: ReadonlyArray<ChatAttachment>,
  ) => Promise<void>;
  /** Takes back a message still waiting behind the running turn. */
  readonly cancelQueued: (threadId: string, runId: string) => Promise<void>;
  /** Interrupts the run going on in a session. */
  readonly stop: (threadId: string, runId: string) => Promise<void>;
  /** Opens a hidden side chat on a session; resolves its thread id. */
  readonly forkSideChat: (sourceThreadId: string) => Promise<string>;
  /** Gives a session a name of the user's own. */
  readonly rename: (threadId: string, title: string) => Promise<void>;
  /** Stores a file on the server, ready to go with a message. */
  readonly upload: (file: File) => Promise<ChatAttachment>;
  /** A short-lived address that shows an attachment already sent. */
  /** `fresh` skips the remembered address, for an image that failed to load with it. */
  readonly attachmentUrl: (attachment: ChatAttachment, fresh?: boolean) => Promise<string>;
  readonly answer: (
    requestId: RuntimeRequestId,
    answers: Record<string, string>,
    attachmentsByQuestionId?: Record<string, ReadonlyArray<ChatAttachment>>,
  ) => Promise<void>;
  /** Approves or declines a sub-session's permission request; only the user may do this. */
  readonly decide: (threadId: string, requestId: string, approve: boolean) => Promise<void>;
  readonly close: () => void;
}

// oxlint-disable-next-line effecttsgo/crypto-random-uuid -- ids for commands sent from React handlers, outside an Effect runtime.
const newId = () => crypto.randomUUID();
const URL_REUSE_MS = 45 * 60_000;

const redeem = (credential: string) =>
  // oxlint-disable-next-line effecttsgo/global-fetch -- one same-origin call before any Effect runtime exists.
  fetch("/api/auth/browser-session", {
    method: "POST",
    headers: { "content-type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify({ credential }),
  });

/** Redeems `#token=...` (a one-time pairing token) for a session cookie, then clears the hash. */
export async function redeemPairingToken(): Promise<void> {
  const token = new URLSearchParams(location.hash.slice(1)).get("token");
  if (token === null) return;
  history.replaceState(null, "", location.pathname);
  await redeem(token);
}

/** Why the owner's own sign-in was refused: another Tailscale account, or no way to tell who. */
export type SignInRefusal = "other-account" | "unknown";

/**
 * Signs the owner in without pairing (ADR-0003): a browser on the machine itself, or a device on
 * the same Tailscale account. Null when it worked.
 */
export async function signInAsOwner(): Promise<SignInRefusal | null> {
  try {
    // oxlint-disable-next-line effecttsgo/global-fetch -- one same-origin call before any Effect runtime exists.
    const response = await fetch("/api/duet/sign-in", {
      method: "POST",
      credentials: "same-origin",
    });
    const body = (await response.json()) as { credential?: string; reason?: string };
    if (body.credential === undefined) {
      return body.reason === "other-account" ? "other-account" : "unknown";
    }
    await redeem(body.credential);
    return null;
  } catch {
    return "unknown";
  }
}

export async function isSignedIn(): Promise<boolean> {
  // oxlint-disable-next-line effecttsgo/global-fetch -- one same-origin call before any Effect runtime exists.
  const response = await fetch("/api/auth/session", { credentials: "same-origin" });
  if (!response.ok) return false;
  const state = (await response.json()) as { authenticated?: boolean };
  return state.authenticated === true;
}

const SEND_TIMEOUT_MS = 10_000;
const SEND_ATTEMPTS = 4;
// A phone that slept this long may hold a socket that died without a close event.
const RESUME_RECONNECT_AFTER_MS = 5_000;

const sleep = (ms: number) =>
  // oxlint-disable-next-line effecttsgo/global-timers -- a browser wait between send attempts, outside an Effect runtime
  new Promise<void>((resolve) => setTimeout(resolve, ms));

const withTimeout = <A>(promise: Promise<A>, ms: number) =>
  new Promise<A>((resolve, reject) => {
    // oxlint-disable-next-line effecttsgo/global-timers -- bounds one RPC from a React handler, outside an Effect runtime
    const timer = setTimeout(() => reject(new Error("timeout")), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (cause: unknown) => {
        clearTimeout(timer);
        reject(cause instanceof Error ? cause : new Error("send failed"));
      },
    );
  });

export function connect(
  threadId: ThreadId,
  handlers: {
    /** `partial`: the projection holds only the latest turns; older messages come separately. */
    readonly onState: (
      projection: OrchestrationV2ThreadProjection | null,
      partial: boolean,
    ) => void;
    readonly onStatus: (status: ConnectionStatus) => void;
  },
): DuetConnection {
  const wsUrl = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws?orchestrationProtocol=${ORCHESTRATION_PROTOCOL_VERSION}`;
  let dispatchNow: ((command: DispatchCommand) => Promise<void>) | undefined;
  let callNow: Calls | undefined;
  let online = false;
  let waiters: Array<() => void> = [];
  const setStatus = (status: ConnectionStatus) => {
    online = status === "online";
    if (!online) {
      dispatchNow = undefined;
      callNow = undefined;
    }
    handlers.onStatus(status);
    if (online) {
      const ready = waiters;
      waiters = [];
      for (const wake of ready) wake();
    }
  };
  const whenOnline = (ms: number) =>
    online && dispatchNow !== undefined
      ? Promise.resolve()
      : withTimeout(new Promise<void>((resolve) => waiters.push(resolve)), ms);

  // Kept across reconnects so a phone coming back resumes after what it holds instead of
  // downloading the whole thread again.
  let state: ThreadStreamState = initialThreadStreamState;
  const session = Effect.gen(function* () {
    setStatus("connecting");
    const protocol = yield* Layer.build(
      RpcClient.layerProtocolSocket().pipe(
        Layer.provide(Socket.layerWebSocket(wsUrl)),
        Layer.provide(Socket.layerWebSocketConstructorGlobal),
        Layer.provide(RpcSerialization.layerJson),
      ),
    );
    const rpc = yield* RpcClient.make(WsRpcGroup).pipe(Effect.provideContext(protocol));
    const services = yield* Effect.context<never>();
    const dispatchHere = (command: DispatchCommand) =>
      Effect.runPromiseWith(services)(rpc["orchestration.dispatchCommand"](command)).then(
        () => undefined,
      );
    // The chat reads messages, runs and questions, never turn items, which are most of a long
    // thread's size: a bounded snapshot leaves out all but the latest turns' items.
    yield* rpc["orchestration.subscribeThread"]({
      threadId,
      // A resume sends no snapshot: this marker says when it has caught up.
      requestCompletionMarker: true,
      acceptBoundedSnapshot: true,
      acceptCompactTurnItems: true,
      acceptCompactItemBodies: true,
      ...(state.projection === null ? {} : { afterSequence: state.sequence }),
    }).pipe(
      Stream.runForEach((item) =>
        Effect.sync(() => {
          state = applyThreadStreamItem(state, item);
          if (item.kind === "snapshot" || item.kind === "synchronized") {
            dispatchNow = dispatchHere;
            callNow = {
              uploadSlot: (input) =>
                Effect.runPromiseWith(services)(rpc["attachments.createUploadUrl"](input)),
              assetUrl: (input) =>
                Effect.runPromiseWith(services)(rpc["assets.createUrl"](input)).then(
                  (result) => result.relativeUrl,
                ),
            };
            setStatus("online");
          }
          handlers.onState(state.projection, state.partial !== null);
        }),
      ),
    );
    // The server ended the stream (restart): reconnect through the retry below.
    return yield* Effect.fail("stream ended");
  }).pipe(
    Effect.scoped,
    Effect.tapError(() => Effect.sync(() => setStatus("offline"))),
    // oxlint-disable-next-line t3code/no-unbounded-retry -- a phone app reconnects for as long as it is open; backoff caps at 15 s
    Effect.retry(
      Schedule.exponential("1 second").pipe(
        Schedule.modifyDelay(({ duration }) =>
          Effect.succeed(Duration.min(duration, Duration.seconds(15))),
        ),
      ),
    ),
  );

  // Replacing the session also resets the backoff, so a phone coming back reconnects at once.
  let fiberScope = Scope.makeUnsafe();
  let closed = false;
  const start = () => {
    fiberScope = Scope.makeUnsafe();
    Effect.runFork(Effect.forkIn(session, fiberScope));
  };
  const reconnect = () => {
    if (closed) return;
    const old = fiberScope;
    setStatus("connecting");
    Effect.runFork(Scope.close(old, Exit.void));
    start();
  };
  start();

  let hiddenAt: number | null = null;
  const onVisibility = () => {
    // oxlint-disable-next-line effecttsgo/global-date -- browser lifecycle timing, outside an Effect runtime
    const now = Date.now();
    if (document.visibilityState === "hidden") {
      hiddenAt = now;
      return;
    }
    if (!online || (hiddenAt !== null && now - hiddenAt > RESUME_RECONNECT_AFTER_MS)) reconnect();
    hiddenAt = null;
  };
  const onOnline = () => reconnect();
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("online", onOnline);

  // The same command id on every attempt: the server applies a command once, so a retry after a
  // lost reply cannot send the message twice.
  const dispatch = async (command: DispatchCommand) => {
    let lastError: unknown = new Error("Chưa kết nối");
    for (let attempt = 0; attempt < SEND_ATTEMPTS; attempt += 1) {
      try {
        await whenOnline(15_000);
        const send = dispatchNow;
        if (send === undefined) continue;
        await withTimeout(send(command), SEND_TIMEOUT_MS);
        return;
      } catch (cause) {
        lastError = cause;
        if (closed) break;
        reconnect();
        await sleep(1_000);
      }
    }
    throw lastError instanceof Error && lastError.message !== "timeout"
      ? lastError
      : new Error("Chưa gửi được, mạng đang chập chờn. Thử lại nhé.");
  };
  const calls = async () => {
    await whenOnline(15_000);
    if (callNow === undefined) throw new Error("Chưa kết nối");
    return callNow;
  };
  // Asset addresses the server signs expire after an hour; reuse one well inside that.
  const urls = new Map<string, { readonly url: Promise<string>; readonly at: number }>();
  return {
    upload: async (file) => {
      const mimeType = file.type || "application/octet-stream";
      // A photo the model can see goes as an image; anything else (video, PDF, a huge photo)
      // goes as a file the agent opens from its path.
      const image =
        isProviderSendTurnSupportedImageMimeType(mimeType) &&
        file.size <= PROVIDER_SEND_TURN_MAX_IMAGE_BYTES;
      const name = file.name.trim() || (image ? "anh.jpg" : "tep");
      const slot = await (
        await calls()
      ).uploadSlot(
        image
          ? { type: "image", name, mimeType: mimeType as "image/png", sizeBytes: file.size }
          : { type: "file", name, mimeType, sizeBytes: file.size },
      );
      // oxlint-disable-next-line effecttsgo/global-fetch -- sends a file's bytes from a React handler, outside an Effect runtime.
      const response = await fetch(slot.relativeUrl, {
        method: "POST",
        headers: { "content-type": mimeType },
        credentials: "same-origin",
        body: file,
      });
      if (!response.ok) throw new Error(`Không tải được ${name} lên (${response.status})`);
      return image
        ? { type: "image", id: slot.attachmentId, name, mimeType, sizeBytes: file.size }
        : { type: "file", id: slot.attachmentId, name, mimeType, sizeBytes: file.size };
    },
    attachmentUrl: (attachment, fresh = false) => {
      const known = urls.get(attachment.id);
      // oxlint-disable-next-line effecttsgo/global-date -- browser-side cache age, outside an Effect runtime
      const now = Date.now();
      if (!fresh && known !== undefined && now - known.at < URL_REUSE_MS) return known.url;
      const url = calls().then((api) =>
        api.assetUrl({
          resource: {
            _tag: "attachment",
            attachmentId: attachment.id,
            fileName: attachment.name,
            mimeType: attachment.mimeType,
            disposition: attachment.type === "image" ? "inline" : "attachment",
          },
        }),
      );
      urls.set(attachment.id, { url, at: now });
      url.catch(() => urls.delete(attachment.id));
      return url;
    },
    send: (text, delivery, target, attachments = []) => {
      const id = newId();
      return dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(`duet:${id}`),
        threadId: target === undefined ? threadId : ThreadId.make(target),
        messageId: MessageId.make(`duet:${id}`),
        text,
        attachments,
        createdBy: "user",
        creationSource: "web",
        ...(delivery === "queue"
          ? { dispatchMode: { type: "queue_after_active" } as const }
          : delivery === "steer"
            ? {
                dispatchMode: { type: "start_immediately" } as const,
                deliveryIntent: "auto" as const,
              }
            : { dispatchMode: { type: "start_immediately" } as const }),
      });
    },
    rename: (target, title) =>
      dispatch({
        type: "thread.metadata.update",
        commandId: CommandId.make(`duet:${newId()}`),
        threadId: ThreadId.make(target),
        title,
      }),
    forkSideChat: async (source) => {
      const target = `duet-aside:${newId()}`;
      await dispatch({
        type: "thread.fork",
        commandId: CommandId.make(`duet:${newId()}`),
        createdBy: "user",
        creationSource: "web",
        sourceThreadId: ThreadId.make(source),
        targetThreadId: ThreadId.make(target),
        sourcePoint: { type: "latest_stable" },
        sideChat: true,
        title: "Hỏi riêng",
      });
      return target;
    },
    stop: (target, runId) =>
      dispatch({
        type: "run.interrupt",
        commandId: CommandId.make(`duet:${newId()}`),
        threadId: ThreadId.make(target),
        runId: RunId.make(runId),
        reason: "openduet: stopped by the user",
      }),
    cancelQueued: (target, runId) =>
      dispatch({
        type: "queued-run.cancel",
        commandId: CommandId.make(`duet:${newId()}`),
        threadId: ThreadId.make(target),
        runId: RunId.make(runId),
      }),
    answer: (requestId, answers, attachmentsByQuestionId) =>
      dispatch({
        type: "runtime-request.respond",
        commandId: CommandId.make(`duet:${newId()}`),
        threadId,
        requestId,
        answers,
        // The contract takes images and files only; the uploader makes nothing else.
        ...(attachmentsByQuestionId === undefined
          ? {}
          : {
              attachmentsByQuestionId: attachmentsByQuestionId as Record<
                string,
                ReadonlyArray<Exclude<ChatAttachment, { readonly type: string & {} }>>
              >,
            }),
      }),
    decide: (threadId, requestId, approve) =>
      dispatch({
        type: "runtime-request.respond",
        commandId: CommandId.make(`duet:${newId()}`),
        threadId: ThreadId.make(threadId),
        requestId: RuntimeRequestId.make(requestId),
        decision: approve ? "accept" : "decline",
      }),
    close: () => {
      closed = true;
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", onOnline);
      Effect.runFork(Scope.close(fiberScope, Exit.void));
    },
  };
}
