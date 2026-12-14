import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts";
import {
  derivePendingThreadRequests,
  type ThreadPendingUserInput,
} from "@t3tools/client-runtime/state/thread-requests";
import * as DateTime from "effect/DateTime";
import { useEffect, useMemo, useState } from "react";

import {
  type ConnectionStatus,
  connect,
  type DuetConnection,
  isSignedIn,
  redeemPairingToken,
} from "./connection.ts";
import { currentPushState, type DuetTask, enablePush, fetchTasks, type PushState } from "./api.ts";

const ACTIVE_RUN = new Set(["preparing", "queued", "starting", "running", "waiting"]);

const STATUS_LABEL: Record<ConnectionStatus, string> = {
  connecting: "Đang kết nối…",
  online: "Đã kết nối",
  offline: "Mất kết nối, đang thử lại…",
  "signed-out": "Chưa đăng nhập",
};

// Links point at T3 threads the phone cannot open; show their label only.
const readable = (text: string) => text.replace(/\[([^\]]+)\]\([^)\s]+\)/g, "$1");

// The server's wake-up note is written for the agent; the user only needs the outcome.
const subSessionNote = (text: string) => {
  const status = /ended: (\w+)/.exec(text)?.[1];
  if (status === "completed") return "Phiên phụ đã xong, thư ký đang kiểm tra";
  if (text.startsWith("Phiên phụ")) return "Phiên phụ đang hỏi, thư ký đang xem";
  if (status === undefined) return "Cập nhật từ phiên phụ";
  return `Phiên phụ dừng (${status}), thư ký đang xem`;
};

const scrollIntoView = (node: HTMLDivElement | null) => node?.scrollIntoView({ block: "end" });

export function App() {
  const [auth, setAuth] = useState<"checking" | "in" | "out">("checking");
  const [status, setStatus] = useState<ConnectionStatus>("connecting");
  const [projection, setProjection] = useState<OrchestrationV2ThreadProjection | null>(null);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [connection, setConnection] = useState<DuetConnection | null>(null);
  const [tasks, setTasks] = useState<ReadonlyArray<DuetTask>>([]);
  const [push, setPush] = useState<PushState>("unsupported");

  useEffect(() => {
    let cancelled = false;
    let opened: DuetConnection | null = null;
    void redeemPairingToken()
      .then(isSignedIn)
      .then((signedIn) => {
        if (cancelled) return;
        setAuth(signedIn ? "in" : "out");
        if (!signedIn) return;
        opened = connect({ onState: setProjection, onStatus: setStatus });
        setConnection(opened);
        void currentPushState().then(setPush);
      });
    return () => {
      cancelled = true;
      opened?.close();
    };
  }, []);

  const messages = useMemo(
    () =>
      (projection?.messages ?? [])
        .filter((message) => message.role !== "system")
        .toSorted(
          (a, b) => DateTime.toEpochMillis(a.createdAt) - DateTime.toEpochMillis(b.createdAt),
        ),
    [projection],
  );
  const busy = projection?.runs.some((run) => ACTIVE_RUN.has(run.status)) ?? false;
  const pending = projection === null ? [] : derivePendingThreadRequests(projection).userInputs;
  const signedIn = auth === "in";

  // Polls the sub-session list while the app is on screen, and at once when it comes back.
  useEffect(() => {
    if (!signedIn) return;
    let stopped = false;
    const load = () => {
      if (document.visibilityState !== "visible") return;
      void fetchTasks().then((next) => {
        if (!stopped) setTasks(next);
      });
    };
    load();
    // oxlint-disable-next-line effecttsgo/global-timers -- a React polling loop, outside an Effect runtime
    const timer = setInterval(load, 15_000);
    document.addEventListener("visibilitychange", load);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", load);
    };
  }, [signedIn]);

  const send = () => {
    const text = draft.trim();
    if (text === "" || connection === null) return;
    setDraft("");
    setError(null);
    connection.send(text, busy).catch((cause: unknown) => {
      setDraft(text);
      setError(cause instanceof Error ? cause.message : "Không gửi được tin");
    });
  };

  if (auth === "checking") return <main className="center">Đang mở…</main>;
  if (auth === "out") {
    return (
      <main className="center">
        <h1>openduet</h1>
        <p>
          Thiết bị này chưa được ghép. Mở link ghép cặp mà máy tính in ra (có dạng …/duet/#token=…).
        </p>
      </main>
    );
  }

  return (
    <main className="app">
      <header>
        <strong>openduet</strong>
        <span className={`status ${status}`}>{busy ? "Đang làm việc…" : STATUS_LABEL[status]}</span>
      </header>
      {push === "off" ? (
        <button type="button" className="banner" onClick={() => void enablePush().then(setPush)}>
          Bật thông báo để biết khi việc xong hoặc cần bạn duyệt
        </button>
      ) : null}
      {push === "denied" ? (
        <p className="banner muted">Thông báo đang bị chặn. Mở cài đặt trình duyệt để bật lại.</p>
      ) : null}
      {tasks.length > 0 ? (
        <section className="tasks">
          {tasks.map((task) => (
            <TaskCard
              key={task.threadId}
              task={task}
              onDecide={(approve) => {
                if (connection === null || task.approval === null) return;
                void connection
                  .decide(task.threadId, task.approval.requestId, approve)
                  .then(fetchTasks)
                  .then(setTasks);
              }}
            />
          ))}
        </section>
      ) : null}
      <section className="log">
        {messages.length === 0 && status === "online" ? (
          <p className="hint">Nhắn việc cần làm, ví dụ: "sửa lỗi đăng nhập trong repo shop-api".</p>
        ) : null}
        {messages.map((message) => {
          const fromSystem = message.role === "user" && message.createdBy !== "user";
          const kind = message.role === "assistant" ? "them" : fromSystem ? "note" : "me";
          return (
            <article key={message.id} className={`bubble ${kind}`}>
              {fromSystem ? (
                <small>{subSessionNote(message.text)}</small>
              ) : (
                <p>{readable(message.text)}</p>
              )}
            </article>
          );
        })}
        {pending.map((request) => (
          <Question key={request.requestId} request={request} connection={connection} />
        ))}
        {/* Remounts when something is added, which scrolls it into view. */}
        <div key={`${messages.length}:${pending.length}:${tasks.length}`} ref={scrollIntoView} />
      </section>
      {error ? <p className="error">{error}</p> : null}
      <form
        className="composer"
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
      >
        <textarea
          value={draft}
          rows={1}
          placeholder="Nhắn cho thư ký…"
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              send();
            }
          }}
        />
        <button type="submit" disabled={draft.trim() === "" || status !== "online"}>
          Gửi
        </button>
      </form>
    </main>
  );
}

