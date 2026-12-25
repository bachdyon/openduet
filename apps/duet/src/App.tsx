import {
  type ChatAttachment,
  type OrchestrationV2ThreadProjection,
  ThreadId,
} from "@t3tools/contracts";
import {
  derivePendingThreadRequests,
  type ThreadPendingUserInput,
} from "@t3tools/client-runtime/state/thread-requests";
import * as DateTime from "effect/DateTime";
import {
  Fragment,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import {
  AGENT_LABEL,
  type AgentProject,
  type AgentSession,
  type AgentWork,
  type ChannelInput,
  type ChannelState,
  currentPushState,
  type DuetProvider,
  type DuetUsage,
  type DuetTask,
  type DuetTaskMessage,
  enablePush,
  fetchAgentSession,
  fetchAgentWork,
  fetchChannels,
  fetchProviders,
  fetchTaskMessages,
  fetchTaskThread,
  fixSpeech,
  fetchTasks,
  fetchThreadHistory,
  type ThreadHistory,
  openChannelSession,
  type PushState,
  makeAgentProject,
  removeChannel,
  saveChannel,
  saveTodoTap,
  setTodoDone,
} from "./api.ts";
import {
  type ConnectionStatus,
  connect,
  type DuetConnection,
  isSignedIn,
  MAIN_THREAD_ID,
  redeemPairingToken,
  type SignInRefusal,
  signInAsOwner,
} from "./connection.ts";
import {
  HashMark,
  Icon,
  type IconName,
  MARK_TONES,
  markFill,
  ProviderMark,
  providerName,
} from "./icons.tsx";
import { canDictate, useDictation } from "./dictation.ts";
import { findResources, findResult, type Resource, VIDEO_FILE } from "./result.ts";
import { RichText } from "./RichText.tsx";
import {
  ATTACHMENTS_ONLY,
  buildChannels,
  buildTimeline,
  launchedBy,
  buildTodos,
  type Channel,
  channelPrefix,
  MAIN_CHANNEL_ID,
  type MainMessage,
  splitReport,
  type Todo,
  todoId,
  taskLabel,
  taskTone,
} from "./timeline.ts";

const ACTIVE_RUN = new Set(["preparing", "queued", "starting", "running", "waiting"]);
/** A run that has begun: a queued one is taken back from its own bubble, not with Stop. */
const RUN_STOPPABLE = new Set(["preparing", "starting", "running", "waiting"]);

type Tab = "chat" | "todo" | "machine";

const clock = new Intl.DateTimeFormat("vi-VN", { hour: "2-digit", minute: "2-digit" });
const day = new Intl.DateTimeFormat("vi-VN", { dateStyle: "short" });
const ago = (iso: string | null) => {
  if (iso === null) return "";
  const at = Date.parse(iso);
  // oxlint-disable-next-line effecttsgo/global-date -- a display label computed in render, outside an Effect runtime
  const now = Date.now();
  const minutes = Math.round((now - at) / 60_000);
  if (minutes < 1) return "vừa nãy";
  if (minutes < 60) return `${minutes} phút trước`;
  if (day.format(at) === day.format(now)) return `lúc ${clock.format(at)}`;
  const days = Math.max(1, Math.round(minutes / (24 * 60)));
  return days === 1 ? `hôm qua lúc ${clock.format(at)}` : `${days} ngày trước`;
};

// One clock for every message time, ticking twice a minute while any is on screen.
const minuteTick = {
  now: 0,
  listeners: new Set<() => void>(),
  timer: 0,
};
const onMinute = (listener: () => void) => {
  minuteTick.listeners.add(listener);
  if (minuteTick.listeners.size === 1) {
    minuteTick.timer = window.setInterval(() => {
      minuteTick.now = 0;
      for (const notify of minuteTick.listeners) notify();
    }, 30_000);
  }
  return () => {
    minuteTick.listeners.delete(listener);
    if (minuteTick.listeners.size > 0) return;
    window.clearInterval(minuteTick.timer);
    minuteTick.now = 0;
  };
};

// Read once per tick (0 marks it stale), so every render within a tick sees the same time.
const readMinute = () => {
  // oxlint-disable-next-line effecttsgo/global-date -- a display clock outside an Effect runtime
  if (minuteTick.now === 0) minuteTick.now = Date.now();
  return minuteTick.now;
};

/** "vài giây trước", "4 giờ trước", "1 ngày 20 giờ trước", "3 ngày trước". */
const timeAgo = (at: number, now: number) => {
  const minutes = Math.floor(Math.max(0, now - at) / 60_000);
  if (minutes < 1) return "vài giây trước";
  if (minutes < 60) return `${minutes} phút trước`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} giờ trước`;
  const days = Math.floor(hours / 24);
  const rest = hours % 24;
  return days < 3 && rest > 0 ? `${days} ngày ${rest} giờ trước` : `${days} ngày trước`;
};

/** The line under a message: when it was sent, and a button to copy its text. */
function MessageTime(props: {
  readonly at: number;
  readonly mine?: boolean;
  readonly copy?: string;
  /** Given under a message whose turn failed: sends it again. */
  readonly onRetry?: (() => void) | undefined;
}) {
  const now = useSyncExternalStore(onMinute, readMinute);
  const [copied, setCopied] = useState(false);
  const dated = Number.isFinite(props.at) && props.at > 0;
  const copy = props.copy?.trim() ?? "";
  if (!dated && copy === "") return null;
  return (
    <div className={`msg-time${props.mine ? " mine" : ""}`}>
      {dated ? <span>{timeAgo(props.at, now)}</span> : null}
      {copy === "" ? null : (
        <button
          type="button"
          className="msg-copy"
          aria-label={copied ? "Đã sao chép" : "Sao chép"}
          onClick={() => {
            void copyText(copy).then((ok) => {
              setCopied(ok);
              // oxlint-disable-next-line effecttsgo/global-timers -- shows the tick for a moment
              if (ok) setTimeout(() => setCopied(false), 1500);
            });
          }}
        >
          <Icon name={copied ? "check" : "copy"} size={15} />
        </button>
      )}
      {props.onRetry === undefined ? null : (
        <button
          type="button"
          className="msg-copy"
          aria-label="Gửi lại tin này"
          onClick={props.onRetry}
        >
          <Icon name="refresh" size={15} />
        </button>
      )}
    </div>
  );
}

/** How long a running session has been at it: "vừa nãy" would read as finished. */
const runningFor = (iso: string | null) => {
  if (iso === null) return "";
  // oxlint-disable-next-line effecttsgo/global-date -- a display label computed in render, outside an Effect runtime
  const minutes = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (minutes < 1) return "vừa bắt đầu";
  if (minutes < 60) return `đã ${minutes} phút`;
  return `từ ${ago(iso)}`;
};

/** What a sub-session asks leave for, as the push notification says it. */
const APPROVAL_LABEL: Record<string, string> = {
  command: "chạy lệnh",
  "file-read": "đọc file",
  "file-change": "sửa file",
  "mcp-elicitation": "dùng công cụ MCP",
  permission: "quyền truy cập",
};
const approvalLabel = (kind: string) => APPROVAL_LABEL[kind] ?? kind;

// Remembers which finished sub-sessions the user has opened, to mark the rest as new.
/** Wide enough for channels, chat and an open session side by side. */
const WIDE = "(min-width: 1100px)";
const watchWide = (onChange: () => void) => {
  const query = matchMedia(WIDE);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
};
const isWide = () => matchMedia(WIDE).matches;
const SIDE_KEY = "openduet.sideWidth";
const PANEL_KEY = "openduet.panelWidth";
const TODO_TAP_KEY = "openduet.todoTap";
const HINTS_KEY = "openduet.hints";
const HINTS_EVENT = "openduet:hints";
const watchHints = (onChange: () => void) => {
  window.addEventListener(HINTS_EVENT, onChange);
  return () => window.removeEventListener(HINTS_EVENT, onChange);
};
const readHints = () => localStorage.getItem(HINTS_KEY) === "on";
const setHints = (on: boolean) => {
  localStorage.setItem(HINTS_KEY, on ? "on" : "off");
  window.dispatchEvent(new Event(HINTS_EVENT));
};
/** Widths the user dragged to last time, as the app's CSS variables. */
const storedWidths = () => {
  const widths: Record<string, string> = {};
  const side = Number(localStorage.getItem(SIDE_KEY));
  const panel = Number(localStorage.getItem(PANEL_KEY));
  if (side > 0) widths["--side-w"] = `${side}px`;
  if (panel > 0) widths["--panel-w"] = `${panel}px`;
  return widths;
};

/** A drag handle on a column edge; it writes the width straight to the app, not through React. */
function Resizer(props: { readonly edge: "side" | "panel" }) {
  const name = props.edge === "side" ? "--side-w" : "--panel-w";
  const key = props.edge === "side" ? SIDE_KEY : PANEL_KEY;
  const widthAt = (x: number, app: HTMLElement) => {
    if (props.edge === "side") return Math.round(Math.min(Math.max(x, 220), 440));
    const side = app.querySelector(".drawer")?.getBoundingClientRect().width ?? 300;
    const most = Math.max(360, innerWidth - side - 440);
    return Math.round(Math.min(Math.max(innerWidth - x, 360), most));
  };
  return (
    <div
      className={`resizer ${props.edge}`}
      role="separator"
      aria-orientation="vertical"
      aria-label="Kéo để đổi độ rộng, bấm đúp để về mặc định"
      onPointerDown={(event) => {
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        event.currentTarget.classList.add("dragging");
      }}
      onPointerMove={(event) => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
        const app = event.currentTarget.parentElement;
        if (app === null) return;
        app.style.setProperty(name, `${widthAt(event.clientX, app)}px`);
      }}
      onPointerUp={(event) => {
        event.currentTarget.classList.remove("dragging");
        const app = event.currentTarget.parentElement;
        if (app === null) return;
        localStorage.setItem(key, String(widthAt(event.clientX, app)));
      }}
      onDoubleClick={(event) => {
        event.currentTarget.parentElement?.style.removeProperty(name);
        localStorage.removeItem(key);
      }}
    />
  );
}

const SEEN_KEY = "openduet.seen";
const LIST_SEEN_KEY = "openduet.sessionsListSeenAt";
const CHANNEL_KEY = "openduet.channel";
const loadSeen = (): Record<string, string> => {
  try {
    return JSON.parse(localStorage.getItem(SEEN_KEY) ?? "{}") as Record<string, string>;
  } catch {
    return {};
  }
};
const isUnread = (task: DuetTask, seen: Record<string, string>) =>
  task.completedAt !== null && (seen[task.threadId] ?? "") < task.completedAt;

export function App() {
  const [auth, setAuth] = useState<"checking" | "in" | "out">("checking");
  const [refusal, setRefusal] = useState<SignInRefusal>("unknown");
  const [status, setStatus] = useState<ConnectionStatus>("connecting");
  const [view, setView] = useState<{
    readonly threadId: string;
    readonly projection: OrchestrationV2ThreadProjection | null;
    readonly partial: boolean;
  } | null>(null);
  const [olderMessages, setOlderMessages] = useState<{
    readonly threadId: string;
    readonly history: ThreadHistory;
  } | null>(null);
  const [connection, setConnection] = useState<DuetConnection | null>(null);
  // Channel id to its secretary session, as the server opened it.
  const [sessions, setSessions] = useState<Record<string, string>>({});
  // Channel id to what its secretary is told about itself, for a session's first message.
  const [briefs, setBriefs] = useState<Record<string, string>>({});
  const [tasks, setTasks] = useState<ReadonlyArray<DuetTask>>([]);
  const [push, setPush] = useState<PushState>("unsupported");
  // Kept for the tab's life, so the refresh button reloads into the same screen.
  const [tab, setTabState] = useState<Tab>(
    () => (sessionStorage.getItem("openduet.tab") as Tab | null) ?? "chat",
  );
  const setTab = (next: Tab) => {
    sessionStorage.setItem("openduet.tab", next);
    setTabState(next);
  };
  const [channelKey, setChannelKeyState] = useState(
    () => localStorage.getItem(CHANNEL_KEY) ?? MAIN_CHANNEL_ID,
  );
  const setChannelKey = (id: string) => {
    localStorage.setItem(CHANNEL_KEY, id);
    setChannelKeyState(id);
  };
  const [drawer, setDrawer] = useState(false);
  const wide = useSyncExternalStore(watchWide, isWide);
  const [widths] = useState(storedWidths);
  const farFromEnd = usePageFarFromEnd();
  const [sessionsOpen, setSessionsOpen] = useState(false);
  // Read when a screen that shows it opens, not polled: the server keeps it fresh.
  const [agentWork, setAgentWork] = useState<AgentWork | null>(null);
  const [agentOpen, setAgentOpen] = useState<AgentSession | null>(null);
  const loadAgentWork = () => void fetchAgentWork().then(setAgentWork, () => undefined);
  const [outbox, setOutbox] = useState<ReadonlyArray<Outgoing>>([]);
  const [openTask, setOpenTaskState] = useState<string | null>(() =>
    sessionStorage.getItem("openduet.openTask"),
  );
  const setOpenTask = (threadId: string | null) => {
    if (threadId === null) sessionStorage.removeItem("openduet.openTask");
    else sessionStorage.setItem("openduet.openTask", threadId);
    setOpenTaskState(threadId);
  };
  const [seen, setSeen] = useState(loadSeen);
  // One draft per channel: a draft typed for one secretary must not be sent to another.
  const [drafts, setDrafts] = useState(takeChatDrafts);
  const [todoDraft, setTodoDraft] = useState(() => takeDraft("todo"));
  const [stored, setStored] = useState<ChannelState>({
    channels: [],
    hiddenProjects: [],
    doneTodos: [],
    projects: [],
  });
  // Until both lists arrive, a remembered channel missing from them may just not be loaded yet.
  const [loaded, setLoaded] = useState({ tasks: false, channels: false });
  const [channelSheet, setChannelSheet] = useState<"new" | "edit" | null>(null);
  const [resourcesOpen, setResourcesOpen] = useState(false);
  const [exitWarned, setExitWarned] = useState(false);
  // What the phone's Back does now: close the top layer, or say one more Back leaves the app.
  const closeTop = useEffectEvent(() => {
    if (drawer) setDrawer(false);
    else if (openTask !== null) setOpenTask(null);
    else if (agentOpen !== null) setAgentOpen(null);
    else if (channelSheet !== null) setChannelSheet(null);
    else if (resourcesOpen) setResourcesOpen(false);
    else if (sessionsOpen) setSessionsOpen(false);
    else if (tab !== "chat") setTab("chat");
    else return false;
    return true;
  });
  // A guard entry sits over the app's first one, so a stray swipe lands on the guard instead of
  // closing the app. Leaving it closes a layer and puts it back; with nothing open, the warning
  // shows and the next Back within a moment really leaves.
  useEffect(() => {
    const guard = () => history.pushState({ openduet: "guard" }, "");
    if (historyMark() !== "guard" && shownPicture() === null) {
      history.replaceState({ openduet: "root" }, "");
      guard();
    }
    let rearm: ReturnType<typeof setTimeout> | undefined;
    const onPop = () => {
      if (historyMark() !== "root") return;
      if (closeTop()) {
        guard();
        return;
      }
      setExitWarned(true);
      clearTimeout(rearm);
      // oxlint-disable-next-line effecttsgo/global-timers -- a React display timer, outside an Effect runtime
      rearm = setTimeout(() => {
        setExitWarned(false);
        if (historyMark() === "root") guard();
      }, EXIT_WINDOW_MS);
    };
    addEventListener("popstate", onPop);
    return () => {
      clearTimeout(rearm);
      removeEventListener("popstate", onPop);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void redeemPairingToken()
      .then(isSignedIn)
      .then(async (signedIn) => {
        if (signedIn) return true;
        const refusal = await signInAsOwner();
        if (refusal !== null) {
          setRefusal(refusal);
          return false;
        }
        return isSignedIn();
      })
      .then((signedIn) => {
        if (cancelled) return;
        setAuth(signedIn ? "in" : "out");
        if (!signedIn) return;
        void currentPushState().then(setPush);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const signedIn = auth === "in";
  const refreshTasks = () => fetchTasks().then(setTasks, () => undefined);
  const refreshChannels = () => fetchChannels().then(setStored, () => undefined);

  // Polls the sub-session list while the app is on screen, and at once when it comes back.
  useEffect(() => {
    if (!signedIn) return;
    let stopped = false;
    let channelsLoaded = false;
    const load = () => {
      if (document.visibilityState !== "visible") return;
      fetchTasks().then(
        (next) => {
          if (stopped) return;
          setTasks(next);
          setLoaded((current) => ({ ...current, tasks: true }));
        },
        () => undefined,
      );
      if (channelsLoaded) return;
      fetchChannels().then(
        (next) => {
          if (stopped) return;
          channelsLoaded = true;
          setStored(next);
          setLoaded((current) => ({ ...current, channels: true }));
        },
        () => undefined,
      );
    };
    load();
    // oxlint-disable-next-line effecttsgo/global-timers -- a React polling loop, outside an Effect runtime
    const timer = setInterval(load, 10_000);
    document.addEventListener("visibilitychange", load);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", load);
    };
  }, [signedIn]);

  const found = buildChannels(tasks, 0, stored).find((candidate) => candidate.id === channelKey);
  const channelPending = found === undefined && !(loaded.tasks && loaded.channels);
  const channelId = found?.id ?? MAIN_CHANNEL_ID;
  const threadId = channelPending
    ? undefined
    : channelId === MAIN_CHANNEL_ID
      ? MAIN_THREAD_ID
      : sessions[channelId];
  // A view from another channel's session never shows under this channel's name.
  const projection = view !== null && view.threadId === threadId ? view.projection : null;
  const liveMessages = useMemo<ReadonlyArray<MainMessage>>(() => {
    // The server records an answer to the secretary's question as a user message restating every
    // question; the chat shows just what the user chose or wrote.
    const older =
      olderMessages !== null && olderMessages.threadId === threadId ? olderMessages.history : null;
    const answered = [
      ...(projection?.runtimeRequests ?? []).flatMap((request) =>
        request.kind === "user_input" &&
        request.status === "resolved" &&
        request.answers !== undefined
          ? [request.answers]
          : [],
      ),
      ...(older?.answers ?? []),
    ];
    const answerOf = (text: string) => {
      const answers = answered.find((candidate) => {
        const asked = Object.keys(candidate);
        return asked.length > 0 && asked.every((question) => text.includes(question));
      });
      if (answers === undefined) return null;
      const chosen = Object.values(answers).filter(
        (value): value is string =>
          typeof value === "string" && value.trim() !== "" && value !== UNANSWERED,
      );
      return {
        asked: Object.keys(answers).join("\n\n"),
        text: [...new Set(chosen)].join(" · ") || text,
      };
    };
    const live = (projection?.messages ?? [])
      .filter(
        (message) =>
          message.role !== "system" &&
          (message.text.trim() !== "" || message.attachments.length > 0),
      )
      .map((message) => ({
        id: message.id as string,
        role: message.role === "assistant" ? ("assistant" as const) : ("user" as const),
        authored: message.createdBy === "user",
        text: message.text,
        attachments: message.attachments,
        at: DateTime.toEpochMillis(message.createdAt),
      }));
    const liveIds = new Set(live.map((message) => message.id));
    const before = (older?.messages ?? [])
      .filter((message) => !liveIds.has(message.id))
      .map((message) => ({
        id: message.id,
        role: message.role,
        authored: message.authored,
        text: message.text,
        attachments: message.attachments,
        at: Date.parse(message.createdAt),
      }));
    return [...before, ...live]
      .flatMap((message) => {
        const at = message.at;
        const answer = message.authored ? answerOf(message.text) : null;
        const shown = {
          id: message.id,
          role: message.role,
          authored: message.authored,
          text: answer?.text ?? message.text,
          attachments: message.attachments,
          at,
        };
        // The question stays in the chat once answered, right above the answer.
        return answer === null
          ? [shown]
          : [
              {
                id: `${message.id}:asked`,
                role: "assistant" as const,
                authored: false,
                text: answer.asked,
                at: at - 1,
              },
              shown,
            ];
      })
      .toSorted((a, b) => a.at - b.at);
  }, [projection, olderMessages, threadId]);
  // Until the server answers, the chat shows what this phone last saw of it.
  const messages =
    projection === null && threadId !== undefined ? keptChat(threadId) : liveMessages;
  useEffect(() => {
    if (threadId === undefined || projection === null) return;
    // oxlint-disable-next-line effecttsgo/global-timers -- a React debounce for a storage write, outside an Effect runtime
    const timer = setTimeout(() => keepChat(threadId, liveMessages), 1_500);
    return () => clearTimeout(timer);
  }, [threadId, projection, liveMessages]);
  const busy = projection?.runs.some((run) => ACTIVE_RUN.has(run.status)) ?? false;
  const runningId = projection?.runs.find((run) => RUN_STOPPABLE.has(run.status))?.id ?? null;
  // A question answered by message stays "pending" after its run ends; once the user has written
  // anything since, it is moot, and showing it would hide that the secretary is working.
  const lastAuthored = messages.findLast((message) => message.authored)?.at ?? 0;
  const questions =
    projection === null
      ? []
      : derivePendingThreadRequests(projection).userInputs.filter(
          (request) => !request.dismissible || Date.parse(request.createdAt) > lastAuthored,
        );
  const channels = buildChannels(tasks, questions.length, stored);
  const channel = channels.find((candidate) => candidate.id === channelId) ?? channels[0]!;
  const approvals = tasks.filter((task) => task.approval !== null);
  const { todos, reported, summaries } = buildTodos(messages, tasks, threadId);

  // Each channel talks to its own secretary session; the server opens it the first time.
  const channelTitle = channel.title;
  useEffect(() => {
    if (!signedIn || channelPending || threadId !== undefined) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const open = () => {
      openChannelSession(channel.id, channelTitle).then(
        (opened) => {
          if (stopped) return;
          setSessions((current) => ({ ...current, [channel.id]: opened.threadId }));
          setBriefs((current) => ({ ...current, [channel.id]: opened.brief }));
        },
        () => {
          // oxlint-disable-next-line effecttsgo/global-timers -- a React retry while the server's providers start, outside an Effect runtime
          if (!stopped) timer = setTimeout(open, 5_000);
        },
      );
    };
    open();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [signedIn, channelPending, threadId, channel.id, channelTitle]);

  useEffect(() => {
    if (threadId === undefined) return;
    // The connection reaches state through its callbacks, which arrive after connect returns.
    let opened: DuetConnection | null = null;
    opened = connect(ThreadId.make(threadId), {
      onState: (projection, partial) => setView({ threadId, projection, partial }),
      onStatus: (next) => {
        setStatus(next);
        if (opened !== null) setConnection(opened);
      },
    });
    return () => {
      opened?.close();
      setConnection(null);
    };
  }, [threadId]);
  // A bounded snapshot holds the latest turns; the messages before them load once beside it.
  const historyNeeded =
    view !== null && view.threadId === threadId && view.partial && view.projection !== null;
  const historySeq = historyNeeded ? (view.projection?.messages[0]?.id ?? "") : null;
  useEffect(() => {
    if (threadId === undefined || historySeq === null) return;
    let stopped = false;
    void fetchThreadHistory(threadId).then((next) => {
      if (!stopped && next !== null) setOlderMessages({ threadId, history: next });
    });
    return () => {
      stopped = true;
    };
  }, [threadId, historySeq]);
  const doneTodos = new Set(stored.doneTodos);
  const openTodos = todos.filter((todo) => !doneTodos.has(todo.id));
  const toggleTodo = (id: string) => {
    const done = !doneTodos.has(id);
    setStored((current) => ({
      ...current,
      doneTodos: done
        ? [...current.doneTodos, id]
        : current.doneTodos.filter((other) => other !== id),
    }));
    void setTodoDone(id, done).catch(() => refreshChannels());
  };
  // A dismissed suggestion is done for the todo list and, under `x:`, hidden from the chat too.
  const dismissTodo = (id: string) => {
    const ids = [id, `x:${id}`].filter((other) => !doneTodos.has(other));
    setStored((current) => ({ ...current, doneTodos: [...current.doneTodos, ...ids] }));
    for (const other of ids) void setTodoDone(other, true).catch(() => refreshChannels());
  };
  // Sends from the chat box, showing the message at once instead of after the server echoes it.
  // A session with no messages yet has not been told it is this channel's secretary.
  const firstOfSession = (channelId: string) => {
    const brief = briefs[channelId] ?? "";
    return brief !== "" && messages.length === 0 && !busy ? `${brief}\n\n` : "";
  };
  const sendChat = (typed: string, attachments: ReadonlyArray<ChatAttachment> = []) => {
    if (connection === null) return Promise.reject(new Error("Chưa kết nối"));
    const text = typed === "" ? ATTACHMENTS_ONLY : typed;
    const entry: Outgoing = {
      // oxlint-disable-next-line effecttsgo/crypto-random-uuid -- a local React key, outside an Effect runtime
      id: crypto.randomUUID(),
      threadId: threadId ?? "",
      text,
      attachments,
      seen: echoes(messages, text),
    };
    setOutbox((current) => [...current, entry]);
    // While the secretary waits on its question, a message would queue behind it unread: what the
    // user types is the answer, as "Other" would be.
    const live = questions.find((request) => !request.dismissible);
    if (live !== undefined) {
      return connection
        .answer(
          live.requestId,
          Object.fromEntries(
            live.questions.map((question, index) => [question.id, index === 0 ? text : UNANSWERED]),
          ),
          attachments.length === 0 || live.questions[0] === undefined
            ? undefined
            : { [live.questions[0].id]: attachments },
        )
        .catch((cause: unknown) => {
          setOutbox((current) => current.filter((item) => item.id !== entry.id));
          throw cause;
        });
    }
    return connection
      .send(
        channel.id === MAIN_CHANNEL_ID
          ? text
          : `${firstOfSession(channel.id)}${channelPrefix(channel)}${text}`,
        busy ? "queue" : "now",
        undefined,
        attachments,
      )
      .catch((cause: unknown) => {
        setOutbox((current) => current.filter((item) => item.id !== entry.id));
        throw cause;
      });
  };
  // Kept on the server so every device taps the same way; this device's copy covers loading.
  const todoTap =
    stored.todoTap ?? (localStorage.getItem(TODO_TAP_KEY) === "fill" ? "fill" : "send");
  const setTodoTap = (next: "send" | "fill") => {
    localStorage.setItem(TODO_TAP_KEY, next);
    setStored((current) => ({ ...current, todoTap: next }));
    void saveTodoTap(next).catch(() => refreshChannels());
  };
  const fillTodo = (text: string) => {
    goTab("chat");
    setDrafts((current) => ({ ...current, [channel.id]: text }));
    requestAnimationFrame(() => {
      const box = document.querySelector<HTMLTextAreaElement>(".bottom textarea");
      box?.focus();
      box?.setSelectionRange(text.length, text.length);
    });
  };
  const doTodo = (text: string) => {
    if (todoTap === "fill") return fillTodo(text);
    goTab("chat");
    // Sent as the user would type it; the secretary's instructions say what a tap means.
    void sendChat(text).catch(() => undefined);
  };
  // Filled but not sent is not started: the pill stays until the user sends it.
  const tapTodo = todoTap === "fill" ? () => undefined : toggleTodo;
  // The tab counts sessions that finished since the list was last looked at; rows keep their dot
  // until opened. Counting every unopened one grew forever, since reports arrive in the chat.
  const [listSeenAt, setListSeenAt] = useState(() => localStorage.getItem(LIST_SEEN_KEY) ?? "");
  const unread = tasks.filter(
    (task) => isUnread(task, seen) && task.completedAt !== null && task.completedAt > listSeenAt,
  ).length;
  const task = openTask === null ? null : (tasks.find((t) => t.threadId === openTask) ?? null);

  const markSeen = (threadId: string) => {
    const opened = tasks.find((t) => t.threadId === threadId);
    if (opened?.completedAt) {
      const next = { ...seen, [threadId]: opened.completedAt };
      localStorage.setItem(SEEN_KEY, JSON.stringify(next));
      setSeen(next);
    }
  };
  const openSession = (threadId: string) => {
    setResourcesOpen(false);
    markSeen(threadId);
    setOpenTask(threadId);
  };
  const decide = (target: DuetTask, approve: boolean) => {
    if (connection === null || target.approval === null) return Promise.resolve();
    return connection
      .decide(target.threadId, target.approval.requestId, approve)
      .then(refreshTasks);
  };
  const goTab = (next: Tab) => {
    setOpenTask(null);
    setSessionsOpen(false);
    setTab(next);
    window.scrollTo({ top: 0 });
  };

  if (auth === "checking") return <main className="center">Đang mở…</main>;
  if (auth === "out") {
    return (
      <main className="center">
        <Logo />
        <h1>openduet</h1>
        <p>
          {refusal === "other-account"
            ? "Thiết bị này đăng nhập Tailscale bằng tài khoản khác với máy chạy openduet. Đăng nhập Tailscale cùng tài khoản với máy đó rồi mở lại trang."
            : "Không nhận ra thiết bị này. Mở openduet qua Tailscale (cùng tài khoản với máy chạy openduet), hoặc mở localhost:5733/duet trên chính máy đó."}
        </p>
      </main>
    );
  }

  const panel = sessionsOpen || resourcesOpen || task !== null || agentOpen !== null;
  // On a wide screen sessions open beside the chat, so only the channel dialog covers it.
  const sheetOpen = channelSheet !== null || (panel && !wide);
  /** The channel for a folder: the one on its project, else "Mọi thứ". */
  const channelForRoot = (root: string) => {
    const project = stored.projects.find((candidate) => candidate.workspaceRoot === root);
    return (
      channels.find((candidate) => project !== undefined && candidate.projectId === project.id)
        ?.id ?? MAIN_CHANNEL_ID
    );
  };
  const roots = new Set(
    stored.projects
      .filter((project) => channels.some((candidate) => candidate.projectId === project.id))
      .map((project) => project.workspaceRoot),
  );
  // Folders the user works in elsewhere that no channel covers yet.
  const suggested = (agentWork?.projects ?? []).filter((project) => !roots.has(project.root));
  return (
    <div
      className={`app${wide ? " wide" : ""}${wide && panel ? " with-panel" : ""}${sheetOpen || (drawer && !wide) ? " locked" : ""}`}
      style={widths}
    >
      {wide ? <Resizer edge="side" /> : null}
      {wide && panel ? <Resizer edge="panel" /> : null}
      <ImageViewer />
      {exitWarned ? (
        <p className="exit-toast" role="status">
          Vuốt lại lần nữa để thoát
        </p>
      ) : null}
      <div className="main">
        {tab === "chat" ? (
          <ChatView
            key={channel.id}
            covered={sheetOpen || (drawer && !wide)}
            channel={channel}
            threadId={threadId}
            messages={messages}
            outgoing={outbox
              .filter(
                (item) => item.threadId === threadId && echoes(messages, item.text) <= item.seen,
              )
              .map((item) => ({ id: item.id, text: item.text, attachments: item.attachments }))}
            tasks={tasks}
            questions={questions}
            connection={connection}
            status={status}
            busy={busy}
            onMenu={() => setDrawer(true)}
            onChannelInfo={() => setChannelSheet("edit")}
            onResources={() => {
              // The panel holds one thing at a time; an open session would cover the list.
              setSessionsOpen(false);
              setOpenTask(null);
              setAgentOpen(null);
              setResourcesOpen(true);
            }}
            onRestart={(mode) =>
              openChannelSession(channel.id, channel.title, mode).then((opened) => {
                setSessions((current) => ({ ...current, [channel.id]: opened.threadId }));
                setBriefs((current) => ({ ...current, [channel.id]: opened.brief }));
              })
            }
            onOpenTask={openSession}
            onDecide={decide}
            currentTodos={new Set(todos.map((todo) => todo.id))}
            doneTodos={doneTodos}
            onToggleTodo={tapTodo}
            onDismissTodo={dismissTodo}
            onFillTodo={todoTap === "fill" ? undefined : fillTodo}
            onDoTodo={doTodo}
          />
        ) : null}
        {tab === "todo" ? (
          <TodoView
            key={channel.id}
            channel={channel}
            updating={busy}
            channels={channels}
            threadId={threadId}
            messages={messages}
            questions={questions}
            todos={todos}
            doneTodos={doneTodos}
            reported={reported}
            summaries={summaries}
            seen={seen}
            tasks={tasks}
            onMenu={() => setDrawer(true)}
            onToggleTodo={tapTodo}
            onDoTodo={doTodo}
            onOpenTask={openSession}
            onSeen={markSeen}
            onOpenChat={() => goTab("chat")}
            connection={connection}
          />
        ) : null}
        {tab === "machine" ? (
          <MachineView
            status={status}
            push={push}
            onEnablePush={() => void enablePush().then(setPush)}
            todoTap={todoTap}
            onTodoTap={setTodoTap}
            onMenu={() => setDrawer(true)}
          />
        ) : null}
      </div>

      {sessionsOpen ? (
        <SessionsSheet
          channel={channel}
          channels={channels}
          tasks={tasks}
          elsewhere={agentWork?.sessions ?? null}
          onOpenElsewhere={setAgentOpen}
          seen={seen}
          onClose={() => setSessionsOpen(false)}
          onOpen={openSession}
          onNew={() => {
            setSessionsOpen(false);
            setChannelKey(MAIN_CHANNEL_ID);
            setTab("chat");
            setDrafts((current) => ({ ...current, [MAIN_CHANNEL_ID]: "Mở một phiên mới để " }));
          }}
        />
      ) : null}
      {resourcesOpen ? (
        <ResourcesSheet
          key={channel.id}
          messages={messages}
          connection={connection}
          onClose={() => setResourcesOpen(false)}
        />
      ) : null}
      {channelSheet !== null ? (
        <ChannelDialog
          channel={channelSheet === "edit" && channel.id !== MAIN_CHANNEL_ID ? channel : null}
          projects={stored.projects}
          suggested={suggested}
          onClose={() => setChannelSheet(null)}
          onSave={(input) =>
            saveChannel(input).then((saved) => {
              void refreshChannels();
              setChannelKey(saved.id);
              setChannelSheet(null);
              goTab("chat");
            })
          }
          onRemove={() =>
            removeChannel(channel.id, channel.projectId).then(() => {
              void refreshChannels();
              setChannelKey(MAIN_CHANNEL_ID);
              setChannelSheet(null);
            })
          }
        />
      ) : null}
      {agentOpen !== null ? (
        <AgentSessionSheet
          key={agentOpen.id}
          session={agentOpen}
          channelTitle={
            channels.find((candidate) => candidate.id === channelForRoot(agentOpen.root))?.title ??
            "Mọi thứ"
          }
          onBack={() => setAgentOpen(null)}
          onContinue={() => {
            const target = channelForRoot(agentOpen.root);
            setAgentOpen(null);
            setSessionsOpen(false);
            setChannelKey(target);
            setTab("chat");
            setDrafts((current) => ({
              ...current,
              [target]: `Làm tiếp phiên ${AGENT_LABEL[agentOpen.agent]} "${agentOpen.title}": `,
            }));
          }}
        />
      ) : null}
      {task !== null ? (
        <SessionSheet
          key={task.threadId}
          task={task}
          connection={connection}
          onBack={() => setOpenTask(null)}
          onDecide={decide}
          onSent={() => void refreshTasks()}
        />
      ) : null}

      <div className="bottom" ref={trackFooter}>
        <div className="bottom-inner">
          {tab === "todo" && !sheetOpen ? (
            <Composer
              context={speechContext(`Việc cần làm ở kênh ${channel.title}`, [])}
              draftKey="todo"
              draft={todoDraft}
              setDraft={setTodoDraft}
              placeholder="Thêm việc…"
              disabled={connection === null}
              onSend={(text) =>
                connection === null
                  ? Promise.reject(new Error("Chưa kết nối"))
                  : connection.send(
                      `${channel.id === MAIN_CHANNEL_ID ? "" : `${firstOfSession(channel.id)}${channelPrefix(channel)}`}[Việc mới] ${text}`,
                      busy ? "queue" : "now",
                    )
              }
            />
          ) : null}
          {tab === "chat" && !sheetOpen ? (
            <Composer
              key={channel.id}
              draftKey={`chat:${channel.id}`}
              draft={drafts[channel.id] ?? ""}
              setDraft={(text) => setDrafts((current) => ({ ...current, [channel.id]: text }))}
              placeholder={channel.id === MAIN_CHANNEL_ID ? "Nhắn thư ký" : "Nhắn tin"}
              disabled={connection === null}
              onSend={sendChat}
              onStop={
                connection === null || runningId === null || threadId === undefined
                  ? undefined
                  : () => connection.stop(threadId, runningId)
              }
              context={speechContext(
                `Kênh: ${channel.title}`,
                messages.map((message) => ({ role: message.role, text: message.text })),
              )}
              onUpload={connection?.upload}
              // A jump, not a smooth scroll: pictures loading on the way would stop it short.
              onDown={farFromEnd ? toPageEnd : undefined}
            />
          ) : null}
          <nav className="tabs">
            <TabButton
              icon="chat"
              label="Chat"
              active={tab === "chat" && !sheetOpen}
              onClick={() => goTab("chat")}
            />
            <TabButton
              icon="tasks"
              label="Việc cần làm"
              count={approvals.length + questions.length + openTodos.length}
              active={tab === "todo" && !sheetOpen}
              onClick={() => goTab("todo")}
            />
            <TabButton
              icon="sessions"
              label="Phiên"
              count={unread}
              active={sessionsOpen && !wide}
              open={wide ? sessionsOpen : undefined}
              onClick={() => {
                setOpenTask(null);
                setResourcesOpen(false);
                if (wide && sessionsOpen && task === null) {
                  setSessionsOpen(false);
                  return;
                }
                setSessionsOpen(true);
                loadAgentWork();
                // oxlint-disable-next-line effecttsgo/global-date -- a timestamp kept in the browser, outside an Effect runtime
                const now = new Date().toISOString();
                localStorage.setItem(LIST_SEEN_KEY, now);
                setListSeenAt(now);
              }}
            />
            <TabButton
              icon="laptop"
              label="Máy"
              active={tab === "machine" && !sheetOpen}
              onClick={() => goTab("machine")}
            />
          </nav>
        </div>
      </div>

      <div
        className={`scrim${drawer ? " open" : ""}`}
        onClick={() => setDrawer(false)}
        aria-hidden="true"
      />
      <nav className={`drawer${drawer ? " open" : ""}`} aria-label="Kênh">
        <div className="brand">
          <Logo />
          <b>openduet</b>
        </div>
        {channels.map((item) => {
          return (
            <button
              key={item.id}
              type="button"
              className={`channel${item.id === MAIN_CHANNEL_ID ? "" : " child"}${item.id === channel.id ? " on" : ""}`}
              onClick={() => {
                setChannelKey(item.id);
                setDrawer(false);
                goTab(tab === "todo" ? "todo" : "chat");
              }}
            >
              <ChannelIcon channel={item} />
              <span className="grow">
                <b>{item.title}</b>
                <small>{item.subtitle}</small>
              </span>
              {item.attention > 0 ? <span className="count">{item.attention}</span> : null}
            </button>
          );
        })}
        <button
          type="button"
          className="channel child new-channel"
          onClick={() => {
            setDrawer(false);
            setOpenTask(null);
            setSessionsOpen(false);
            setChannelSheet("new");
            loadAgentWork();
          }}
        >
          <span className="tile">
            <Icon name="plus" />
          </span>
          <span className="grow">Kênh mới</span>
        </button>
      </nav>
    </div>
  );
}

// A channel with no colour of its own draws one of the first six, so older channels keep theirs.
const CHANNEL_TONES = ["violet", "sky", "sage", "amber", "rose", "clay"] as const;
type ChannelTone = (typeof CHANNEL_TONES)[number];
const toneOf = (key: string): ChannelTone =>
  CHANNEL_TONES[
    [...key].reduce((sum, char) => sum + char.charCodeAt(0), 0) % CHANNEL_TONES.length
  ]!;

/** A ready-made tone, a colour the user picked (`#rrggbb`), or one chosen from the channel id. */
function channelTone(channel: { readonly id: string; readonly icon: string }): string {
  const tone = channel.icon.split(":")[1] ?? "";
  return MARK_TONES.some(([name]) => name === tone) || /^#[0-9a-f]{6}$/.test(tone)
    ? tone
    : toneOf(channel.id);
}

function ChannelIcon(props: { readonly channel: Channel }) {
  if (props.channel.id === MAIN_CHANNEL_ID) {
    return (
      <span className="tile bare">
        <Logo />
      </span>
    );
  }
  const tone = channelTone(props.channel);
  return (
    <span className="tile bare">
      <HashMark tone={tone} size={34} moving={props.channel.running > 0} />
    </span>
  );
}

function Logo() {
  return (
    <svg width="34" height="34" viewBox="0 0 34 34" aria-hidden="true">
      <circle cx="13" cy="17" r="10" fill="#D9774B" />
      <circle cx="21" cy="17" r="10" fill="none" stroke="#1F1E1C" strokeWidth="2" />
    </svg>
  );
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // No clipboard API off a secure origin: the old way, through a selected textarea.
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.cssText = "position:fixed;opacity:0;top:0";
    document.body.append(area);
    area.select();
    const copied = document.execCommand("copy");
    area.remove();
    return copied;
  }
}

