// Small same-origin HTTP calls (apps/server/src/duet/http.ts). Plain fetch: no Effect runtime here.
/* oxlint-disable effecttsgo/global-fetch -- browser-side calls from React handlers, outside an Effect runtime */

export interface DuetTask {
  readonly threadId: string;
  readonly title: string;
  readonly status: "running" | "waiting" | "done" | "failed" | "stopped" | "idle";
  readonly stuck: boolean;
  readonly startedAt: string | null;
  readonly completedAt: string | null;
  readonly approval: {
    readonly requestId: string;
    readonly kind: string;
    readonly detail: string | null;
  } | null;
}

export async function fetchTasks(): Promise<ReadonlyArray<DuetTask>> {
  const response = await fetch("/api/duet/tasks", { credentials: "same-origin" });
  if (!response.ok) return [];
  const body = (await response.json()) as { tasks?: ReadonlyArray<DuetTask> };
  return body.tasks ?? [];
}

export type PushState = "unsupported" | "off" | "on" | "denied";

const pushSupported = () =>
  "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

export async function currentPushState(): Promise<PushState> {
  if (!pushSupported()) return "unsupported";
  if (Notification.permission === "denied") return "denied";
  const registration = await navigator.serviceWorker.ready;
  const subscription = await registration.pushManager.getSubscription();
  if (subscription === null) return "off";
  // Re-register on every open: the server may have dropped it, or this is a new server.
  await postSubscription(subscription);
  return "on";
}

async function postSubscription(subscription: PushSubscription) {
  await fetch("/api/duet/push/subscribe", {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(subscription.toJSON()),
  });
}

/** Must run from a tap: browsers only show the permission prompt for a user gesture. */
export async function enablePush(): Promise<PushState> {
  if (!pushSupported()) return "unsupported";
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return permission === "denied" ? "denied" : "off";
  const keyResponse = await fetch("/api/duet/push/key", { credentials: "same-origin" });
  const { publicKey } = (await keyResponse.json()) as { publicKey: string };
  const registration = await navigator.serviceWorker.ready;
  const subscription = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: base64UrlToBytes(publicKey),
  });
  await postSubscription(subscription);
  return "on";
}

function base64UrlToBytes(text: string) {
  const base64 = text.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}