function Question(props: {
  readonly request: ThreadPendingUserInput;
  readonly connection: DuetConnection | null;
}) {
  const [sending, setSending] = useState(false);
  // One tap answers a single-question prompt; longer prompts collect a choice per question first.
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const { questions } = props.request;
  const submit = (next: Record<string, string>) => {
    if (props.connection === null) return;
    if (questions.some((question) => next[question.id] === undefined)) return;
    setSending(true);
    props.connection.answer(props.request.requestId, next).catch(() => setSending(false));
  };
  return (
    <article className="bubble them question">
      {questions.map((question) => (
        <div key={question.id}>
          <p>{question.question}</p>
          <div className="choices">
            {question.options.map((option) => {
              const value = option.value ?? option.label;
              return (
                <button
                  key={value}
                  type="button"
                  disabled={sending}
                  className={answers[question.id] === value ? "chosen" : ""}
                  onClick={() => {
                    const next = { ...answers, [question.id]: value };
                    setAnswers(next);
                    submit(next);
                  }}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </article>
  );
}

const TASK_STATUS: Record<DuetTask["status"], string> = {
  running: "Đang làm",
  waiting: "Chờ bạn",
  done: "Xong",
  failed: "Lỗi",
  stopped: "Đã dừng",
  idle: "Chưa chạy",
};

const clock = new Intl.DateTimeFormat("vi-VN", { hour: "2-digit", minute: "2-digit" });

function TaskCard(props: {
  readonly task: DuetTask;
  readonly onDecide: (approve: boolean) => void;
}) {
  const { task } = props;
  const [sent, setSent] = useState(false);
  const since = task.completedAt ?? task.startedAt;
  return (
    <article className={`task ${task.status}${task.stuck ? " stuck" : ""}`}>
      <div className="task-head">
        <strong>{task.title}</strong>
        <span className="task-status">
          {task.stuck ? "Có vẻ kẹt" : TASK_STATUS[task.status]}
          {since === null
            ? null
            : ` · ${clock.format(DateTime.toEpochMillis(DateTime.makeUnsafe(since)))}`}
        </span>
      </div>
      {task.approval === null ? null : (
        <div className="approval">
          <p>Xin {task.approval.kind}</p>
          {task.approval.detail === null ? null : <code>{task.approval.detail}</code>}
          <div className="choices">
            <button
              type="button"
              disabled={sent}
              onClick={() => {
                setSent(true);
                props.onDecide(true);
              }}
            >
              Duyệt
            </button>
            <button
              type="button"
              disabled={sent}
              onClick={() => {
                setSent(true);
                props.onDecide(false);
              }}
            >
              Từ chối
            </button>
          </div>
        </div>
      )}
    </article>
  );
}