const PICTURE_LINKS = "a.rt-img, a.me-image, a.work-result.shot";
const EXIT_WINDOW_MS = 2_000;

const historyMark = (): unknown => {
  const state: unknown = history.state;
  return typeof state === "object" && state !== null && "openduet" in state ? state.openduet : null;
};

interface Shown {
  readonly src: string;
  readonly video: boolean;
}

const shownPicture = (): Shown | null => {
  const state: unknown = history.state;
  return typeof state === "object" && state !== null && "picture" in state
    ? { src: String(state.picture), video: "video" in state && state.video === true }
    : null;
};

// A text link to a video or picture this page can load (same origin, or https) plays in place.
const mediaOfLink = (link: HTMLAnchorElement): Shown | null => {
  const url = new URL(link.href, location.href);
  if (url.origin !== location.origin && url.protocol !== "https:") return null;
  const file =
    url.pathname === "/api/duet/media" ? (url.searchParams.get("path") ?? "") : url.pathname;
  if (VIDEO_FILE.test(file)) return { src: url.href, video: true };
  if (/\.(?:png|jpe?g|gif|webp|avif|bmp)$/i.test(file)) return { src: url.href, video: false };
  return null;
};

/**
 * A tapped picture or video opens over the app, not in a new tab an installed app cannot leave
 * easily. It is a history entry, so Back (phone gesture, mouse button) closes it and Forward
 * reopens it.
 */
