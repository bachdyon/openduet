// One WebSocket RPC connection to the openduet server, scoped to one secretary session: the main
// one or a channel's.
// The session cookie (same origin) authenticates it; a pairing token in the URL hash mints that cookie.
import {
  CommandId,
  MessageId,
  ORCHESTRATION_PROTOCOL_VERSION,
  type OrchestrationV2ThreadProjection,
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

type DispatchCommand = Parameters<
  RpcClient.FromGroup<typeof WsRpcGroup>["orchestration.dispatchCommand"]
>[0];

export type ConnectionStatus = "connecting" | "online" | "offline" | "signed-out";

export interface DuetConnection {
  /** `busy`: a run is active, so the message waits for it instead of starting now. */
  readonly send: (text: string, busy: boolean, threadId?: string) => Promise<void>;
  readonly answer: (requestId: RuntimeRequestId, answers: Record<string, string>) => Promise<void>;
  /** Approves or declines a sub-session's permission request; only the user may do this. */
  readonly decide: (threadId: string, requestId: string, approve: boolean) => Promise<void>;
  readonly close: () => void;
}

// oxlint-disable-next-line effecttsgo/crypto-random-uuid -- ids for commands sent from React handlers, outside an Effect runtime.
const newId = () => crypto.randomUUID();

/** Redeems `#token=...` (a one-time pairing token) for a session cookie, then clears the hash. */
export async function redeemPairingToken(): Promise<void> {
  const token = new URLSearchParams(location.hash.slice(1)).get("token");
  if (token === null) return;
  history.replaceState(null, "", location.pathname);
  // oxlint-disable-next-line effecttsgo/global-fetch -- one same-origin call before any Effect runtime exists.
  await fetch("/api/auth/browser-session", {
    method: "POST",
    headers: { "content-type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify({ credential: token }),
  });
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
    readonly onState: (projection: OrchestrationV2ThreadProjection | null) => void;
    readonly onStatus: (status: ConnectionStatus) => void;
  },
): DuetConnection {
  const wsUrl = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws?orchestrationProtocol=${ORCHESTRATION_PROTOCOL_VERSION}`;
  let dispatchNow: ((command: DispatchCommand) => Promise<void>) | undefined;
  let online = false;
  let waiters: Array<() => void> = [];
  const setStatus = (status: ConnectionStatus) => {
    online = status === "online";
    if (!online) dispatchNow = undefined;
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
    let state: ThreadStreamState = initialThreadStreamState;
    yield* rpc["orchestration.subscribeThread"]({ threadId }).pipe(
      Stream.runForEach((item) =>
        Effect.sync(() => {
          state = applyThreadStreamItem(state, item);
          if (item.kind === "snapshot" || item.kind === "synchronized") {
            dispatchNow = dispatchHere;
            setStatus("online");
          }
          handlers.onState(state.projection);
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
  return {
    send: (text, busy, target) => {
      const id = newId();
      return dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(`duet:${id}`),
        threadId: target === undefined ? threadId : ThreadId.make(target),
        messageId: MessageId.make(`duet:${id}`),
        text,
        attachments: [],
        createdBy: "user",
        creationSource: "web",
        dispatchMode: busy ? { type: "queue_after_active" } : { type: "start_immediately" },
      });
    },
    answer: (requestId, answers) =>
      dispatch({
        type: "runtime-request.respond",
        commandId: CommandId.make(`duet:${newId()}`),
        threadId,
        requestId,
        answers,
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
