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
        <div key={`${messages.length}:${pending.length}`} ref={scrollIntoView} />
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