function ImageViewer() {
  const [shown, setShown] = useState(shownPicture);
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const target = event.target instanceof Element ? event.target : null;
      const link = target?.closest(PICTURE_LINKS);
      const picture = link?.querySelector("img")?.currentSrc;
      const textLink = target?.closest("a.rt-link");
      const next =
        picture !== undefined && picture !== ""
          ? { src: picture, video: false }
          : textLink instanceof HTMLAnchorElement
            ? mediaOfLink(textLink)
            : null;
      if (next === null) return;
      event.preventDefault();
      history.pushState({ picture: next.src, video: next.video }, "");
      setShown(next);
    };
    const onPop = () => setShown(shownPicture());
    document.addEventListener("click", onClick, true);
    addEventListener("popstate", onPop);
    return () => {
      document.removeEventListener("click", onClick, true);
      removeEventListener("popstate", onPop);
    };
  }, []);
  useEffect(() => {
    if (shown === null) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") history.back();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [shown]);
  if (shown === null) return null;
  return (
    <div
      className="viewer"
      role="dialog"
      aria-label={shown.video ? "Xem video" : "Xem ảnh"}
      onClick={() => history.back()}
    >
      {shown.video ? (
        <video
          src={shown.src}
          controls
          autoPlay
          playsInline
          onClick={(event) => event.stopPropagation()}
        />
      ) : (
        <img src={shown.src} alt="" onClick={(event) => event.stopPropagation()} />
      )}
      <button type="button" className="viewer-close" aria-label="Đóng">
        <Icon name="close" size={22} />
      </button>
    </div>
  );
}

function TabButton(props: {
  readonly icon: IconName;
  readonly label: string;
  readonly active: boolean;
  /** A panel beside the current page, marked apart from it so only one tab looks selected. */
  readonly open?: boolean | undefined;
  readonly count?: number;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={`tab${props.active ? " on" : props.open ? " open" : ""}`}
      aria-label={props.label}
      aria-current={props.active ? "page" : undefined}
      aria-pressed={props.open}
      onClick={props.onClick}
    >
      <Icon name={props.icon} size={24} strong={props.active || props.open === true} />
      {props.count ? <span className="tab-count">{props.count}</span> : null}
    </button>
  );
}

// The round button at the top right, apart from the channel's title; its items open in a menu.
interface MenuItem {
  readonly label: string;
  readonly detail?: string;
  readonly run?: () => Promise<void>;
  /** Opens a second step listing these instead of running. */
  readonly choices?: ReadonlyArray<MenuItem>;
}

function MoreMenu(props: { readonly items: ReadonlyArray<MenuItem> }) {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<MenuItem | null>(null);
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <button
        type="button"
        className="fab"
        aria-label="Thêm"
        aria-expanded={open}
        onClick={() => {
          setError(null);
          setStep(null);
          setOpen(!open);
        }}
      >
        <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <circle cx="12" cy="5.5" r="2" />
          <circle cx="12" cy="12" r="2" />
          <circle cx="12" cy="18.5" r="2" />
        </svg>
      </button>
      {open ? (
        <>
          <button
            type="button"
            className="more-scrim"
            aria-label="Đóng"
            onClick={() => setOpen(false)}
          />
          <div className="more-menu" role="menu">
            {step === null ? null : <p className="more-title">{step.label}</p>}
            {(step?.choices ?? props.items).map((item) => (
              <button
                key={item.label}
                type="button"
                role="menuitem"
                onClick={() => {
                  if (item.choices !== undefined) {
                    setStep(item);
                    return;
                  }
                  void item.run?.().then(
                    () => setOpen(false),
                    (cause: unknown) =>
                      setError(cause instanceof Error ? cause.message : "Chưa làm được"),
                  );
                }}
              >
                <b>{item.label}</b>
                {item.detail === undefined ? null : <small>{item.detail}</small>}
              </button>
            ))}
            {error === null ? null : <p className="note error">{error}</p>}
          </div>
        </>
      ) : null}
    </>
  );
}

function TopBar(props: { readonly onMenu: () => void; readonly children?: React.ReactNode }) {
  return (
    <header className="top">
      <button type="button" className="fab" aria-label="Kênh" onClick={props.onMenu}>
        <Icon name="menu" />
      </button>
      {props.children ?? <span className="grow" />}
    </header>
  );
}

/** A message sent from this phone that the thread has not echoed back yet. */
interface Outgoing {
  readonly id: string;
  readonly threadId: string;
  readonly text: string;
  readonly attachments: ReadonlyArray<ChatAttachment>;
  /** How many matching messages the thread had when it was sent; one more means it arrived. */
  readonly seen: number;
}

const echoes = (messages: ReadonlyArray<MainMessage>, text: string) =>
  messages.filter((message) => message.role === "user" && message.text.endsWith(text)).length;

function ChatView(props: {
  readonly channel: Channel;
  /** The channel's secretary session. */
  readonly threadId: string | undefined;
  readonly messages: ReadonlyArray<MainMessage>;
  readonly outgoing: ReadonlyArray<{
    readonly id: string;
    readonly text: string;
    readonly attachments: ReadonlyArray<ChatAttachment>;
  }>;
  readonly tasks: ReadonlyArray<DuetTask>;
  readonly questions: ReadonlyArray<ThreadPendingUserInput>;
  readonly connection: DuetConnection | null;
  readonly status: ConnectionStatus;
  readonly busy: boolean;
  readonly onMenu: () => void;
  readonly onChannelInfo: () => void;
  readonly onResources: () => void;
  /** Starts the channel's secretary over in a new session. */
  readonly onRestart: (mode: "blank" | "remember") => Promise<void>;
  readonly onOpenTask: (threadId: string) => void;
  readonly onDecide: (task: DuetTask, approve: boolean) => Promise<void>;
  readonly currentTodos: ReadonlySet<string>;
  readonly doneTodos: ReadonlySet<string>;
  readonly onToggleTodo: (id: string) => void;
  readonly onDismissTodo: (id: string) => void;
  /** Absent when a tap already fills the chat box. */
  readonly onFillTodo: ((text: string) => void) | undefined;
  readonly onDoTodo: (text: string) => void;
  /** A sheet or the drawer covers the chat. */
  readonly covered: boolean;
}) {
  const { channel, tasks } = props;
  const isMain = channel.id === MAIN_CHANNEL_ID;
  const ownsTask = (task: DuetTask) => isMain || launchedBy(channel.id, task);
  // Work running right now shows only where it was launched; Mọi thứ gets the rest as reports.
  const launchedHere = (task: DuetTask) =>
    isMain ? task.parent === MAIN_THREAD_ID : launchedBy(channel.id, task);
  const items = buildTimeline(props.messages, tasks, props.threadId);
  // Suggestions sit under the latest reply only, and go once the user has asked for something new.
  const lastItem = items.at(-1);
  const lastReplyId =
    lastItem?.kind === "assistant" && props.outgoing.length === 0 ? lastItem.id : undefined;
  const waiting = tasks.filter((task) => task.approval !== null && ownsTask(task));
  // A launch card shows its session's progress, so a session this secretary launched waits for the
  // reply carrying its card; a separate running row only for the rest.
  const carded = new Set(
    items
      .flatMap((item) => (item.kind === "assistant" ? item.launched : []))
      .map((task) => task.threadId),
  );
  // A reply opens with its sub-session's line unless the reply before it was about the same one.
  // Where the report on each launch card's work sits: the first one after the card. A session
  // sent more work gets a card per send, each leading to its own report.
  const reportAt = new Map<string, string>();
  const openCards = new Map<string, string>();
  // Every card of a session would show the same latest answer, so only its newest one does.
  const newestCard = new Map<string, string>();
  const repeatCards = new Set<string>();
  for (const item of items) {
    if (item.kind !== "assistant") continue;
    for (const report of item.reports) {
      const card = openCards.get(report.task.threadId);
      if (card !== undefined) reportAt.set(card, item.id);
      openCards.delete(report.task.threadId);
    }
    for (const task of item.launched) {
      // More work sent before the session reported moves its card down to the latest send.
      const earlier = openCards.get(task.threadId);
      if (earlier !== undefined) repeatCards.add(earlier);
      openCards.set(task.threadId, `${item.id}:${task.threadId}`);
      newestCard.set(task.threadId, item.id);
    }
  }
  // Replies after a running session's newest card push it out of sight, so the feed ends with its
  // running line again; only while it works on what the user last asked, not on older work.
  const newestReplyId = items.findLast((item) => item.kind === "assistant")?.id;
  const lastAskedAt =
    props.messages.findLast((message) => message.role === "user" && message.authored)?.at ?? 0;
  const running = tasks.filter(
    (task) =>
      task.status === "running" &&
      launchedHere(task) &&
      Date.parse(task.startedAt ?? task.createdAt) >= lastAskedAt &&
      (carded.has(task.threadId)
        ? newestCard.get(task.threadId) !== newestReplyId
        : task.parent !== props.threadId),
  );
  const placeKey = `chat:${channel.id}`;
  const stickRef = useRef((readPlaces.get(placeKey)?.fromEnd ?? 0) < 160);
  // Only the latest items are drawn, so a reload does not fetch every picture and video the channel
  // ever had; scrolling near the top draws older ones, keeping the reader's place.
  const [shown, setShown] = useState(() => readPlaces.get(placeKey)?.shown ?? PAGE);
  const shownItems = items.slice(-shown);
  const hiddenCount = items.length - shownItems.length;
  const keepRef = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (shown <= PAGE || keepRef.current === null) return;
    window.scrollTo({ top: document.documentElement.scrollHeight - keepRef.current });
    keepRef.current = null;
  }, [shown]);
  // A sheet or the drawer over the chat locks the page, which drops its scroll; once uncovered,
  // or when the chat is opened again, the reader is put back where they were.
  const coveredRef = useRef(props.covered);
  useLayoutEffect(() => {
    coveredRef.current = props.covered;
    const place = readPlaces.get(placeKey);
    if (props.covered || place === undefined || place.fromEnd < 160) return;
    window.scrollTo({
      top: document.documentElement.scrollHeight - window.innerHeight - place.fromEnd,
    });
  }, [props.covered, placeKey]);

  useEffect(() => {
    const onScroll = () => {
      if (coveredRef.current) return;
      const distance = document.documentElement.scrollHeight - window.innerHeight - window.scrollY;
      stickRef.current = distance < 160;
      readPlaces.set(placeKey, { shown, fromEnd: distance });
      if (window.scrollY < 400 && hiddenCount > 0 && keepRef.current === null) {
        keepRef.current = document.documentElement.scrollHeight - window.scrollY;
        setShown((count) => count + PAGE);
      }
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [hiddenCount, placeKey, shown]);

  const lastUser = props.messages.findLast(
    (message) => message.role === "user" && message.authored,
  );
  const lastReply = props.messages.findLast((message) => message.role === "assistant");
  // Covers the gap between sending and the run starting, without waiting forever on a lost message.
  // A secretary waiting on the user's choice is not thinking.
  const awaiting =
    props.questions.length === 0 &&
    (props.busy ||
      props.outgoing.length > 0 ||
      (lastUser !== undefined &&
        (lastReply === undefined || lastReply.at < lastUser.at) &&
        isRecent(lastUser.at, 120_000)));
  const replying = awaiting && props.status === "online";
  const contentKey = `${replying}:${awaiting}:${props.outgoing.length}:${channel.id}:${items.length}:${items.at(-1)?.id}:${waiting.length}:${props.questions.length}:${running.length}`;
  // Follows new content to the end of the feed unless the user scrolled up to read.
  useEffect(() => {
    if (contentKey !== "" && stickRef.current) toPageEnd();
  }, [contentKey]);

  // Every report names its session: read alone, a bubble must still say which work it is about.
  const headers = new Set(
    items.flatMap((item) => (item.kind === "assistant" && item.task !== null ? [item.id] : [])),
  );
  return (
    <>
      <TopBar onMenu={props.onMenu}>
        <button
          type="button"
          className="pill"
          onClick={isMain ? undefined : props.onChannelInfo}
          aria-label={isMain ? undefined : `Thông tin kênh ${channel.title}`}
        >
          <ChannelIcon channel={channel} />
          <span className="grow">
            <b>{channel.title}</b>
            <small className={channel.attention > 0 ? "warn" : ""}>
              {props.status !== "online"
                ? props.status === "offline"
                  ? "Mất kết nối, đang thử lại…"
                  : "Đang kết nối…"
                : channel.attention > 0
                  ? `${channel.attention} mục cần bạn xử lý`
                  : props.busy
                    ? "Thư ký đang làm việc…"
                    : isMain
                      ? "Thư ký của bạn"
                      : channel.projectId === null
                        ? "Kênh chủ đề"
                        : "Kênh dự án"}
            </small>
          </span>
        </button>
        <MoreMenu
          items={[
            {
              label: "Tài nguyên",
              detail: "Link, ảnh, video và tệp trong cuộc trò chuyện",
              run: async () => props.onResources(),
            },
            ...(isMain
              ? []
              : [
                  { label: "Sửa kênh", run: async () => props.onChannelInfo() },
                  {
                    label: "Bắt đầu phiên mới",
                    choices: [
                      {
                        label: "Nhớ việc cũ",
                        detail: "Thư ký mới đọc sổ nhớ và chat gần đây rồi làm tiếp.",
                        run: () => props.onRestart("remember"),
                      },
                      {
                        label: "Bắt đầu trắng",
                        detail: "Thư ký mới không nhớ gì, sổ nhớ của kênh bị xoá.",
                        run: () => props.onRestart("blank"),
                      },
                    ],
                  },
                ]),
          ]}
        />
      </TopBar>
      <main
        className="feed"
        // Pictures and videos grow the feed as they load, after the scroll to its end.
        onLoadCapture={() => stickRef.current && toPageEnd()}
        onLoadedMetadataCapture={() => stickRef.current && toPageEnd()}
      >
        {items.length === 0 && props.status === "online" ? (
          <p className="empty">
            {isMain
              ? "Nhắn việc cần làm, ví dụ: “sửa lỗi đăng nhập trong repo shop-api”."
              : `Kênh ${channel.title} còn trống. Kênh có thư ký riêng, chỉ lo việc của ${channel.title}.`}
          </p>
        ) : null}
        {shownItems.map((item) => {
          if (item.kind === "user") {
            return (
              <Fragment key={item.id}>
                <UserBubble
                  text={item.text}
                  attachments={item.attachments}
                  connection={props.connection}
                />
                <MessageTime at={item.at} mine copy={item.text} />
              </Fragment>
            );
          }
          const header = headers.has(item.id) ? item.reports : [];
          return (
            <div key={item.id} id={`msg-${item.id}`}>
              {header.length > 0 ? (
                <PinnedThreads>
                  {header.map((report) => (
                    <ThreadLine
                      key={report.task.threadId}
                      task={report.task}
                      askedFor={report.askedFor}
                      onOpen={() => props.onOpenTask(report.task.threadId)}
                    />
                  ))}
                </PinnedThreads>
              ) : null}
              <div className="ai">
                <div className="rt-body">
                  <RichText text={splitReport(item.text).body} />
                </div>
                {item.launched
                  .filter((launched) => !repeatCards.has(`${item.id}:${launched.threadId}`))
                  .map((launched) => (
                    <LaunchedCard
                      key={launched.threadId}
                      task={launched}
                      reportId={reportAt.get(`${item.id}:${launched.threadId}`)}
                      newest={newestCard.get(launched.threadId) === item.id}
                      onOpen={() => props.onOpenTask(launched.threadId)}
                    />
                  ))}
              </div>
              <MessageTime at={item.at} copy={splitReport(item.text).body} />
              {item.id === lastReplyId ? (
                <Suggestions
                  updating={props.busy}
                  text={item.text}
                  scope={item.task?.threadId ?? "chat"}
                  current={props.currentTodos}
                  done={props.doneTodos}
                  onToggle={props.onToggleTodo}
                  onDismiss={props.onDismissTodo}
                  onFill={props.onFillTodo}
                  onDo={props.onDoTodo}
                />
              ) : null}
            </div>
          );
        })}
        {props.outgoing.map((item) => (
          <UserBubble
            key={item.id}
            text={item.text}
            attachments={item.attachments}
            connection={props.connection}
          />
        ))}
        {replying ? (
          <div className="thinking" role="status">
            <Spark />
            <span>Đang suy nghĩ…</span>
          </div>
        ) : awaiting ? (
          // Offline, the reply cannot arrive: say so where it would appear, without motion.
          <div className="thinking offline" role="status">
            <span>
              {props.status === "offline"
                ? "Mất kết nối · Đang thử kết nối lại…"
                : "Đang kết nối lại…"}
            </span>
          </div>
        ) : null}
        {running.map((task) => (
          <button
            key={task.threadId}
            type="button"
            className="running"
            onClick={() => props.onOpenTask(task.threadId)}
          >
            <Spark />
            <span className="grow ellipsis">{task.title}</span>
            <span className="muted">{runningFor(task.startedAt)}</span>
          </button>
        ))}
        {waiting.map((task) => (
          <div key={task.threadId}>
            <ThreadLine task={task} onOpen={() => props.onOpenTask(task.threadId)} />
            <ApprovalCard task={task} onDecide={props.onDecide} />
          </div>
        ))}
        {props.questions.map((request) => (
          <Question key={request.requestId} request={request} connection={props.connection} />
        ))}
        <p className="disclaimer">openduet dùng AI và có thể mắc lỗi.</p>
      </main>
    </>
  );
}

const isRecent = (at: number, within: number) =>
  // oxlint-disable-next-line effecttsgo/global-date -- a display check computed in render, outside an Effect runtime
  Date.now() - at < within;

// Stepped from a timer with a short CSS transition, rather than a CSS animation that would
// repaint every frame. Corners of a 2×2 grid, then three spots on a line.
const TL = [4.5, 4.5];
const TR = [13.5, 4.5];
const BL = [4.5, 13.5];
const BR = [13.5, 13.5];
const L = [3, 9];
const M = [9, 9];
const R = [15, 9];
/**
 * Where each of the four dots sits at each step: four dots swap across a diagonal, the other
 * diagonal, then both at once; then three dots on a line swap pairs; then back. A dot at `null`
 * hides inside the middle one.
 */
const STEPS: ReadonlyArray<ReadonlyArray<ReadonlyArray<number> | null>> = [
  [TL, TR, BL, BR],
  [BR, TR, BL, TL],
  [BR, BL, TR, TL],
  [TL, TR, BL, BR],
  [L, M, R, null],
  [M, L, R, null],
  [R, L, M, null],
  [L, R, M, null],
];
const DOTS = [
  { id: "a", size: 2.3 },
  { id: "b", size: 1.7 },
  { id: "c", size: 2 },
  { id: "d", size: 1.7 },
] as const;

function Spark() {
  const [step, setStep] = useState(0);
  useEffect(() => {
    // oxlint-disable-next-line effecttsgo/global-timers -- a React display timer, outside an Effect runtime
    const timer = setInterval(() => setStep((current) => (current + 1) % STEPS.length), 460);
    return () => clearInterval(timer);
  }, []);
  return (
    <svg className="spark" width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
      {DOTS.map(({ id, size }, dot) => {
        const spot = STEPS[step]![dot] ?? null;
        const [x, y] = spot ?? M;
        return (
          <circle
            key={id}
            r={size}
            fill="currentColor"
            style={{ transform: `translate(${x}px, ${y}px)`, opacity: spot === null ? 0 : 1 }}
          />
        );
      })}
    </svg>
  );
}

// Fine steps so a pin that starts moving away again reports it promptly.
const STICK_STEPS = Array.from({ length: 21 }, (_, i) => i / 20);

/** The session lines above a reply; once they stick under the top bar they float as a card. */
function PinnedThreads(props: { readonly children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (node === null) return;
    const top = Number.parseFloat(getComputedStyle(node).top);
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry !== undefined) {
          setStuck(
            entry.intersectionRatio < 1 && Math.abs(entry.boundingClientRect.top - top) < 1.5,
          );
        }
      },
      { rootMargin: `-${top + 1}px 0px 0px 0px`, threshold: STICK_STEPS },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={ref} className={stuck ? "thread-pin stuck" : "thread-pin"}>
      {props.children}
    </div>
  );
}

function ThreadLine(props: {
  readonly task: DuetTask;
  /** What the user had asked, so a late result still says what it answers. */
  readonly askedFor?: string | null;
  readonly onOpen: () => void;
}) {
  return (
    <button type="button" className="thread" onClick={props.onOpen}>
      <Icon name="chat" size={15} />
      <span className="thread-text">
        <span className="thread-head">
          <span className="ellipsis">{props.task.title}</span>
          <span className="dot" />
          <span className={`tag tone-text-${taskTone(props.task)}`}>{taskLabel(props.task)}</span>
        </span>
        {props.askedFor ? <span className="thread-asked">Cho câu: {props.askedFor}</span> : null}
      </span>
    </button>
  );
}

function ApprovalCard(props: {
  readonly task: DuetTask;
  readonly onDecide: (task: DuetTask, approve: boolean) => Promise<void>;
}) {
  const { task } = props;
  const [decided, setDecided] = useState<"accept" | "decline" | null>(null);
  if (task.approval === null) return null;
  if (decided !== null) {
    return (
      <div className="ask">
        <p className={`decided tone-text-${decided === "accept" ? "ok" : "muted"}`}>
          <Icon name={decided === "accept" ? "check" : "close"} size={18} />
          {decided === "accept"
            ? `Đã duyệt · ${providerName(task.provider)} đang tiếp tục`
            : `Đã từ chối · ${providerName(task.provider)} sẽ dừng ở bước này`}
        </p>
      </div>
    );
  }
  const choose = (approve: boolean) => {
    setDecided(approve ? "accept" : "decline");
    props.onDecide(task, approve).catch(() => setDecided(null));
  };
  return (
    <div className="ask">
      <h4>
        {providerName(task.provider)} xin {approvalLabel(task.approval.kind)}
      </h4>
      <p className="sub">Bạn duyệt thì máy mới làm tiếp.</p>
      {task.approval.detail === null ? null : (
        <div className="cmd">
          <Icon name="term" size={15} />
          <span>{task.approval.detail}</span>
        </div>
      )}
      <div className="row2">
        <button type="button" className="btn" onClick={() => choose(false)}>
          Từ chối
        </button>
        <button type="button" className="btn primary" onClick={() => choose(true)}>
          Duyệt
        </button>
      </div>
    </div>
  );
}

function Question(props: {
  readonly request: ThreadPendingUserInput;
  readonly connection: DuetConnection | null;
}) {
  const [sending, setSending] = useState(false);
  // One tap answers a single-question prompt; longer prompts collect an answer per question first.
  const [answers, setAnswers] = useState<Record<string, string>>({});
  // The question whose "Khác" box is open, and what is typed in it.
  const [other, setOther] = useState<{ readonly id: string; readonly text: string } | null>(null);
  const { questions } = props.request;
  const choose = (id: string, value: string) => {
    const next = { ...answers, [id]: value };
    setAnswers(next);
    setOther(null);
    if (props.connection === null) return;
    if (questions.some((question) => next[question.id] === undefined)) return;
    setSending(true);
    props.connection.answer(props.request.requestId, next).catch(() => setSending(false));
  };
  const answered = questions.filter((question) => answers[question.id] !== undefined).length;
  return (
    <div className="ask">
      {questions.length > 1 ? (
        <p className="ask-progress">
          {answered}/{questions.length} câu đã trả lời
        </p>
      ) : null}
      {questions.map((question) => {
        const picked = answers[question.id];
        const custom =
          picked !== undefined &&
          !question.options.some((option) => (option.value ?? option.label) === picked);
        return (
          <div key={question.id} className="question">
            <h4>{question.question}</h4>
            <div className="choices">
              {question.options.map((option) => {
                const value = option.value ?? option.label;
                return (
                  <button
                    key={value}
                    type="button"
                    disabled={sending}
                    className={`btn choice${picked === value ? " primary" : ""}`}
                    onClick={() => choose(question.id, value)}
                  >
                    <span>{option.label}</span>
                    {option.description ? <small>{option.description}</small> : null}
                  </button>
                );
              })}
              {other?.id === question.id ? (
                <form
                  className="other"
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (other.text.trim() !== "") choose(question.id, other.text.trim());
                  }}
                >
                  <input
                    autoFocus
                    value={other.text}
                    placeholder="Ý của bạn"
                    enterKeyHint="done"
                    onChange={(event) => setOther({ id: question.id, text: event.target.value })}
                  />
                  <button type="submit" className="btn primary" disabled={other.text.trim() === ""}>
                    Chọn
                  </button>
                </form>
              ) : (
                <button
                  type="button"
                  disabled={sending}
                  className={`btn choice${custom ? " primary" : ""}`}
                  onClick={() => setOther({ id: question.id, text: custom ? picked : "" })}
                >
                  <span>{custom ? picked : "Khác…"}</span>
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** The system resuming a cut-off turn: T3 after a server restart, or openduet's heartbeat. */
const isResume = (message: DuetTaskMessage) =>
  message.fromAgent &&
  (message.id.includes("restart-continuation") || message.id.startsWith("openduet:continue:"));

const DRAFT_KEY = "openduet.draft:";
/** The answer to a prompt's other questions when the user wrote one reply instead of choosing. */
const UNANSWERED = "Chưa chọn";

/** A draft the refresh button saved before reloading; read once. */
const takeDraft = (key: string) => {
  const saved = sessionStorage.getItem(DRAFT_KEY + key) ?? "";
  sessionStorage.removeItem(DRAFT_KEY + key);
  return saved;
};

/** Every channel's chat draft the refresh button saved before reloading; read once. */
const takeChatDrafts = (): Record<string, string> => {
  const prefix = `${DRAFT_KEY}chat:`;
  const drafts: Record<string, string> = {};
  for (const key of Object.keys(sessionStorage)) {
    if (!key.startsWith(prefix)) continue;
    drafts[key.slice(prefix.length)] = sessionStorage.getItem(key) ?? "";
    sessionStorage.removeItem(key);
  }
  return drafts;
};

/** A pasted file under a name of its own, so several pasted pictures stay apart. */
const named = (file: File, index: number) => {
  if (file.name !== "" && file.name !== "image.png") return file;
  const ext = file.type.split("/")[1]?.replace("jpeg", "jpg") ?? "bin";
  const stamp = file.lastModified.toString(36);
  return new File([file], `anh-dan-${stamp}-${index + 1}.${ext}`, { type: file.type });
};

/** Pasted text this long goes as a .txt card, as in the Claude app, not into the box. */
const isLongPaste = (text: string) => text.length > 1500 || text.split("\n").length > 30;

/** A long paste as a file named after its first words, so the card says what it holds. */
const pastedText = (text: string) => {
  const head = text
    .trim()
    .split("\n")[0]
    ?.replace(/[\\/:*?"<>|]/g, " ")
    .trim()
    .slice(0, 40);
  return new File([text], `${head || "doan-dan"}.txt`, { type: "text/plain" });
};

/** The badge on an attachment: its extension, as the Claude app shows it. */
const fileKind = (name: string) => {
  const dot = name.lastIndexOf(".");
  return dot > 0 && name.length - dot <= 6 ? name.slice(dot + 1).toUpperCase() : "TỆP";
};

/** The text box grows with its text; one line of it with its padding is this tall. */
const ONE_LINE_PX = 48;

interface PendingFile {
  readonly key: string;
  readonly name: string;
  readonly size: number;
  /** A local picture of a photo, shown while it uploads and until it is sent. */
  readonly preview: string | null;
  readonly attachment: ChatAttachment | null;
  readonly failed: boolean;
}

const fileSize = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1048576).toFixed(1)} MB`;

/** What the user sent: their words, then the photos and files that went with it. */
function UserBubble(props: {
  readonly text: string;
  readonly attachments?: ReadonlyArray<ChatAttachment> | undefined;
  readonly connection: DuetConnection | null;
}) {
  const attachments = props.attachments ?? [];
  const text = props.text === ATTACHMENTS_ONLY ? "" : props.text;
  return (
    <>
      {attachments.length > 0 ? (
        <div className={`me-files${attachments.length > 1 ? " many" : ""}`}>
          {attachments.map((attachment) => (
            <SentFile key={attachment.id} attachment={attachment} connection={props.connection} />
          ))}
        </div>
      ) : null}
      {text !== "" ? <div className="me">{text}</div> : null}
    </>
  );
}

const MAX_IMAGE_TRIES = 3;

function SentFile(props: {
  readonly attachment: ChatAttachment;
  readonly connection: DuetConnection | null;
}) {
  const { attachment, connection } = props;
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(0);
  // The address comes from the server over the socket.
  useEffect(() => {
    if (connection === null) return;
    let live = true;
    connection.attachmentUrl(attachment).then(
      (next) => {
        if (live) setUrl(next);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [attachment, connection]);
  // An expired address or a dropped download on a weak network: ask for a new address and try again.
  const reload = () => {
    setUrl(null);
    connection?.attachmentUrl(attachment, true).then(setUrl, () => setFailed(MAX_IMAGE_TRIES));
  };
  if (attachment.type === "image") {
    if (failed >= MAX_IMAGE_TRIES) {
      return (
        <button
          type="button"
          className="attach-chip me-file"
          onClick={() => {
            setFailed(0);
            reload();
          }}
        >
          <span className="attach-kind">ẢNH</span>
          <span className="attach-name">Chạm để tải lại</span>
        </button>
      );
    }
    return (
      <a className="me-image" href={url ?? undefined} target="_blank" rel="noreferrer">
        {url === null ? (
          <span className="me-image-wait" />
        ) : (
          <img
            src={url}
            alt={attachment.name}
            onError={() => {
              setFailed((count) => count + 1);
              if (failed + 1 < MAX_IMAGE_TRIES) reload();
            }}
          />
        )}
      </a>
    );
  }
  return (
    // A file is a tile like the ones in the chat box: its kind, its name, its size.
    <a className="attach-chip me-file" href={url ?? undefined} target="_blank" rel="noreferrer">
      <span className="attach-kind">{fileKind(attachment.name)}</span>
      <span className="attach-name">{attachment.name}</span>
      <span className="me-file-size">{fileSize(attachment.sizeBytes)}</span>
    </a>
  );
}

type Found = Resource | { readonly kind: "sent"; readonly attachment: ChatAttachment };
type FoundKind = Resource["kind"];

const kindOf = (found: Found): FoundKind =>
  found.kind === "sent" ? (found.attachment.type === "image" ? "image" : "file") : found.kind;

const RESOURCE_TABS: ReadonlyArray<readonly [FoundKind | "all", string, IconName]> = [
  ["all", "Tất cả", "layers"],
  ["image", "Ảnh", "image"],
  ["video", "Video", "video"],
  ["link", "Link", "globe"],
  ["file", "Tệp", "file"],
];

const RESOURCES_VIEW_KEY = "openduet.resourcesView";

/** A file or picture the user sent, as one row of the Tài nguyên list. */
function SentRow(props: {
  readonly attachment: ChatAttachment;
  readonly connection: DuetConnection | null;
}) {
  const { attachment, connection } = props;
  const [url, setUrl] = useState<string | null>(null);
  // The address comes from the server over the socket.
  useEffect(() => {
    if (connection === null) return;
    let live = true;
    connection.attachmentUrl(attachment).then(
      (next) => {
        if (live) setUrl(next);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [attachment, connection]);
  return (
    <a className="row" href={url ?? undefined} target="_blank" rel="noreferrer">
      {attachment.type === "image" && url !== null ? (
        <span className="tile res-thumb">
          <img src={url} alt="" loading="lazy" />
        </span>
      ) : (
        <span className={`tile ${attachment.type === "image" ? "tone-sage" : "tone-amber"}`}>
          <Icon name={attachment.type === "image" ? "image" : "file"} size={18} />
        </span>
      )}
      <span className="grow ellipsis">
        <b className="ellipsis">{attachment.name}</b>
        <small>Bạn gửi · {fileSize(attachment.sizeBytes)}</small>
      </span>
    </a>
  );
}

/** 0:07, 1:05, 1:02:09, as video players show a length. */
const clockLength = (seconds: number) => {
  const total = Math.round(seconds);
  const pad = (n: number) => String(n).padStart(2, "0");
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = pad(total % 60);
  return hours > 0 ? `${hours}:${pad(minutes)}:${rest}` : `${minutes}:${rest}`;
};

type Media = Resource & { readonly kind: "image" | "video" };

/** A picture, or a video's first frame, filling its box; `onBroken` when the server will not give it. */
function MediaFrame(props: { readonly found: Media; readonly onBroken: () => void }) {
  const { found } = props;
  const [near, setNear] = useState(false);
  const [length, setLength] = useState<number | null>(null);
  const frameRef = useRef<HTMLSpanElement>(null);
  // A video's first frame costs a download; dozens at once would eat a phone's data plan.
  useEffect(() => {
    const frame = frameRef.current;
    if (frame === null || found.kind !== "video") return;
    const watch = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) setNear(true);
      },
      { rootMargin: "300px" },
    );
    watch.observe(frame);
    return () => watch.disconnect();
  }, [found.kind]);
  return (
    <span ref={frameRef} className="res-frame">
      {found.kind === "image" ? (
        <img src={found.src} alt="" loading="lazy" onError={props.onBroken} />
      ) : (
        <>
          <video
            src={near ? found.src : undefined}
            preload="metadata"
            muted
            playsInline
            onError={props.onBroken}
            onLoadedMetadata={(event) => {
              const seconds = event.currentTarget.duration;
              if (Number.isFinite(seconds)) setLength(seconds);
            }}
          />
          <span className="res-play">
            <Icon name="play" size={16} />
          </span>
          {length === null ? null : <span className="res-len">{clockLength(length)}</span>}
        </>
      )}
    </span>
  );
}

// A picture the server will not give (outside any project, gone) is left out, not an empty tile.
function ResourceTile(props: { readonly found: Media }) {
  const [broken, setBroken] = useState(false);
  if (broken) return null;
  return (
    <a
      className="res-tile"
      href={props.found.src}
      target="_blank"
      rel="noreferrer"
      aria-label={props.found.name}
    >
      <MediaFrame found={props.found} onBroken={() => setBroken(true)} />
    </a>
  );
}

/** The small picture at the start of a list row; a plain mark when there is none to show. */
function MediaThumb(props: { readonly found: Media }) {
  const [broken, setBroken] = useState(false);
  if (broken) {
    return (
      <span className="tile res-thumb tone-violet">
        <Icon name={props.found.kind === "image" ? "image" : "video"} size={20} />
      </span>
    );
  }
  return (
    <span className="tile res-thumb">
      <MediaFrame found={props.found} onBroken={() => setBroken(true)} />
    </span>
  );
}

/** Links, pictures, videos and files the conversation was given or made, newest first. */
function ResourcesSheet(props: {
  readonly messages: ReadonlyArray<MainMessage>;
  readonly connection: DuetConnection | null;
  readonly onClose: () => void;
}) {
  const [show, setShow] = useState<FoundKind | "all">("all");
  const [copied, setCopied] = useState<string | null>(null);
  const seen = new Set<string>();
  const found: Array<Found> = [];
  for (const message of props.messages.toReversed()) {
    for (const attachment of message.attachments ?? []) {
      if (seen.has(attachment.id)) continue;
      seen.add(attachment.id);
      found.push({ kind: "sent", attachment });
    }
    for (const resource of findResources(message.text)) {
      const key =
        resource.kind === "link"
          ? resource.href
          : resource.kind === "file"
            ? resource.path
            : resource.src;
      if (seen.has(key)) continue;
      seen.add(key);
      found.push(resource);
    }
  }
  const shown = found.filter((item) => show === "all" || kindOf(item) === show);
  const count = (kind: FoundKind | "all") =>
    kind === "all" ? found.length : found.filter((item) => kindOf(item) === kind).length;
  const [view, setViewState] = useState(() =>
    localStorage.getItem(RESOURCES_VIEW_KEY) === "list" ? "list" : "grid",
  );
  const setView = (next: "grid" | "list") => {
    localStorage.setItem(RESOURCES_VIEW_KEY, next);
    setViewState(next);
  };
  const isMedia = (item: Found) => kindOf(item) === "image" || kindOf(item) === "video";
  const tiles = view === "grid" ? shown.filter(isMedia) : [];
  const rows = view === "grid" ? shown.filter((item) => !isMedia(item)) : shown;
  const folder = (path: string, name: string) => path.slice(0, -name.length - 1);
  const row = (item: Found) => {
    switch (item.kind) {
      case "sent":
        return (
          <SentRow
            key={item.attachment.id}
            attachment={item.attachment}
            connection={props.connection}
          />
        );
      case "link":
        return (
          <a key={item.href} className="row" href={item.href} target="_blank" rel="noreferrer">
            <span className="tile tone-sky">
              <Icon name="globe" size={18} />
            </span>
            <span className="grow ellipsis">
              <b className="ellipsis">{item.name.split("/")[0]}</b>
              <small>
                <span className="ellipsis">{item.name}</span>
              </small>
            </span>
          </a>
        );
      case "file":
        return (
          // The phone cannot open a path on the computer; it copies it to paste elsewhere.
          <button
            key={item.path}
            type="button"
            className="row"
            onClick={() =>
              void copyText(item.path).then((done) => setCopied(done ? item.path : null))
            }
          >
            <span className="tile tone-amber">
              <Icon name="file" size={18} />
            </span>
            <span className="grow ellipsis">
              <b className="ellipsis">{item.name}</b>
              <small>
                <span className="ellipsis">
                  {copied === item.path ? "Đã chép đường dẫn" : folder(item.path, item.name)}
                </span>
              </small>
            </span>
          </button>
        );
      default:
        return (
          <a key={item.src} className="row" href={item.src} target="_blank" rel="noreferrer">
            <MediaThumb found={item} />
            <span className="grow ellipsis">
              <b className="ellipsis">{item.name}</b>
              <small>
                <span className="ellipsis">
                  {item.src.startsWith("/api/")
                    ? folder(decodeURIComponent(item.src.split("path=")[1] ?? ""), item.name)
                    : item.src.replace(/^https?:\/\//, "").split("/")[0]}
                </span>
              </small>
            </span>
          </a>
        );
    }
  };
  return (
    <section className="sheet" aria-label="Tài nguyên">
      <div className="grab" />
      <header className="sheet-head">
        <button type="button" className="icon-btn" aria-label="Đóng" onClick={props.onClose}>
          <Icon name="close" />
        </button>
        <b>Tài nguyên</b>
        <button
          type="button"
          className="icon-btn"
          aria-label={view === "grid" ? "Xem dạng danh sách" : "Xem dạng lưới"}
          onClick={() => setView(view === "grid" ? "list" : "grid")}
        >
          <Icon name={view === "grid" ? "list" : "grid"} />
        </button>
      </header>
      {found.length === 0 ? (
        <p className="empty">Chưa có link, ảnh, video hay tệp nào trong cuộc trò chuyện này.</p>
      ) : (
        <div className="res-tabs">
          {RESOURCE_TABS.filter(([kind]) => count(kind) > 0).map(([kind, label, icon]) => (
            <button
              key={kind}
              type="button"
              className={`chip${show === kind ? " on" : ""}`}
              aria-pressed={show === kind}
              onClick={() => setShow(kind)}
            >
              <Icon name={icon} size={16} />
              {label} <span className="res-count">{count(kind)}</span>
            </button>
          ))}
        </div>
      )}
      {tiles.length > 0 ? (
        <div className="res-grid">
          {tiles.map((item) =>
            item.kind === "sent" ? (
              <SentFile
                key={item.attachment.id}
                attachment={item.attachment}
                connection={props.connection}
              />
            ) : item.kind === "image" || item.kind === "video" ? (
              <ResourceTile key={item.src} found={item} />
            ) : null,
          )}
        </div>
      ) : null}
      {rows.length > 0 ? <div className="list res-list">{rows.map(row)}</div> : null}
    </section>
  );
}

const HOLD_TO_QUEUE_MS = 2_000;

function Composer(props: {
  /** Where the refresh button keeps the draft across the reload. */
  readonly draftKey: string;
  /** A line about where messages go, shown over the box. */
  readonly note?: string | undefined;
  readonly draft: string;
  readonly setDraft: (text: string) => void;
  readonly placeholder: string;
  readonly disabled: boolean;
  /** `held`: Send was held down, which queues the message behind the running turn. */
  readonly onSend: (
    text: string,
    attachments: ReadonlyArray<ChatAttachment>,
    held: boolean,
  ) => Promise<void>;
  /** Holding Send queues instead of joining the running turn. */
  readonly holdToQueue?: boolean;
  /** Given where files may go with a message: photos, videos and other files. */
  readonly onUpload?: ((file: File) => Promise<ChatAttachment>) | undefined;
  /** Given while the reader is far from the end: a button back down to it. */
  readonly onDown?: (() => void) | undefined;
  /** The conversation the message joins: dictated words it makes sense of are corrected. */
  readonly context?: string | undefined;
  /** Given while a turn runs: with nothing typed, Send becomes Stop. */
  readonly onStop?: (() => Promise<void>) | undefined;
}) {
  const [error, setError] = useState<string | null>(null);
  const [stopping, setStopping] = useState(false);
  // Sends still going after a couple of seconds; a quick send shows nothing, so nothing shifts.
  const [slow, setSlow] = useState(0);
  const [files, setFiles] = useState<ReadonlyArray<PendingFile>>([]);
  const [picking, setPicking] = useState(false);
  // Past one line the text takes the full width and the buttons drop to a row below, as in the
  // Claude app. It stays that way until the box is emptied, so it cannot flip back and forth.
  const [tall, setTall] = useState(() => props.draft.includes("\n"));
  const uploading = files.some((file) => file.attachment === null && !file.failed);
  const ready = files.flatMap((file) => (file.attachment === null ? [] : [file.attachment]));
  const pick = (list: Iterable<File> | null) => {
    setPicking(false);
    const upload = props.onUpload;
    if (list === null || upload === undefined) return;
    for (const file of list) {
      // oxlint-disable-next-line effecttsgo/crypto-random-uuid -- a local React key, outside an Effect runtime
      const key = crypto.randomUUID();
      const preview = file.type.startsWith("image/") ? URL.createObjectURL(file) : null;
      setFiles((current) => [
        ...current,
        { key, name: file.name, size: file.size, preview, attachment: null, failed: false },
      ]);
      upload(file).then(
        (attachment) =>
          setFiles((current) =>
            current.map((item) => (item.key === key ? { ...item, attachment } : item)),
          ),
        (cause: unknown) => {
          setError(cause instanceof Error ? cause.message : `Không tải được ${file.name}`);
          setFiles((current) =>
            current.map((item) => (item.key === key ? { ...item, failed: true } : item)),
          );
        },
      );
    }
  };
  const drop = (key: string) =>
    setFiles((current) => {
      const gone = current.find((item) => item.key === key);
      if (gone?.preview) URL.revokeObjectURL(gone.preview);
      return current.filter((item) => item.key !== key);
    });
  const dictation = useDictation({
    draft: props.draft,
    setDraft: (text) => {
      props.setDraft(text);
      if (text.length > 40) setTall(true);
    },
    onError: setError,
    fix:
      props.context === undefined
        ? undefined
        : (heard, before) => fixSpeech(heard, props.context ?? "", before),
  });
  const canSend = !props.disabled && !uploading && (props.draft.trim() !== "" || ready.length > 0);
  const stopShown = props.onStop !== undefined && props.draft.trim() === "" && files.length === 0;
  const [holding, setHolding] = useState(false);
  const held = useRef<{ timer: ReturnType<typeof setTimeout> | undefined; fired: boolean }>({
    timer: undefined,
    fired: false,
  });
  const releaseHold = () => {
    clearTimeout(held.current.timer);
    setHolding(false);
  };
  const send = (held = false) => {
    const text = props.draft.trim();
    if (!canSend) return;
    // Words still on their way would refill the box after it is sent.
    dictation.stop(true);
    const sent = files;
    props.setDraft("");
    setTall(false);
    setFiles([]);
    setError(null);
    let late = false;
    // oxlint-disable-next-line effecttsgo/global-timers -- a React display timer, outside an Effect runtime
    const timer = setTimeout(() => {
      late = true;
      setSlow((count) => count + 1);
    }, 2_000);
    props
      .onSend(text, ready, held)
      .then(() => {
        for (const file of sent) if (file.preview) URL.revokeObjectURL(file.preview);
      })
      .catch((cause: unknown) => {
        props.setDraft(text);
        setFiles(sent);
        setError(cause instanceof Error ? cause.message : "Không gửi được tin");
      })
      .finally(() => {
        clearTimeout(timer);
        if (late) setSlow((count) => count - 1);
      });
  };
  return (
    <div className="composer-wrap">
      {/* Above the composer and apart from Send, where a thumb reaches it without misfiring. */}
      <div className="composer-tools">
        <button
          type="button"
          className="tool-round"
          aria-label="Làm mới"
          onClick={() => {
            if (props.draft !== "") sessionStorage.setItem(DRAFT_KEY + props.draftKey, props.draft);
            location.reload();
          }}
        >
          <Icon name="refresh" size={19} />
        </button>
      </div>
      {props.onDown !== undefined ? (
        <button
          type="button"
          className="tool-round tool-down"
          aria-label="Xuống tin mới nhất"
          onClick={props.onDown}
        >
          <Icon name="down" size={18} />
        </button>
      ) : null}
      {props.note !== undefined ? <p className="note">{props.note}</p> : null}
      {dictation.fixing || dictation.fixes.length > 0 ? (
        <p className="note fixnote" role="status">
          {dictation.fixes.length > 0 ? `Đã sửa theo ngữ cảnh: ${dictation.fixes.join(", ")}` : ""}
          {dictation.fixing
            ? dictation.fixes.length > 0
              ? " · đang sửa tiếp…"
              : "Đang sửa lỗi nghe…"
            : ""}
        </p>
      ) : null}
      {error ? <p className="note error">{error}</p> : null}
      {slow > 0 && error === null ? <p className="note">Đang gửi, chờ kết nối…</p> : null}
      {picking ? (
        <div className="attach-menu">
          <label>
            <Icon name="camera" size={20} />
            Chụp ảnh
            <input
              type="file"
              accept="image/*"
              capture="environment"
              hidden
              onChange={(event) => pick(event.target.files)}
            />
          </label>
          <label>
            <Icon name="image" size={20} />
            Ảnh, video
            <input
              type="file"
              accept="image/*,video/*"
              multiple
              hidden
              onChange={(event) => pick(event.target.files)}
            />
          </label>
          <label>
            <Icon name="file" size={20} />
            Tệp
            <input type="file" multiple hidden onChange={(event) => pick(event.target.files)} />
          </label>
        </div>
      ) : null}
      <form
        className={`composer${tall || files.length > 0 ? " tall" : ""}`}
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
      >
        {files.length > 0 ? (
          <div className="attach-tray">
            {files.map((file) => (
              <div
                key={file.key}
                className={`attach-chip${file.failed ? " failed" : ""}${file.attachment === null && !file.failed ? " busy" : ""}`}
              >
                {file.preview ? (
                  <img src={file.preview} alt="" />
                ) : (
                  <span className="attach-name">{file.name}</span>
                )}
                <span className="attach-kind">{fileKind(file.name)}</span>
                <button type="button" aria-label={`Bỏ ${file.name}`} onClick={() => drop(file.key)}>
                  <Icon name="close" size={14} />
                </button>
              </div>
            ))}
          </div>
        ) : null}
        {props.onUpload !== undefined ? (
          <button
            type="button"
            className="attach"
            aria-label="Đính kèm"
            aria-expanded={picking}
            onClick={() => setPicking((open) => !open)}
          >
            <Icon name="plus" size={22} />
          </button>
        ) : null}
        <textarea
          value={props.draft}
          rows={1}
          placeholder={props.placeholder}
          // Enter only breaks the line; sending is the button, as on a phone keyboard.
          enterKeyHint="enter"
          onPaste={(event) => {
            const pasted = [...event.clipboardData.items].flatMap((item) => {
              const file = item.kind === "file" ? item.getAsFile() : null;
              return file === null ? [] : [file];
            });
            if (props.onUpload === undefined) return;
            if (pasted.length === 0) {
              const text = event.clipboardData.getData("text/plain");
              if (!isLongPaste(text)) return;
              event.preventDefault();
              pick([pastedText(text)]);
              return;
            }
            // Pasted pictures come without names, or all as "image.png".
            event.preventDefault();
            pick(pasted.map((file, index) => named(file, index)));
          }}
          onKeyDown={(event) => {
            // On a computer keyboard, Ctrl/Cmd+Enter sends.
            if (
              event.key === "Enter" &&
              (event.ctrlKey || event.metaKey) &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              send();
            }
          }}
          onChange={(event) => {
            const element = event.target;
            props.setDraft(element.value);
            // How the text wrapped is known only from the box itself.
            if (element.value === "") setTall(false);
            else if (element.value.includes("\n") || element.scrollHeight > ONE_LINE_PX)
              setTall(true);
          }}
        />
        {canDictate ? (
          <button
            type="button"
            className={`mic${dictation.listening ? " on" : ""}`}
            aria-label={dictation.listening ? "Dừng ghi âm" : "Nói để nhập chữ"}
            aria-pressed={dictation.listening}
            disabled={props.disabled}
            onClick={() => {
              setError(null);
              if (dictation.listening) dictation.stop(false);
              else dictation.start();
            }}
          >
            <Icon name={dictation.listening ? "stop" : "mic"} size={21} />
          </button>
        ) : null}
        {stopShown ? (
          <button
            type="button"
            className="send stop"
            aria-label="Dừng lượt đang chạy"
            disabled={stopping}
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => {
              const stop = props.onStop;
              if (stop === undefined) return;
              setError(null);
              setStopping(true);
              stop().then(
                () => setStopping(false),
                () => {
                  setStopping(false);
                  setError("Chưa dừng được. Thử lại.");
                },
              );
            }}
          >
            <Icon name="stop" size={18} />
          </button>
        ) : (
          <button
            type="submit"
            className={`send${holding ? " holding" : ""}`}
            aria-label="Gửi"
            disabled={!canSend}
            onPointerDown={(event) => {
              // Keeps the text box focused: a closing keyboard would slide Send out from under the finger.
              event.preventDefault();
              if (props.holdToQueue !== true || !canSend) return;
              held.current.fired = false;
              setHolding(true);
              // oxlint-disable-next-line effecttsgo/global-timers -- a React press timer, outside an Effect runtime
              held.current.timer = setTimeout(() => {
                held.current.fired = true;
                setHolding(false);
                navigator.vibrate?.(30);
                send(true);
              }, HOLD_TO_QUEUE_MS);
            }}
            onPointerUp={releaseHold}
            onPointerLeave={releaseHold}
            onPointerCancel={releaseHold}
            onContextMenu={(event) => event.preventDefault()}
            onClick={(event) => {
              // The hold already sent it; the click that ends the press must not send again.
              if (!held.current.fired) return;
              held.current.fired = false;
              event.preventDefault();
            }}
          >
            <Icon name="send" size={20} />
          </button>
        )}
      </form>
    </div>
  );
}

// The reply to the last real request: what a session says after a monitor ends repeats nothing new.
function lastAnswer(messages: ReadonlyArray<DuetTaskMessage>): string | undefined {
  let answer: string | undefined;
  let notice = false;
  // Records come in id order, which can put a notice after the reply it started.
  const byTime = messages.toSorted((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  for (const message of byTime) {
    if (message.role === "user") notice = message.notice === true;
    else if (!notice) answer = message.text;
  }
  return answer;
}

// A finished sub-session shows the start of its answer right in the chat, so a simple result is
// read here; the full text is one tap away.
// The card and its result preview bridge the gap until the secretary reports; the report then says
// it all, so the card shrinks to a link down to it.
function LaunchedCard(props: {
  readonly task: DuetTask;
  /** The report on this card's work, once the secretary has written it. */
  readonly reportId: string | undefined;
  readonly newest: boolean;
  readonly onOpen: () => void;
}) {
  const { task } = props;
  const [result, setResult] = useState<{ readonly key: string; readonly text: string } | null>(
    null,
  );
  const key = `${task.threadId}:${task.completedAt ?? ""}`;
  const done = task.status === "done" && props.reportId === undefined && props.newest;
  useEffect(() => {
    if (!done) return;
    let stopped = false;
    void fetchTaskMessages(task.threadId).then((messages) => {
      const answer = messages === null ? undefined : lastAnswer(messages);
      if (!stopped && answer !== undefined) setResult({ key, text: answer });
    });
    return () => {
      stopped = true;
    };
  }, [done, key, task.threadId]);
  const preview = result !== null && result.key === key ? result.text : null;
  const reportId = props.reportId;
  if (reportId !== undefined && task.status !== "running") {
    return (
      <div className="slink-card">
        <button
          type="button"
          className="slink"
          onClick={() =>
            document
              .getElementById(`msg-${reportId}`)
              ?.scrollIntoView({ behavior: "smooth", block: "start" })
          }
        >
          <ProviderMark provider={task.provider} variant="inline" />
          <span className="ellipsis">{task.title}</span>
          <span className={`slink-state tone-text-${taskTone(task)}`}>
            {taskLabel(task)} · Xem kết quả
          </span>
          <Icon name="down" size={15} />
        </button>
      </div>
    );
  }
  return (
    <div className="slink-card">
      <button type="button" className="slink" onClick={props.onOpen}>
        <ProviderMark provider={task.provider} variant="inline" />
        <span className="ellipsis">{task.title}</span>
        <span className={`slink-state tone-text-${taskTone(task)}`}>
          {task.status === "running" ? <Spark /> : null}
          {taskLabel(task)}
        </span>
        <Icon name="chevron" size={15} />
      </button>
      {preview !== null ? (
        <>
          <div className="slink-preview">
            <RichText text={preview} />
          </div>
          <button type="button" className="slink-more" onClick={props.onOpen}>
            Đọc đầy đủ
          </button>
        </>
      ) : null}
    </div>
  );
}

// A suggestion is one pill under the reply: tapping starts it in the chat and leaves it marked
// as started. No checkbox, which would read as "tick when done".
function TodoItem(props: {
  readonly text: string;
  readonly done: boolean;
  readonly onToggle: () => void;
  readonly onDismiss?: () => void;
  readonly onFill?: (() => void) | undefined;
  readonly onDo: () => void;
}) {
  if (props.done) {
    return (
      <p className="suggest started">
        <Icon name="check" size={15} />
        <span>{props.text}</span>
      </p>
    );
  }
  const main = (
    <button
      type="button"
      className="suggest"
      onClick={(event) => {
        event.stopPropagation();
        props.onToggle();
        props.onDo();
      }}
    >
      <Icon name="reply" size={16} />
      <span>{props.text}</span>
    </button>
  );
  const { onDismiss, onFill } = props;
  if (onDismiss === undefined) return main;
  return (
    <span className="suggest-pair">
      {main}
      {onFill ? (
        <button
          type="button"
          className="suggest-x"
          aria-label={`Đưa vào ô nhắn để sửa: ${props.text}`}
          onClick={(event) => {
            event.stopPropagation();
            onFill();
          }}
        >
          <Icon name="edit" size={16} />
        </button>
      ) : null}
      <button
        type="button"
        className="suggest-x"
        aria-label={`Bỏ gợi ý: ${props.text}`}
        onClick={(event) => {
          event.stopPropagation();
          onDismiss();
        }}
      >
        <Icon name="close" size={15} />
      </button>
    </span>
  );
}

function Suggestions(props: {
  readonly updating: boolean;
  readonly text: string;
  readonly scope: string;
  readonly current: ReadonlySet<string>;
  readonly done: ReadonlySet<string>;
  readonly onToggle: (id: string) => void;
  readonly onDismiss: (id: string) => void;
  readonly onFill: ((text: string) => void) | undefined;
  readonly onDo: (text: string) => void;
}) {
  // A later report on the same sub-session replaced the suggestions it no longer lists.
  const shown = splitReport(props.text)
    .todos.map((text) => ({ text, id: todoId(props.scope, text) }))
    .filter((todo) => props.current.has(todo.id) || props.done.has(todo.id))
    .filter((todo) => !props.done.has(`x:${todo.id}`));
  if (shown.length === 0) return null;
  return (
    <div className={`suggests${props.updating ? " updating" : ""}`}>
      {/* The secretary lists every open item of the channel, not only ones this reply is about. */}
      <p className="suggests-head">
        {props.updating ? "Thư ký đang cập nhật việc còn chờ…" : "Việc còn chờ bạn trong kênh"}
      </p>
      {shown.map((todo) => (
        <TodoItem
          key={todo.id}
          text={todo.text}
          done={props.done.has(todo.id)}
          onToggle={() => props.onToggle(todo.id)}
          onDismiss={() => props.onDismiss(todo.id)}
          onFill={props.onFill && (() => props.onFill?.(todo.text))}
          onDo={() => props.onDo(todo.text)}
        />
      ))}
    </div>
  );
}

type WorkState = "need" | "run" | "review" | "done" | "fail";

const WORK_LABEL: Record<WorkState, string> = {
  need: "Cần bạn",
  run: "Đang làm",
  // A sub-session is only Đang làm, Đã xong, Đã dừng or Gặp lỗi (ADR-0008); the unread dot marks new results.
  review: "Đã xong",
  done: "Đã xong",
  fail: "Gặp lỗi",
};

function StateMark(props: { readonly state: WorkState }) {
  const { state } = props;
  return (
    <svg
      className={`state-mark state-${state}`}
      width="24"
      height="24"
      viewBox="0 0 24 24"
      aria-hidden="true"
    >
      {state === "done" || state === "review" ? (
        <>
          <circle cx="12" cy="12" r="9" fill="currentColor" />
          <path
            d="m8 12.2 2.7 2.6L16 9.5"
            fill="none"
            stroke="#fff"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      ) : (
        <circle
          cx="12"
          cy="12"
          r="8.5"
          fill="none"
          stroke={state === "run" ? "var(--line2)" : "currentColor"}
          strokeWidth="2"
          transform="rotate(-70 12 12)"
        />
      )}
      {state === "need" ? <path d="M12 7a5 5 0 0 1 0 10Z" fill="currentColor" /> : null}
      {state === "run" ? (
        <path
          d="M12 3.5a8.5 8.5 0 0 1 8.5 8.5"
          fill="none"
          stroke="var(--ink)"
          strokeWidth="2"
          strokeLinecap="round"
        />
      ) : null}
      {state === "fail" ? (
        <path
          d="M12 7.5v5M12 16h.01"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
        />
      ) : null}
    </svg>
  );
}

function since(at: number) {
  // oxlint-disable-next-line effecttsgo/global-date -- a display label computed in render, outside an Effect runtime
  const minutes = Math.max(0, Math.round((Date.now() - at) / 60_000));
  if (minutes < 1) return "vừa xong";
  if (minutes < 60) return `${minutes} phút`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} giờ`;
  return `${Math.round(hours / 24)} ngày`;
}

/** What the session made, from the secretary's report, so the user can judge it in place. */
function ResultPreview(props: { readonly text: string | undefined; readonly onSeen: () => void }) {
  const [broken, setBroken] = useState(false);
  const result = props.text === undefined ? null : findResult(props.text);
  if (result === null || broken) return null;
  const open = (event: { stopPropagation: () => void }) => {
    event.stopPropagation();
    props.onSeen();
  };
  if (result.kind === "image") {
    return (
      <a
        className="work-result shot"
        href={result.src}
        target="_blank"
        rel="noreferrer"
        onClick={open}
      >
        <img src={result.src} alt={result.name} loading="lazy" onError={() => setBroken(true)} />
      </a>
    );
  }
  const body = (
    <>
      <span className={`result-icon ${result.kind}`}>
        <Icon name={result.kind === "video" ? "play" : result.kind === "link" ? "globe" : "file"} />
      </span>
      <span className="result-text">
        <b className="ellipsis">{result.name}</b>
        <small>
          {result.kind === "video"
            ? "Video · bấm để xem"
            : result.kind === "link"
              ? "Trang web"
              : "Tài liệu"}
        </small>
      </span>
    </>
  );
  return result.kind === "file" ? (
    <span className="work-result doc">{body}</span>
  ) : (
    <a
      className="work-result doc"
      href={result.href}
      target="_blank"
      rel="noreferrer"
      onClick={open}
    >
      {body}
    </a>
  );
}

type WorkSort = "priority" | "recent";

/** Which secretary launched a session: its channel, or Mọi thứ for anything no channel claims. */
const channelOfTask = (channels: ReadonlyArray<Channel>, task: DuetTask) =>
  channels.find(
    (channel) =>
      // A session belongs to the secretary that launched it, never to a project (ADR-0007).
      channel.id !== MAIN_CHANNEL_ID && launchedBy(channel.id, task),
  ) ??
  channels.find((channel) => channel.id === MAIN_CHANNEL_ID) ??
  null;

const ALL_CHANNELS = "*";
// Sessions one secretary launched this close together came from the same reply.
const BATCH_GAP_MS = 3 * 60_000;
const STATE_RANK: Record<WorkState, number> = { need: 0, fail: 1, run: 2, review: 3, done: 4 };

/** The words every title shares at its start and end, and what is left of each. */
function splitTitles(titles: ReadonlyArray<string>) {
  const words = titles.map((title) => title.split(/\s+/).filter(Boolean));
  const shortest = Math.min(...words.map((list) => list.length));
  let head = 0;
  while (head < shortest - 1 && words.every((list) => list[head] === words[0]![head])) head++;
  let tail = 0;
  while (
    head + tail < shortest - 1 &&
    words.every((list) => list[list.length - 1 - tail] === words[0]![words[0]!.length - 1 - tail])
  )
    tail++;
  const first = words[0]!;
  const shared = [first.slice(0, head).join(" "), first.slice(first.length - tail).join(" ")];
  return {
    title: head + tail === 0 ? "" : shared.filter(Boolean).join(" … "),
    parts: words.map((list) => list.slice(head, list.length - tail).join(" ")),
  };
}
const WORK_GROUPS: ReadonlyArray<{
  readonly label: string;
  readonly states: ReadonlyArray<WorkState>;
}> = [
  // A finished result waits on the user like a question does, so it sits with them.
  { label: "Quan trọng", states: ["need", "fail", "review"] },
  { label: "Đang làm", states: ["run"] },
];
// The filter's states; a result the user has seen leaves Việc (it stays in Phiên).
const OPEN_STATES = ["need", "fail", "review", "run"] as const;

function TodoView(props: {
  readonly channel: Channel;
  /** The secretary is replying, and its reply restates the list. */
  readonly updating: boolean;
  readonly channels: ReadonlyArray<Channel>;
  readonly threadId: string | undefined;
  readonly messages: ReadonlyArray<MainMessage>;
  readonly questions: ReadonlyArray<ThreadPendingUserInput>;
  readonly todos: ReadonlyArray<Todo>;
  readonly doneTodos: ReadonlySet<string>;
  readonly reported: ReadonlySet<string>;
  readonly summaries: ReadonlyMap<string, string>;
  readonly seen: Record<string, string>;
  readonly tasks: ReadonlyArray<DuetTask>;
  readonly onMenu: () => void;
  readonly onToggleTodo: (id: string) => void;
  readonly onDoTodo: (text: string) => void;
  readonly onOpenTask: (threadId: string) => void;
  readonly onSeen: (threadId: string) => void;
  readonly onOpenChat: () => void;
  readonly connection: DuetConnection | null;
}) {
  const { channel } = props;
  // The list starts on the channel the user is in; other channels are one tap away.
  const [scope, setScope] = useState(channel.id);
  const [sort, setSort] = useState<WorkSort>("priority");
  const [states, setStates] = useState<ReadonlySet<WorkState>>(
    () => new Set<WorkState>(OPEN_STATES),
  );
  const [menu, setMenu] = useState<"scope" | "filter" | null>(null);
  const [folded, setFolded] = useState<ReadonlySet<string>>(() => new Set());
  const [query, setQuery] = useState<string | null>(null);
  const allChannels = scope === ALL_CHANNELS;
  const here = scope === channel.id;
  const scopeChannel = props.channels.find((candidate) => candidate.id === scope) ?? null;

  // This chat also claims the sessions its own messages launched or got reports on.
  const inChannel = new Set<string>();
  // The secretary's latest report on each session: what the user is shown of its result (ADR-0007).
  const reports = new Map<string, { readonly text: string; readonly at: number }>();
  const messageAt = new Map(props.messages.map((message) => [message.id, message.at]));
  for (const item of buildTimeline(props.messages, props.tasks, props.threadId)) {
    if (item.kind !== "assistant") continue;
    for (const reported of [
      ...(item.task === null ? [] : [item.task]),
      ...item.reports.map((r) => r.task),
    ]) {
      inChannel.add(reported.threadId);
      reports.set(reported.threadId, { text: item.text, at: messageAt.get(item.id) ?? 0 });
    }
    for (const launched of item.launched) inChannel.add(launched.threadId);
  }
  const owner = (task: DuetTask) =>
    inChannel.has(task.threadId) ? channel : channelOfTask(props.channels, task);

  const openTodos = props.todos.filter((todo) => !props.doneTodos.has(todo.id));
  // A result reaches the user through the secretary that launched it; until it reports, the work
  // is still that secretary's (ADR-0007). Only this chat's secretary is known to have reported.
  // Writing in the chat after a report means the user read it there.
  const lastWroteAt = Math.max(
    0,
    ...props.messages.filter((message) => message.authored).map((message) => message.at),
  );
  const readInChat = (task: DuetTask) => (reports.get(task.threadId)?.at ?? Infinity) < lastWroteAt;
  const waitsOnSecretary = (task: DuetTask) =>
    task.parent === props.threadId &&
    (task.status === "done" || task.status === "idle") &&
    !props.reported.has(task.threadId);
  const needle = query?.trim().toLocaleLowerCase("vi") ?? "";
  const rows = props.tasks
    .filter((task) => allChannels || owner(task)?.id === scope)
    .map((task) => {
      const todos = openTodos.filter((todo) => todo.task?.threadId === task.threadId);
      const summary = props.summaries.get(task.threadId) ?? "";
      const state: WorkState =
        task.approval !== null || todos.length > 0
          ? "need"
          : task.status === "running" || task.status === "waiting"
            ? "run"
            : task.status === "failed" && !props.reported.has(task.threadId)
              ? "fail"
              : waitsOnSecretary(task)
                ? "run"
                : isUnread(task, props.seen) && !readInChat(task)
                  ? "review"
                  : "done";
      const detail =
        task.approval !== null
          ? `xin ${approvalLabel(task.approval.kind)}`
          : todos.length > 0
            ? todos[0]!.text
            : waitsOnSecretary(task)
              ? "thư ký đang xem kết quả"
              : state === "run"
                ? task.projectTitle
                : summary || task.projectTitle;
      const at = Date.parse(task.completedAt ?? task.startedAt ?? task.createdAt);
      return { task, todos, state, detail, at, owner: owner(task) };
    })
    .filter(
      (row) =>
        states.has(row.state) &&
        (needle === "" ||
          `${row.task.title} ${row.detail}`.toLocaleLowerCase("vi").includes(needle)),
    )
    .toSorted((a, b) => b.at - a.at);
  type Row = (typeof rows)[number];
  // Sessions launched by one reply read as one line with their own lines under it; a search
  // looks for one session, so it lists them flat.
  const batches: Array<{ readonly rows: ReadonlyArray<Row>; readonly state: WorkState }> = [];
  const byLaunch = rows.toSorted(
    (a, b) =>
      a.task.parent.localeCompare(b.task.parent) ||
      Date.parse(a.task.createdAt) - Date.parse(b.task.createdAt),
  );
  for (const row of byLaunch) {
    const last = batches.at(-1)?.rows.at(-1);
    const joins =
      needle === "" &&
      last !== undefined &&
      last.task.parent === row.task.parent &&
      Date.parse(row.task.createdAt) - Date.parse(last.task.createdAt) <= BATCH_GAP_MS;
    if (joins) {
      const batch = batches.pop()!;
      batches.push({
        rows: [...batch.rows, row],
        state: STATE_RANK[row.state] < STATE_RANK[batch.state] ? row.state : batch.state,
      });
    } else batches.push({ rows: [row], state: row.state });
  }
  const latest = (batch: (typeof batches)[number]) => Math.max(...batch.rows.map((row) => row.at));
  const ordered = batches
    .map((batch) => ({ ...batch, rows: batch.rows.toSorted((a, b) => b.at - a.at) }))
    .toSorted((a, b) => latest(b) - latest(a));
  // Questions and chat suggestions belong to the chat open now.
  const showChat = (here || allChannels) && needle === "" && states.has("need");
  const questions = showChat ? props.questions : [];
  const chatTodos = showChat ? openTodos.filter((todo) => todo.task === null) : [];
  const chatCount = questions.length + (chatTodos.length > 0 ? 1 : 0);
  const groups = (
    sort === "priority"
      ? WORK_GROUPS.map((group, index) => ({
          label: group.label,
          // What the user has to answer leads the first group.
          chat: index === 0,
          batches: ordered.filter((batch) => group.states.includes(batch.state)),
        }))
      : [{ label: "", chat: true, batches: ordered }]
  ).filter((group) => group.batches.length > 0 || (group.chat && chatCount > 0));
  const toggleFold = (label: string) =>
    setFolded((current) => {
      const next = new Set(current);
      if (!next.delete(label)) next.add(label);
      return next;
    });

  const toggleState = (state: WorkState) =>
    setStates((current) => {
      const next = new Set(current);
      if (!next.delete(state)) next.add(state);
      return next;
    });

  const todoCard = (todos: ReadonlyArray<Todo>) => (
    <div className={`work-card suggests${props.updating ? " updating" : ""}`}>
      {todos.map((todo) => (
        <TodoItem
          key={todo.id}
          text={todo.text}
          done={false}
          onToggle={() => props.onToggleTodo(todo.id)}
          onDo={() => props.onDoTodo(todo.text)}
        />
      ))}
    </div>
  );

  const workRow = (row: Row, child: { readonly title: string } | null) => (
    <div
      key={row.task.threadId}
      role="button"
      tabIndex={0}
      className={child === null ? "work-row" : "work-row child"}
      onClick={() => props.onOpenTask(row.task.threadId)}
      onKeyDown={(event) => {
        if (event.key === "Enter") props.onOpenTask(row.task.threadId);
      }}
    >
      <StateMark state={row.state} />
      <span className="work-main">
        <span className="work-title">
          <b>{child?.title ?? row.task.title}</b>
          <span className="work-when">
            {isUnread(row.task, props.seen) ? <span className="unread" /> : null}
            {since(row.at)}
          </span>
        </span>
        {row.state === "need" && row.todos[0]?.context ? (
          <p className="work-context">{row.todos[0].context}</p>
        ) : (
          <span className="work-sub-line">
            <small className="work-sub">
              <em className={`state-${row.state}`}>{WORK_LABEL[row.state]}</em>
              {row.detail && !(child !== null && row.detail === row.task.projectTitle)
                ? ` · ${row.detail}`
                : ""}
            </small>
            {allChannels && child === null && row.owner !== null ? (
              <small className="work-channel">
                <ChannelIcon channel={row.owner} />
                <span className="ellipsis">{row.owner.title}</span>
              </small>
            ) : null}
          </span>
        )}
        {row.todos.length > 0 ? todoCard(row.todos) : null}
        {row.state === "review" || row.state === "need" ? (
          <ResultPreview
            text={reports.get(row.task.threadId)?.text}
            onSeen={() => props.onSeen(row.task.threadId)}
          />
        ) : null}
      </span>
    </div>
  );

  return (
    <>
      <TopBar onMenu={props.onMenu}>
        <b className="top-title">Việc</b>
        <span className="fab-space" />
      </TopBar>
      <main className="page work">
        <div className="work-bar">
          <button
            type="button"
            className="work-scope"
            aria-expanded={menu === "scope"}
            onClick={() => setMenu(menu === "scope" ? null : "scope")}
          >
            {scopeChannel === null ? null : <ChannelIcon channel={scopeChannel} />}
            <span className="ellipsis">{scopeChannel?.title ?? "Tất cả kênh"}</span>
            <Icon name="expand" size={20} />
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label="Tìm"
            aria-pressed={query !== null}
            onClick={() => setQuery(query === null ? "" : null)}
          >
            <Icon name="search" />
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label="Sắp xếp và lọc"
            aria-expanded={menu === "filter"}
            onClick={() => setMenu(menu === "filter" ? null : "filter")}
          >
            <Icon name="filter" />
          </button>
          {menu === null ? null : (
            <>
              <button
                type="button"
                className="more-scrim"
                aria-label="Đóng"
                onClick={() => setMenu(null)}
              />
              {menu === "scope" ? (
                <div className="work-menu scope" role="menu">
                  {[
                    { id: ALL_CHANNELS, title: "Tất cả kênh", item: null },
                    ...props.channels.map((item) => ({ id: item.id, title: item.title, item })),
                  ].map((option) => (
                    <button
                      key={option.id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={scope === option.id}
                      onClick={() => {
                        setScope(option.id);
                        setMenu(null);
                      }}
                    >
                      {option.item === null ? null : <ChannelIcon channel={option.item} />}
                      <span className="grow">{option.title}</span>
                      {scope === option.id ? <Icon name="check" size={18} /> : null}
                    </button>
                  ))}
                </div>
              ) : (
                <div className="work-menu filter" role="menu">
                  <p className="more-title">Sắp xếp theo</p>
                  {(
                    [
                      ["priority", "Mức độ ưu tiên"],
                      ["recent", "Gần đây"],
                    ] as const
                  ).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      role="menuitemradio"
                      aria-checked={sort === value}
                      onClick={() => setSort(value)}
                    >
                      <span className="work-tick">
                        {sort === value ? <Icon name="check" size={18} /> : null}
                      </span>
                      <span className="grow">{label}</span>
                    </button>
                  ))}
                  <p className="more-title">Trạng thái</p>
                  {OPEN_STATES.map((state) => (
                    <button
                      key={state}
                      type="button"
                      role="menuitemcheckbox"
                      aria-checked={states.has(state)}
                      onClick={() => toggleState(state)}
                    >
                      <span className="work-tick">
                        {states.has(state) ? <Icon name="check" size={18} /> : null}
                      </span>
                      <StateMark state={state} />
                      <span className="grow">
                        {state === "review" ? "Đã xong, chưa xem" : WORK_LABEL[state]}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
        {query === null ? null : (
          <input
            className="work-search"
            type="search"
            value={query}
            placeholder="Tìm việc"
            autoFocus
            onChange={(event) => setQuery(event.target.value)}
          />
        )}
        {groups.map((group) => (
          <section key={group.label} className="work-group">
            {group.label === "" ? null : (
              <h2 className="work-head">
                <button
                  type="button"
                  aria-expanded={!folded.has(group.label)}
                  onClick={() => toggleFold(group.label)}
                >
                  {group.label} ·{" "}
                  {(group.chat ? chatCount : 0) +
                    group.batches.reduce((sum, batch) => sum + batch.rows.length, 0)}
                  <Icon name="expand" size={18} />
                </button>
              </h2>
            )}
            {folded.has(group.label) ? null : group.chat ? (
              <>
                {/* What the user has to handle shows as itself, answerable here, with no status line. */}
                {questions.map((request) => (
                  <Question
                    key={request.requestId}
                    request={request}
                    connection={props.connection}
                  />
                ))}
                {chatTodos.length > 0 ? (
                  <div className="work-row" onClick={props.onOpenChat}>
                    <StateMark state="need" />
                    <span className="work-main">
                      <span className="work-title">
                        <b className="work-ask">{chatTodos[0]!.context || "Thư ký đề xuất"}</b>
                      </span>
                      {todoCard(chatTodos)}
                    </span>
                  </div>
                ) : null}
              </>
            ) : null}
            {(folded.has(group.label) ? [] : group.batches).map((batch) => {
              if (batch.rows.length === 1) return workRow(batch.rows[0]!, null);
              // Each child keeps only what sets it apart from the shared title.
              const split = splitTitles(batch.rows.map((row) => row.task.title));
              const first = batch.rows[0]!;
              const owner = first.owner;
              const count = batch.rows.filter(
                (row) => WORK_LABEL[row.state] === WORK_LABEL[batch.state],
              ).length;
              return (
                <div key={first.task.threadId} className="work-batch">
                  <div className="work-row parent">
                    <StateMark state={batch.state} />
                    <span className="work-main">
                      <span className="work-title">
                        <b>
                          {split.title ||
                            `${batch.rows.length} việc giao lúc ${clock.format(Date.parse(first.task.createdAt))}`}
                        </b>
                        <span className="work-when">
                          {batch.rows.some((row) => isUnread(row.task, props.seen)) ? (
                            <span className="unread" />
                          ) : null}
                          {since(latest(batch))}
                        </span>
                      </span>
                      <span className="work-sub-line">
                        <small className="work-sub">
                          <em className={`state-${batch.state}`}>
                            {WORK_LABEL[batch.state]} {count}/{batch.rows.length}
                          </em>
                          {` · ${first.task.projectTitle}`}
                        </small>
                        {allChannels && owner !== null ? (
                          <small className="work-channel">
                            <ChannelIcon channel={owner} />
                            <span className="ellipsis">{owner.title}</span>
                          </small>
                        ) : null}
                      </span>
                    </span>
                  </div>
                  <div className="work-children">
                    {batch.rows.map((row, index) =>
                      workRow(row, { title: split.parts[index] || row.task.title }),
                    )}
                  </div>
                </div>
              );
            })}
          </section>
        ))}
        {rows.length === 0 && questions.length === 0 && chatTodos.length === 0 ? (
          <p className="empty">
            {needle !== ""
              ? "Không tìm thấy việc nào."
              : states.size === OPEN_STATES.length
                ? "Không có gì chờ bạn. Gõ bên dưới để giao việc mới."
                : "Không có việc nào khớp bộ lọc."}
          </p>
        ) : null}
      </main>
    </>
  );
}

const PROVIDER_STATUS: Record<DuetProvider["status"], string> = {
  ready: "Sẵn sàng",
  warning: "Dùng được, có cảnh báo",
  error: "Lỗi, mở T3 Code trên máy để xem",
  disabled: "Đã tắt",
};

const WEEKDAYS = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];

function windowName(window: DuetUsage["windows"][number]): string {
  if (window.label !== "Session" && window.label !== "Weekly") return `Tuần · ${window.label}`;
  if (window.kind === "weekly") return "Tuần";
  const minutes = window.minutes ?? 300;
  return minutes % 60 === 0 ? `${minutes / 60} giờ` : `${minutes} phút`;
}

function resetText(resetsAt: string | null, now: number): string | null {
  if (resetsAt === null) return null;
  // oxlint-disable-next-line effecttsgo/global-date -- a display label computed in render, outside an Effect runtime
  const at = new Date(resetsAt);
  const left = at.getTime() - now;
  if (!Number.isFinite(left)) return null;
  if (left <= 0) return "vừa làm mới";
  const minutes = Math.ceil(left / 60_000);
  if (minutes < 60) return `làm mới sau ${minutes} phút`;
  if (minutes < 24 * 60) {
    const rest = minutes % 60;
    return `làm mới sau ${Math.floor(minutes / 60)} giờ${rest > 0 ? ` ${rest} phút` : ""}`;
  }
  const time = `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
  // Within a week the weekday alone names the day.
  const date = minutes < 6 * 24 * 60 ? "" : ` ${at.getDate()}/${at.getMonth() + 1}`;
  return `làm mới ${WEEKDAYS[at.getDay()]}${date} ${time}`;
}

const usageTone = (used: number) => (used >= 90 ? "bad" : used >= 70 ? "warn" : "ok");

/** Short name under a ring: "5 giờ", "Tuần", or the model a weekly limit belongs to. */
const ringName = (window: DuetUsage["windows"][number]) =>
  window.label === "Session" || window.label === "Weekly" ? windowName(window) : window.label;

const RING_SIZE = 14;
const RING_STROKE = 2.5;

function UsageRing(props: { readonly used: number | null; readonly label: string }) {
  const center = RING_SIZE / 2;
  const radius = center - RING_STROKE / 2;
  const length = 2 * Math.PI * radius;
  const used = props.used === null ? 0 : Math.min(100, Math.max(0, props.used));
  return (
    <span
      className={`ring ${props.used === null ? "none" : usageTone(used)}`}
      role="meter"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={used}
      aria-label={
        props.used === null ? `${props.label}: chưa có số` : `${props.label}: đã dùng ${used}%`
      }
    >
      <svg width={RING_SIZE} height={RING_SIZE} viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`}>
        <circle cx={center} cy={center} r={radius} strokeWidth={RING_STROKE} />
        {used > 0 ? (
          <circle
            cx={center}
            cy={center}
            r={radius}
            strokeWidth={RING_STROKE}
            strokeDasharray={`${(used / 100) * length} ${length}`}
            transform={`rotate(-90 ${center} ${center})`}
          />
        ) : null}
      </svg>
      <span className="badge-name">{props.label}</span>
      <b>{props.used === null ? "–" : used >= 100 ? "Hết" : `${used}%`}</b>
    </span>
  );
}

function UsageRings(props: { readonly usage: DuetUsage }) {
  if (props.usage.needsAccess || props.usage.windows.length === 0) return null;
  const noSession = !props.usage.windows.some((window) => window.kind === "session");
  return (
    <span className="rings">
      {noSession ? <UsageRing used={null} label="5 giờ" /> : null}
      {props.usage.windows.map((window) => (
        <UsageRing
          key={window.label + window.kind}
          used={Math.round(window.usedPercent)}
          label={ringName(window)}
        />
      ))}
    </span>
  );
}

/** One line under the agent's name: what is used up, else when the fullest limit refills. */
function UsageNote(props: { readonly usage: DuetUsage; readonly driver: string }) {
  const now = useSyncExternalStore(onMinute, readMinute);
  if (props.usage.needsAccess) {
    return (
      <small className="usage-note">Chưa cho phép đọc mức dùng. Mở T3 Code trên máy để bật.</small>
    );
  }
  const top = props.usage.windows.toSorted((a, b) => b.usedPercent - a.usedPercent)[0];
  if (top === undefined) return null;
  const reset = resetText(top.resetsAt, now);
  if (top.usedPercent >= 100) {
    return (
      <small className="usage-note tone-text-bad">
        Hết {ringName(top).toLowerCase()}
        {reset ? ` · ${reset.replace("làm mới ", "")}` : ""}
      </small>
    );
  }
  return reset ? <small className="usage-note">{reset.replace("làm mới", "Làm mới")}</small> : null;
}

function MachineView(props: {
  readonly status: ConnectionStatus;
  readonly push: PushState;
  readonly onEnablePush: () => void;
  readonly todoTap: "send" | "fill";
  readonly onTodoTap: (next: "send" | "fill") => void;
  readonly onMenu: () => void;
}) {
  const hints = useSyncExternalStore(watchHints, readHints);
  const [providers, setProviders] = useState<ReadonlyArray<DuetProvider> | null>(null);
  useEffect(() => {
    let stopped = false;
    void fetchProviders().then((next) => {
      if (!stopped) setProviders((current) => current ?? next);
    });
    void fetchProviders(true).then((next) => {
      if (!stopped && next.length > 0) setProviders(next);
    });
    return () => {
      stopped = true;
    };
  }, []);
  return (
    <>
      <TopBar onMenu={props.onMenu} />
      <main className="page">
        <h1>Máy</h1>
        <p className="lead">
          <span className={`led ${props.status === "online" ? "ok" : "bad"}`} />
          {props.status === "online" ? "Máy tính đang kết nối" : "Chưa kết nối được tới máy tính"}
        </p>
        <h2>Trợ lý</h2>
        <div className="list">
          {providers === null ? <p className="row muted">Đang tải…</p> : null}
          {providers?.length === 0 ? (
            <p className="row muted">Chưa có trợ lý nào. Cài Claude Code hoặc Codex trên máy.</p>
          ) : null}
          {providers?.map((provider) => (
            <div key={provider.driver + provider.name} className="row agent">
              <span className="tile tone-plain">
                <ProviderMark provider={provider.driver} variant="inline" />
              </span>
              <span className="grow">
                <b>{providerName(provider.driver)}</b>
                <small>
                  <span
                    className={`led ${provider.status === "ready" ? "ok" : provider.status === "warning" ? "warn" : "bad"}`}
                  />
                  {PROVIDER_STATUS[provider.status]}
                </small>
                {provider.usage ? (
                  <UsageNote usage={provider.usage} driver={provider.driver} />
                ) : null}
              </span>
              {provider.usage ? <UsageRings usage={provider.usage} /> : null}
            </div>
          ))}
        </div>
        <h2>Thông báo</h2>
        <div className="list">
          <div className="row">
            <span className="tile tone-sky">
              <Icon name="bell" size={18} />
            </span>
            <span className="grow">
              <b>Trên thiết bị này</b>
              <small>
                {props.push === "on"
                  ? "Báo khi xong, khi hỏi, khi kẹt"
                  : props.push === "denied"
                    ? "Bị chặn, bật lại trong cài đặt trình duyệt"
                    : props.push === "unsupported"
                      ? "Trình duyệt này không hỗ trợ. Hãy thêm vào màn hình chính"
                      : "Đang tắt"}
              </small>
            </span>
            {props.push === "off" ? (
              <button type="button" className="btn small" onClick={props.onEnablePush}>
                Bật
              </button>
            ) : (
              <span className={`switch${props.push === "on" ? " on" : ""}`} />
            )}
          </div>
          <div className="row">
            <span className="tile tone-violet">
              <Icon name="moon" size={18} />
            </span>
            <span className="grow">
              <b>Giờ yên lặng</b>
              <small>22:00 – 07:00 · việc cần duyệt vẫn báo ngay</small>
            </span>
          </div>
          <div className="row">
            <span className="tile tone-amber">
              <Icon name="clock" size={18} />
            </span>
            <span className="grow">
              <b>Bản tin</b>
              <small>Quét sáng 06:00 · tổng kết tối 21:00</small>
            </span>
          </div>
        </div>
        <h2>Trò chuyện</h2>
        <div className="list">
          <button
            type="button"
            className="row"
            role="switch"
            aria-checked={props.todoTap === "fill"}
            onClick={() => props.onTodoTap(props.todoTap === "fill" ? "send" : "fill")}
          >
            <span className="tile tone-sage">
              <Icon name="reply" size={18} />
            </span>
            <span className="grow">
              <b>Bấm gợi ý để sửa trước khi gửi</b>
              <small>
                {props.todoTap === "fill"
                  ? "Gợi ý được điền vào ô nhắn tin"
                  : "Đang tắt: bấm gợi ý là gửi luôn"}
              </small>
            </span>
            <span className={`switch${props.todoTap === "fill" ? " on" : ""}`} />
          </button>
          <button
            type="button"
            className="row"
            role="switch"
            aria-checked={hints}
            onClick={() => setHints(!hints)}
          >
            <span className="tile tone-sage">
              <Icon name="hand" size={18} />
            </span>
            <span className="grow">
              <b>Hiện hướng dẫn các tính năng ẩn</b>
              <small>
                {hints
                  ? "Mẹo dùng hiện dưới ô nhắn tin"
                  : "Đang tắt: ô nhắn tin gọn, không kèm mẹo"}
              </small>
            </span>
            <span className={`switch${hints ? " on" : ""}`} />
          </button>
        </div>
      </main>
    </>
  );
}

function SessionsSheet(props: {
  /** The channel the user is in: the list starts on its sessions. */
  readonly channel: Channel;
  readonly channels: ReadonlyArray<Channel>;
  readonly tasks: ReadonlyArray<DuetTask>;
  /** Sessions the user ran in other agents, newest first; `null` until read. */
  readonly elsewhere: ReadonlyArray<AgentSession> | null;
  readonly onOpenElsewhere: (session: AgentSession) => void;
  readonly seen: Record<string, string>;
  readonly onClose: () => void;
  readonly onOpen: (threadId: string) => void;
  readonly onNew: () => void;
}) {
  const isMain = props.channel.id === MAIN_CHANNEL_ID;
  const [all, setAll] = useState(isMain);
  const tasks = all
    ? props.tasks
    : props.tasks.filter((task) => channelOfTask(props.channels, task)?.id === props.channel.id);
  const groups: ReadonlyArray<readonly [string, ReadonlyArray<DuetTask>]> = [
    ["Đang làm", tasks.filter((task) => task.status === "running" || task.status === "waiting")],
    [
      "Gần đây",
      tasks
        .filter((task) => task.status !== "waiting" && task.status !== "running")
        .toSorted(
          (a, b) =>
            Date.parse(b.completedAt ?? b.createdAt) - Date.parse(a.completedAt ?? a.createdAt),
        ),
    ],
  ];
  return (
    <section className="sheet" aria-label="Phiên">
      <div className="grab" />
      <header className="sheet-head">
        <button type="button" className="icon-btn" aria-label="Đóng" onClick={props.onClose}>
          <Icon name="close" />
        </button>
        <b>Phiên</b>
        <button
          type="button"
          className="icon-btn add-btn"
          aria-label="Phiên mới"
          onClick={props.onNew}
        >
          <Icon name="plus" />
        </button>
      </header>
      {isMain ? null : (
        <div className="segmented" role="radiogroup" aria-label="Lọc phiên">
          <button
            type="button"
            role="radio"
            aria-checked={!all}
            className={all ? "" : "on"}
            onClick={() => setAll(false)}
          >
            <ChannelIcon channel={props.channel} />
            <span className="ellipsis">{props.channel.title}</span>
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={all}
            className={all ? "on" : ""}
            onClick={() => setAll(true)}
          >
            Tất cả kênh
          </button>
        </div>
      )}
      {tasks.length === 0 ? (
        <p className="empty">
          {all
            ? "Chưa có phiên phụ nào. Nhắn thư ký để giao việc."
            : `Kênh ${props.channel.title} chưa có phiên phụ nào.`}
        </p>
      ) : null}
      {groups.map(([label, list]) =>
        list.length === 0 ? null : (
          <div key={label}>
            <h2>{label}</h2>
            <div className="list">
              {list.map((task) => (
                <button
                  key={task.threadId}
                  type="button"
                  className="row"
                  onClick={() => props.onOpen(task.threadId)}
                >
                  <span className="tile tone-sky">
                    {task.status === "running" ? <Spark /> : <Icon name="code" size={18} />}
                    <ProviderMark provider={task.provider} variant="badge" />
                  </span>
                  <span className="grow">
                    <b className="ellipsis">{task.title}</b>
                    <small className="ellipsis">
                      {task.projectTitle} ·{" "}
                      {task.approval !== null
                        ? `xin ${approvalLabel(task.approval.kind)}`
                        : task.status === "running"
                          ? [
                              (task.background ?? 0) > 0
                                ? taskLabel(task).toLowerCase()
                                : "đang làm",
                              runningFor(task.startedAt),
                            ]
                              .filter(Boolean)
                              .join(", ")
                          : `${taskLabel(task).toLowerCase()} ${ago(task.completedAt ?? task.startedAt)}`}
                    </small>
                  </span>
                  {isUnread(task, props.seen) ? <span className="unread" /> : null}
                  <Icon name="chevron" size={18} />
                </button>
              ))}
            </div>
          </div>
        ),
      )}
      {props.elsewhere !== null && props.elsewhere.length > 0 ? (
        <div>
          <h2>Ở agent khác</h2>
          <div className="list">
            {props.elsewhere.slice(0, ELSEWHERE_LISTED).map((session) => (
              <button
                key={session.id}
                type="button"
                className="row"
                onClick={() => props.onOpenElsewhere(session)}
              >
                <span className="tile tone-sage">
                  <Icon name="code" size={18} />
                </span>
                <span className="grow">
                  <b className="ellipsis">{session.title}</b>
                  <small className="ellipsis">
                    {folderName(session.root)} · {AGENT_LABEL[session.agent]} ·{" "}
                    {agoAt(session.lastAt)}
                  </small>
                </span>
                <Icon name="chevron" size={18} />
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </section>
  );
}

const ELSEWHERE_LISTED = 20;

const folderName = (folder: string) => folder.split("/").findLast((part) => part !== "") ?? folder;

// oxlint-disable-next-line effecttsgo/global-date -- a display label computed in render, outside an Effect runtime
const agoAt = (ms: number) => ago(new Date(ms).toISOString());

/** A session the user ran in another agent: its last turns, read-only, and a way to go on. */
function AgentSessionSheet(props: {
  readonly session: AgentSession;
  /** Where "Làm tiếp" takes the user. */
  readonly channelTitle: string;
  readonly onBack: () => void;
  readonly onContinue: () => void;
}) {
  const { session } = props;
  const [turns, setTurns] = useState<ReadonlyArray<{
    readonly role: "user" | "assistant";
    readonly text: string;
  }> | null>(null);
  const [failed, setFailed] = useState(false);
  const sheetRef = useRef<HTMLElement>(null);
  const read = () =>
    fetchAgentSession(session.id).then(
      (found) => setTurns(found?.turns ?? []),
      () => setFailed(true),
    );
  // Reads the session once when the sheet opens; the sheet is keyed by it.
  useEffect(() => {
    let stopped = false;
    fetchAgentSession(session.id).then(
      (found) => {
        if (!stopped) setTurns(found?.turns ?? []);
      },
      () => {
        if (!stopped) setFailed(true);
      },
    );
    return () => void (stopped = true);
  }, [session.id]);
  useEffect(() => {
    if (turns !== null) toEnd(sheetRef.current);
  }, [turns]);
  return (
    <section ref={sheetRef} className="sheet session" aria-label={session.title}>
      <header className="top">
        <button type="button" className="fab" aria-label="Quay lại" onClick={props.onBack}>
          <Icon name="back" />
        </button>
        <div className="pill">
          <span className="tile tone-sky">
            <Icon name="code" size={18} />
          </span>
          <span className="grow">
            <b>{session.title}</b>
            <small>
              {AGENT_LABEL[session.agent]} · {folderName(session.root)} · {agoAt(session.lastAt)}
            </small>
          </span>
        </div>
      </header>
      {failed ? (
        <p className="empty">
          Không đọc được phiên.{" "}
          <button
            type="button"
            className="link"
            onClick={() => {
              setFailed(false);
              void read();
            }}
          >
            Thử lại
          </button>
        </p>
      ) : turns === null ? (
        <p className="empty">Đang tải…</p>
      ) : turns.length === 0 ? (
        <p className="empty">Phiên này không còn trên máy.</p>
      ) : (
        <p className="origin">
          <Icon name="code" size={15} />
          Những lượt cuối, chỉ để xem
        </p>
      )}
      {(turns ?? []).map((turn, index) =>
        turn.role === "assistant" ? (
          // oxlint-disable-next-line react/no-array-index-key -- turns have no id and never reorder
          <div key={index} className="ai">
            <div className="rt-body">
              <RichText text={turn.text} />
            </div>
          </div>
        ) : (
          // oxlint-disable-next-line react/no-array-index-key -- turns have no id and never reorder
          <div key={index} className="me">
            <RichText text={turn.text} />
          </div>
        ),
      )}
      <div className="sheet-foot">
        <button type="button" className="btn primary wide" onClick={props.onContinue}>
          Làm tiếp ở kênh {props.channelTitle}
        </button>
      </div>
    </section>
  );
}

const PAGE = 30;

/** The last few messages, for correcting dictated words against what the conversation is about. */
const speechContext = (
  title: string,
  messages: ReadonlyArray<{ readonly role: "user" | "assistant"; readonly text: string }>,
) =>
  [
    title,
    ...messages
      .slice(-4)
      .map(
        (message) =>
          `${message.role === "user" ? "Người dùng" : "Agent"}: ${message.text.slice(0, 700)}`,
      ),
  ].join("\n");
/** Where the reader left each conversation (how many items drawn, how far from the end), so
 * coming back to it lands there again. Kept for the page's life, not across reloads. */
const readPlaces = new Map<string, { readonly shown: number; readonly fromEnd: number }>();

const toPageEnd = () => window.scrollTo({ top: document.documentElement.scrollHeight });

// The footer grows with notes, the attach menu and long drafts; the feed keeps room for all of
// it, so nothing at the end of the chat sits under the footer, and a reader at the end stays there.
function trackFooter(footer: HTMLDivElement | null) {
  if (footer === null) return;
  const root = document.documentElement;
  const observer = new ResizeObserver(() => {
    const atEnd = root.scrollHeight - window.scrollY - window.innerHeight < 80;
    root.style.setProperty("--foot", `${Math.ceil(footer.getBoundingClientRect().height)}px`);
    if (atEnd) toPageEnd();
  });
  observer.observe(footer);
  return () => observer.disconnect();
}

/** Whether the page is scrolled well up from its end, where a button back down helps. */
function usePageFarFromEnd() {
  const [far, setFar] = useState(false);
  useEffect(() => {
    const onScroll = () =>
      setFar(document.documentElement.scrollHeight - window.innerHeight - window.scrollY > 400);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  return far;
}

const toEnd = (element: HTMLElement | null) => element?.scrollTo({ top: element.scrollHeight });

/** The last conversation read for each sub-session, shown at once when it is opened again. */
const seenMessages = new Map<string, ReadonlyArray<DuetTaskMessage>>();

// The latest messages of each secretary session, so opening the app shows the chat at once.
const KEPT_CHAT_PREFIX = "openduet:chat:";
const KEPT_CHAT_LENGTH = 80;
const keptChats = new Map<string, ReadonlyArray<MainMessage>>();
function keptChat(threadId: string): ReadonlyArray<MainMessage> {
  const known = keptChats.get(threadId);
  if (known !== undefined) return known;
  let kept: ReadonlyArray<MainMessage> = [];
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEPT_CHAT_PREFIX + threadId) ?? "[]");
    if (Array.isArray(parsed)) kept = parsed as ReadonlyArray<MainMessage>;
  } catch {
    kept = [];
  }
  keptChats.set(threadId, kept);
  return kept;
}
function keepChat(threadId: string, messages: ReadonlyArray<MainMessage>) {
  const latest = messages.slice(-KEPT_CHAT_LENGTH);
  keptChats.set(threadId, latest);
  try {
    localStorage.setItem(KEPT_CHAT_PREFIX + threadId, JSON.stringify(latest));
  } catch {
    // A full storage only costs the instant start.
  }
}

function SessionSheet(props: {
  readonly task: DuetTask;
  readonly connection: DuetConnection | null;
  readonly onBack: () => void;
  readonly onDecide: (task: DuetTask, approve: boolean) => Promise<void>;
  /** A message went to the session: its status changes, so the list is read again. */
  readonly onSent: () => void;
}) {
  const hints = useSyncExternalStore(watchHints, readHints);
  const { task } = props;
  const [messages, setMessages] = useState(() => seenMessages.get(task.threadId) ?? null);
  // Sent here but not read back yet: shown at once, so a send never looks lost.
  const [pending, setPending] = useState<
    ReadonlyArray<{
      readonly id: string;
      readonly text: string;
      readonly attachments: ReadonlyArray<ChatAttachment>;
      readonly queued: boolean;
    }>
  >([]);
  const [cancelling, setCancelling] = useState<ReadonlySet<string>>(new Set());
  const reloadRef = useRef<() => void>(() => undefined);
  const [failed, setFailed] = useState(false);
  const [draft, setDraft] = useState(() => takeDraft(`task:${task.threadId}`));
  const live = task.status === "running" || task.status === "waiting";
  // The new name shows at once; the list catches up when it is read again.
  const [renamed, setRenamed] = useState<string | null>(null);
  const [naming, setNaming] = useState<string | null>(null);
  const [aside, setAside] = useState(false);
  const [resendStep, setResendStep] = useState<"idle" | "confirm" | "sending" | "failed">("idle");
  const title = renamed ?? task.title;
  const saveName = () => {
    const next = naming?.trim() ?? "";
    setNaming(null);
    if (next === "" || next === title || props.connection === null) return;
    setRenamed(next);
    props.connection.rename(task.threadId, next).then(props.onSent, () => setRenamed(null));
  };

  // Reads the sub-session's conversation, again every few seconds while it is working.
  useEffect(() => {
    let stopped = false;
    const load = () =>
      void fetchTaskMessages(task.threadId).then(
        (next) => {
          if (stopped) return;
          seenMessages.set(task.threadId, next ?? []);
          setMessages(next ?? []);
          setFailed(false);
          const sent = new Set((next ?? []).map((message) => message.text));
          setPending((current) => current.filter((item) => !sent.has(item.text)));
        },
        () => {
          if (!stopped) setFailed(true);
        },
      );
    reloadRef.current = load;
    load();
    if (!live) return () => void (stopped = true);
    // oxlint-disable-next-line effecttsgo/global-timers -- a React polling loop, outside an Effect runtime
    const timer = setInterval(() => document.visibilityState === "visible" && load(), 4_000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [task.threadId, live]);
  const retry = () => {
    setFailed(false);
    fetchTaskMessages(task.threadId).then(
      (next) => {
        seenMessages.set(task.threadId, next ?? []);
        setMessages(next ?? []);
      },
      () => setFailed(true),
    );
  };

  const [brief, ...all] = messages ?? [];
  // A turn cut off (by a server restart, mostly) is resumed by the system, not the secretary:
  // a run of those shows as one line saying how often.
  const rest: Array<DuetTaskMessage & { readonly resumes?: number }> = [];
  // Waiting messages sit together at the end, each with a way to take it back.
  const queued = all.filter((message) => message.queuedRunId !== undefined);
  // A message sent again after its turn failed shows once: the earlier copy goes once the new one
  // is in, as long as no reply came between them.
  const resent = new Set<string>();
  const later = new Set<string>();
  for (const message of all.toReversed()) {
    if (message.role === "assistant") later.clear();
    else if (!message.fromAgent) {
      const key = `${message.text}\u0000${message.attachments?.length ?? 0}`;
      if (later.has(key)) resent.add(message.id);
      later.add(key);
    }
  }
  for (const message of all) {
    if (message.queuedRunId !== undefined || resent.has(message.id)) continue;
    if (message.role === "user" && isResume(message)) {
      const last = rest.at(-1);
      if (last?.resumes !== undefined)
        rest[rest.length - 1] = { ...last, resumes: last.resumes + 1 };
      else rest.push({ ...message, resumes: 1 });
      continue;
    }
    rest.push(message);
  }
  const sheetRef = useRef<HTMLElement>(null);
  const placeKey = `task:${task.threadId}`;
  const stickRef = useRef((readPlaces.get(placeKey)?.fromEnd ?? 0) < 160);
  const [farFromEnd, setFarFromEnd] = useState(false);
  // Only the latest messages are drawn; scrolling near the top draws older ones.
  const [shown, setShown] = useState(() => readPlaces.get(placeKey)?.shown ?? PAGE);
  // Opened again, the sheet lands where the reader left it, once its messages are drawn.
  const restoredRef = useRef(false);
  const hasMessages = messages !== null;
  useLayoutEffect(() => {
    const sheet = sheetRef.current;
    const place = readPlaces.get(placeKey);
    if (!hasMessages || restoredRef.current || sheet === null) return;
    restoredRef.current = true;
    if (place !== undefined && place.fromEnd >= 160)
      sheet.scrollTop = sheet.scrollHeight - sheet.clientHeight - place.fromEnd;
  }, [hasMessages, placeKey]);
  const visible = rest.slice(-shown);
  // What a failed turn was asked: the button under the error sends it again.
  const lastAsk = rest.findLast(
    (message) => message.role === "user" && !message.fromAgent && message.resumes === undefined,
  );
  // Only a message the failed turn never answered: one with a reply after it was not lost.
  const canResend =
    task.status === "failed" &&
    lastAsk !== undefined &&
    props.connection !== null &&
    !rest.slice(rest.indexOf(lastAsk) + 1).some((message) => message.role === "assistant");
  const resend = () => {
    const { connection } = props;
    if (connection === null || lastAsk === undefined) return;
    setResendStep("sending");
    stickRef.current = true;
    // No pending copy: the message is already on screen and the new one takes its place.
    connection.send(lastAsk.text, "now", task.threadId, lastAsk.attachments ?? []).then(
      () => {
        setResendStep("idle");
        reloadRef.current();
        props.onSent();
      },
      () => setResendStep("failed"),
    );
  };
  // The run's end sits where it happened: messages sent after it come below the bar.
  const doneAt = task.status === "done" && task.completedAt !== null ? task.completedAt : null;
  const doneIndex =
    messages === null || doneAt === null
      ? -1
      : visible.findLastIndex((message) => message.createdAt <= doneAt) + 1;
  const doneBar = (
    <p className="donebar">
      <Icon name="check" size={18} />
      Xong {ago(task.completedAt)} · thư ký đã đọc và báo bạn
    </p>
  );
  const hidden = rest.length - visible.length;
  // How far the reader was from the bottom before older messages were drawn above them.
  const keepRef = useRef<number | null>(null);
  useLayoutEffect(() => {
    const sheet = sheetRef.current;
    if (shown > PAGE && sheet !== null && keepRef.current !== null) {
      sheet.scrollTop = sheet.scrollHeight - keepRef.current;
      keepRef.current = null;
    }
  }, [shown]);
  const contentKey = `${messages?.length}:${messages?.at(-1)?.id}:${task.status}:${pending.length}:${queued.length}`;
  // Follows new content to the end, so the running line is not left under the composer,
  // unless the user scrolled up to read.
  useEffect(() => {
    if (contentKey !== "" && stickRef.current) toEnd(sheetRef.current);
  }, [contentKey]);
  if (aside)
    return (
      <SideChat
        task={task}
        title={title}
        connection={props.connection}
        onBack={() => setAside(false)}
        onSent={props.onSent}
      />
    );
  return (
    <section
      ref={sheetRef}
      className="sheet session"
      aria-label={task.title}
      // Pictures and videos grow the page as they load, after the scroll above.
      onLoadCapture={() => stickRef.current && toEnd(sheetRef.current)}
      onLoadedMetadataCapture={() => stickRef.current && toEnd(sheetRef.current)}
      onScroll={(event) => {
        const sheet = event.currentTarget;
        const distance = sheet.scrollHeight - sheet.clientHeight - sheet.scrollTop;
        stickRef.current = distance < 160;
        if (restoredRef.current) readPlaces.set(placeKey, { shown, fromEnd: distance });
        setFarFromEnd(distance > 400);
        if (sheet.scrollTop < 400 && hidden > 0 && keepRef.current === null) {
          keepRef.current = sheet.scrollHeight - sheet.scrollTop;
          setShown((count) => count + PAGE);
        }
      }}
    >
      <header className="top">
        <button type="button" className="fab" aria-label="Quay lại" onClick={props.onBack}>
          <Icon name="back" />
        </button>
        <div className="pill">
          <span className="tile tone-sky">
            {task.status === "running" ? <Spark /> : <Icon name="code" size={18} />}
            <ProviderMark provider={task.provider} variant="badge" />
          </span>
          <span className="grow">
            {naming === null ? (
              <button
                type="button"
                className="title-edit"
                aria-label={`Đổi tên phiên ${title}`}
                onClick={() => setNaming(title)}
              >
                <b>{title}</b>
                <Icon name="pencil" size={14} />
              </button>
            ) : (
              <input
                className="title-input"
                value={naming}
                aria-label="Tên phiên"
                autoFocus
                enterKeyHint="done"
                onChange={(event) => setNaming(event.target.value)}
                onBlur={saveName}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.nativeEvent.isComposing) saveName();
                  if (event.key === "Escape") setNaming(null);
                }}
              />
            )}
            <small>
              <span className={`tone-text-${taskTone(task)}`}>{taskLabel(task)}</span> ·{" "}
              {task.projectTitle}
            </small>
          </span>
        </div>
        <button
          type="button"
          className="fab"
          aria-label="Hỏi riêng về phiên này"
          onClick={() => setAside(true)}
        >
          <Icon name="chat" />
        </button>
      </header>
      {failed ? (
        <p className="empty">
          Mạng chập chờn, chưa tải được.{" "}
          <button type="button" className="link" onClick={retry}>
            Thử lại
          </button>
        </p>
      ) : messages === null ? (
        <p className="empty">Đang tải…</p>
      ) : null}
      {brief !== undefined && hidden === 0 ? (
        <>
          <p className="origin">
            <Icon name="reply" size={15} />
            Thư ký giao lúc {clock.format(Date.parse(brief.createdAt))}
          </p>
          <div className="me brief">
            <RichText text={brief.text} />
          </div>
        </>
      ) : null}
      {hidden > 0 ? <p className="origin">Cuộn lên để xem tin cũ hơn</p> : null}
      {visible.map((message, index) => (
        <Fragment key={message.id}>
          {index === doneIndex ? doneBar : null}
          {message.resumes !== undefined ? (
            <p key={message.id} className="origin">
              <Icon name="refresh" size={15} />
              {message.resumes === 1
                ? "Lượt chạy bị ngắt, hệ thống tự chạy tiếp"
                : `Lượt chạy bị ngắt ${message.resumes} lần, hệ thống tự chạy tiếp`}
            </p>
          ) : message.role === "assistant" ? (
            <Fragment key={message.id}>
              <div className="ai">
                <div className="rt-body">
                  <RichText text={message.text} />
                </div>
              </div>
              <MessageTime at={Date.parse(message.createdAt)} copy={message.text} />
            </Fragment>
          ) : message.fromAgent ? (
            <p key={message.id} className="origin">
              <Icon name="reply" size={15} />
              Thư ký nhắn thêm: {message.text.slice(0, 140)}
            </p>
          ) : (
            <Fragment key={message.id}>
              <UserBubble
                text={message.text}
                attachments={message.attachments}
                connection={props.connection}
              />
              <MessageTime
                at={Date.parse(message.createdAt)}
                mine
                copy={message.text}
                onRetry={
                  message.id === lastAsk?.id && canResend && resendStep === "idle"
                    ? () => setResendStep("confirm")
                    : undefined
                }
              />
              {message.id === lastAsk?.id && canResend && resendStep !== "idle" ? (
                <div className="retry-ask" role="status">
                  <span className="grow">
                    {resendStep === "confirm"
                      ? `Gửi lại tin này cho ${providerName(task.provider)}?`
                      : resendStep === "sending"
                        ? "Đang gửi lại…"
                        : "Chưa gửi được. Kiểm tra mạng rồi thử lại."}
                  </span>
                  {resendStep === "sending" ? null : (
                    <>
                      <button
                        type="button"
                        className="retry-no"
                        onClick={() => setResendStep("idle")}
                      >
                        Thôi
                      </button>
                      <button type="button" className="retry-yes" onClick={() => resend()}>
                        {resendStep === "failed" ? "Thử lại" : "Gửi lại"}
                      </button>
                    </>
                  )}
                </div>
              ) : null}
            </Fragment>
          )}
        </Fragment>
      ))}
      {doneIndex === visible.length ? doneBar : null}
      {pending
        .filter((item) => !item.queued)
        .map((item) => (
          <UserBubble
            key={item.id}
            text={item.text}
            attachments={item.attachments}
            connection={props.connection}
          />
        ))}
      {/* Ends the conversation: alone under "Đang tải…" it reads like the chat's pill left behind. */}
      {messages !== null && task.status === "running" ? (
        <div className="running static">
          <Spark />
          <span className="grow">{`${providerName(task.provider)} đang làm`}</span>
          <span className="muted">{runningFor(task.startedAt)}</span>
        </div>
      ) : null}
      {queued.length > 0 || pending.some((item) => item.queued) ? (
        <div className="queue">
          <p className="queue-head">Chờ lượt này xong mới gửi</p>
          {queued.map((message) => (
            <div key={message.id} className="queued">
              <span className="grow queued-text">
                {message.fromAgent ? <b className="queued-from">Thư ký gửi: </b> : null}
                {message.fromAgent ? message.text.replace(/^Thư ký báo:\s*/, "") : message.text}
              </span>
              <button
                type="button"
                className="queued-cancel"
                disabled={cancelling.has(message.id)}
                onClick={() => {
                  const runId = message.queuedRunId;
                  if (runId === undefined || props.connection === null) return;
                  setCancelling((current) => new Set(current).add(message.id));
                  props.connection.cancelQueued(task.threadId, runId).then(
                    () => reloadRef.current(),
                    () =>
                      setCancelling((current) => {
                        const next = new Set(current);
                        next.delete(message.id);
                        return next;
                      }),
                  );
                }}
              >
                {cancelling.has(message.id) ? "Đang hủy…" : "Hủy"}
              </button>
            </div>
          ))}
          {pending
            .filter((item) => item.queued)
            .map((item) => (
              <div key={item.id} className="queued">
                <span className="grow queued-text">{item.text}</span>
                <span className="muted">Đang xếp…</span>
              </div>
            ))}
        </div>
      ) : null}
      {messages !== null && task.status === "waiting" && task.approval === null ? (
        <p className="donebar">
          <Icon name="reply" size={18} />
          {`${providerName(task.provider)} đang chờ bạn trả lời`}
        </p>
      ) : null}
      {messages !== null && task.status === "failed" ? (
        <p className="donebar failbar">
          <Icon name="alert" size={18} />
          {task.failure ?? "Lượt chạy gặp lỗi. Nhắn một tin để thử lại."}
        </p>
      ) : null}
      <ApprovalCard task={task} onDecide={props.onDecide} />
      <div className="sheet-foot">
        <Composer
          note={
            task.status === "running"
              ? hints
                ? `${providerName(task.provider)} đang làm: bấm gửi để chen vào lượt này, giữ 2 giây để xếp hàng chờ lượt xong.`
                : undefined
              : `Tin nhắn ở đây đi thẳng tới ${providerName(task.provider)}, không qua thư ký.`
          }
          draftKey={`task:${task.threadId}`}
          context={speechContext(`Phiên: ${title}`, messages ?? [])}
          draft={draft}
          setDraft={setDraft}
          placeholder={`Nhắn ${providerName(task.provider)}`}
          onDown={
            farFromEnd
              ? () => {
                  // A jump, not a smooth scroll: pictures loading on the way would stop it short.
                  stickRef.current = true;
                  toEnd(sheetRef.current);
                }
              : undefined
          }
          disabled={props.connection === null}
          holdToQueue={task.status === "running"}
          onStop={
            props.connection === null || task.runId == null || task.status !== "running"
              ? undefined
              : (() => {
                  const { connection } = props;
                  const runId = task.runId;
                  return () => connection.stop(task.threadId, runId).then(() => props.onSent());
                })()
          }
          onSend={(text, attachments, held) => {
            if (props.connection === null) return Promise.reject(new Error("Chưa kết nối"));
            stickRef.current = true;
            const sentText = text === "" ? ATTACHMENTS_ONLY : text;
            // oxlint-disable-next-line effecttsgo/crypto-random-uuid -- a local React key, outside an Effect runtime
            const id = crypto.randomUUID();
            setPending((current) => [
              ...current,
              { id, text: sentText, attachments, queued: live && held },
            ]);
            return props.connection
              .send(sentText, live ? (held ? "queue" : "steer") : "now", task.threadId, attachments)
              .then(
                () => {
                  reloadRef.current();
                  props.onSent();
                },
                (cause: unknown) => {
                  setPending((current) => current.filter((item) => item.id !== id));
                  throw cause;
                },
              );
          }}
          onUpload={props.connection?.upload}
        />
      </div>
    </section>
  );
}

/**
 * A side chat: a hidden fork of the session that answers questions about it without steering
 * it. The fork sees the whole session up to when it opened; the session never sees the aside.
 */
function SideChat(props: {
  readonly task: DuetTask;
  readonly title: string;
  readonly connection: DuetConnection | null;
  readonly onBack: () => void;
  readonly onSent: () => void;
}) {
  const { task } = props;
  const [threadId, setThreadId] = useState<string | null>(() => task.sideChats?.at(-1) ?? null);
  const [messages, setMessages] = useState<ReadonlyArray<DuetTaskMessage> | null>(() =>
    threadId === null ? [] : (seenMessages.get(threadId) ?? null),
  );
  const [pending, setPending] = useState<
    ReadonlyArray<{
      readonly id: string;
      readonly text: string;
      readonly attachments: ReadonlyArray<ChatAttachment>;
    }>
  >([]);
  const [runId, setRunId] = useState<string | null>(null);
  const [draft, setDraft] = useState(() => takeDraft(`aside:${task.threadId}`));
  const sheetRef = useRef<HTMLElement>(null);
  const last = messages?.at(-1);
  // The run is the truth once the aside is read; a question just sent waits as pending.
  const busy = runId !== null || pending.length > 0 || last?.streaming === true;
  // Reads the aside again every few seconds while an answer is on its way.
  useEffect(() => {
    if (threadId === null) return;
    let stopped = false;
    const load = () =>
      void fetchTaskThread(threadId).then(
        (thread) => {
          if (stopped || thread === null) return;
          const next = thread.messages;
          seenMessages.set(threadId, next);
          setMessages(next);
          setRunId(thread.runId);
          const sent = new Set(next.map((message) => message.text));
          setPending((current) => current.filter((item) => !sent.has(item.text)));
        },
        () => undefined,
      );
    load();
    if (!busy) return () => void (stopped = true);
    // oxlint-disable-next-line effecttsgo/global-timers -- a React polling loop, outside an Effect runtime
    const timer = setInterval(() => document.visibilityState === "visible" && load(), 3_000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [threadId, busy]);
  const contentKey = `${messages?.length}:${last?.id}:${last?.text.length}:${pending.length}`;
  useEffect(() => {
    if (contentKey !== "") toEnd(sheetRef.current);
  }, [contentKey]);
  const shown = (messages ?? []).filter(
    (message) => message.role === "assistant" || !message.fromAgent,
  );
  return (
    <section ref={sheetRef} className="sheet session" aria-label={`Hỏi riêng: ${props.title}`}>
      <header className="top">
        <button type="button" className="fab" aria-label="Về phiên" onClick={props.onBack}>
          <Icon name="back" />
        </button>
        <div className="pill">
          <span className="tile tone-sky">
            <Icon name="chat" size={18} />
            <ProviderMark provider={task.provider} variant="badge" />
          </span>
          <span className="grow">
            <b>Hỏi riêng</b>
            <small>về {props.title}</small>
          </span>
        </div>
        {threadId !== null ? (
          <button
            type="button"
            className="fab"
            aria-label="Mở lượt hỏi riêng mới"
            disabled={busy}
            onClick={() => {
              setThreadId(null);
              setMessages([]);
              setRunId(null);
            }}
          >
            <Icon name="plus" />
          </button>
        ) : null}
        <button
          type="button"
          className="fab wide-only"
          aria-label="Đóng hỏi riêng"
          onClick={props.onBack}
        >
          <Icon name="close" />
        </button>
      </header>
      {messages === null ? <p className="empty">Đang tải…</p> : null}
      {messages !== null && shown.length === 0 && pending.length === 0 ? (
        <p className="aside-empty">
          {`Hỏi ${providerName(task.provider)} về phiên này mà không làm gián đoạn nó. ${providerName(task.provider)} thấy cả phiên đến lúc bạn hỏi; phiên chính không thấy gì ở đây.`}
        </p>
      ) : null}
      {shown.map((message) =>
        message.role === "assistant" ? (
          <Fragment key={message.id}>
            <div className="ai">
              <div className="rt-body">
                <RichText text={message.text} />
              </div>
            </div>
            <MessageTime at={Date.parse(message.createdAt)} copy={message.text} />
          </Fragment>
        ) : (
          <Fragment key={message.id}>
            <UserBubble
              text={message.text}
              attachments={message.attachments}
              connection={props.connection}
            />
            <MessageTime at={Date.parse(message.createdAt)} mine copy={message.text} />
          </Fragment>
        ),
      )}
      {pending.map((item) => (
        <UserBubble
          key={item.id}
          text={item.text}
          attachments={item.attachments}
          connection={props.connection}
        />
      ))}
      {busy && last?.streaming !== true ? (
        <div className="running static">
          <Spark />
          <span className="grow">{`${providerName(task.provider)} đang trả lời`}</span>
        </div>
      ) : null}
      <div className="sheet-foot">
        <Composer
          note="Hỏi riêng: không gửi vào phiên chính, không qua thư ký."
          draftKey={`aside:${task.threadId}`}
          context={speechContext(`Hỏi riêng về phiên: ${props.title}`, messages ?? [])}
          draft={draft}
          setDraft={setDraft}
          placeholder={`Hỏi ${providerName(task.provider)} về phiên này`}
          disabled={props.connection === null}
          onStop={
            props.connection === null || threadId === null || runId === null
              ? undefined
              : (() => {
                  const { connection } = props;
                  const target = threadId;
                  const running = runId;
                  return () => connection.stop(target, running).then(() => setRunId(null));
                })()
          }
          onUpload={props.connection?.upload}
          onSend={async (typed, attachments) => {
            const { connection } = props;
            if (connection === null) throw new Error("Chưa kết nối");
            const text = typed === "" ? ATTACHMENTS_ONLY : typed;
            // oxlint-disable-next-line effecttsgo/crypto-random-uuid -- a local React key, outside an Effect runtime
            const id = crypto.randomUUID();
            setPending((current) => [...current, { id, text, attachments }]);
            try {
              let target = threadId;
              if (target === null) {
                target = await connection.forkSideChat(task.threadId);
                seenMessages.set(target, []);
                setThreadId(target);
                props.onSent();
              }
              // Asked again before the answer is done, it joins that answer.
              await connection.send(text, busy ? "steer" : "now", target, attachments);
            } catch (cause) {
              setPending((current) => current.filter((item) => item.id !== id));
              throw cause;
            }
          }}
        />
      </div>
    </section>
  );
}

function ChannelDialog(props: {
  /** `null` creates a channel. */
  readonly channel: Channel | null;
  readonly projects: ReadonlyArray<{
    readonly id: string;
    readonly title: string;
    readonly workspaceRoot: string;
  }>;
  /** Folders the user works in with other agents that no channel covers yet. */
  readonly suggested: ReadonlyArray<AgentProject>;
  readonly onClose: () => void;
  readonly onSave: (input: ChannelInput) => Promise<void>;
  readonly onRemove: () => Promise<void>;
}) {
  const { channel } = props;
  const [title, setTitle] = useState(channel?.title ?? "");
  const [tone, setTone] = useState(channelTone(channel ?? { id: "", icon: "hash:amber" }));
  const icon = `hash:${tone}`;
  const [purpose, setPurpose] = useState(channel?.purpose ?? "");
  const [projectId, setProjectId] = useState(channel?.projectId ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    action().catch((cause: unknown) => {
      setBusy(false);
      setError(cause instanceof Error ? cause.message : "Không lưu được kênh");
    });
  };
  // A folder that is not a project yet is picked as `root:<folder>` and made one on save.
  const known = (root: string) =>
    props.projects.find((project) => project.workspaceRoot === root)?.id ?? `root:${root}`;
  const fresh = props.suggested.filter(
    (project) => !props.projects.some((known) => known.workspaceRoot === project.root),
  );
  const pick = (project: AgentProject) => {
    setProjectId(known(project.root));
    if (title.trim() === "" || props.suggested.some((other) => other.name === title)) {
      setTitle(project.name);
    }
  };
  const save = () =>
    run(async () => {
      const chosen = projectId.startsWith("root:")
        ? await makeAgentProject(projectId.slice(5))
        : projectId;
      await props.onSave({
        ...(channel === null ? {} : { id: channel.id }),
        title,
        icon,
        purpose,
        projectId: chosen === "" ? null : chosen,
      });
    });
  return (
    <div className="dialog-scrim" onClick={props.onClose}>
      <form
        className="dialog"
        role="dialog"
        aria-label={channel === null ? "Kênh mới" : "Sửa kênh"}
        onClick={(event) => event.stopPropagation()}
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy && title.trim() !== "") save();
        }}
      >
        <h2>{channel === null ? "Kênh mới" : "Sửa kênh"}</h2>
        {channel === null && props.suggested.length > 0 ? (
          <div className="agent-suggest">
            <small>Dự án bạn đang làm ở agent khác</small>
            <div className="agent-suggest-row">
              {props.suggested.slice(0, 6).map((project) => (
                <button
                  key={project.root}
                  type="button"
                  className={`chip${projectId === known(project.root) ? " on" : ""}`}
                  onClick={() => pick(project)}
                >
                  {project.name}
                </button>
              ))}
            </div>
          </div>
        ) : null}
        <div className="icon-pick">
          <span className="tile huge bare">
            <HashMark tone={tone} size={64} />
          </span>
          <div className="tone-grid" role="radiogroup" aria-label="Màu">
            {MARK_TONES.map(([choice, fill, name]) => (
              <button
                key={choice}
                type="button"
                role="radio"
                aria-checked={choice === tone}
                aria-label={name}
                className="swatch"
                style={{ background: fill }}
                onClick={() => setTone(choice)}
              />
            ))}
            {/* Any colour at all, through the system's own picker. */}
            <label
              className={`swatch custom${tone.startsWith("#") ? " on" : ""}`}
              aria-label="Màu tự chọn"
              style={tone.startsWith("#") ? { background: tone } : undefined}
            >
              <input
                type="color"
                value={tone.startsWith("#") ? tone : markFill(tone)}
                onChange={(event) => setTone(event.target.value.toLowerCase())}
              />
              {tone.startsWith("#") ? null : <Icon name="plus" size={16} />}
            </label>
          </div>
        </div>
        <label>
          Tên
          <input
            value={title}
            placeholder="Kế hoạch quý 4"
            maxLength={60}
            autoFocus={channel === null}
            onChange={(event) => setTitle(event.target.value)}
          />
        </label>
        <label>
          Mục đích
          <textarea
            value={purpose}
            rows={3}
            maxLength={400}
            placeholder="Thư ký nên biết gì về kênh này?"
            onChange={(event) => setPurpose(event.target.value)}
          />
        </label>
        <label>
          Dự án
          <select value={projectId} onChange={(event) => setProjectId(event.target.value)}>
            <option value="">Không gắn dự án</option>
            {props.projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.title}
              </option>
            ))}
            {fresh.map((project) => (
              <option key={project.root} value={`root:${project.root}`}>
                {project.name} (thư mục ở agent khác)
              </option>
            ))}
          </select>
        </label>
        {error ? <p className="note error">{error}</p> : null}
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={props.onClose}>
            Hủy
          </button>
          <button type="submit" className="btn primary" disabled={busy || title.trim() === ""}>
            {channel === null ? "Tạo" : "Lưu"}
          </button>
        </div>
        {channel !== null ? (
          <button
            type="button"
            className="dialog-remove"
            disabled={busy}
            onClick={() => run(props.onRemove)}
          >
            Bỏ kênh này
          </button>
        ) : null}
      </form>
    </div>
  );
}
