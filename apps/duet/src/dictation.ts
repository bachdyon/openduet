// Speech to text in the browser (Chrome on Android, Safari): words land in the draft as they are
// heard, so they can be fixed before sending.
import { useEffect, useRef, useState } from "react";

interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult:
    | ((event: {
        readonly results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }>;
      }) => void)
    | null;
  onerror: ((event: { readonly error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type RecognitionClass = new () => Recognition;

const RecognitionImpl: RecognitionClass | undefined =
  typeof window === "undefined"
    ? undefined
    : ((window as unknown as { SpeechRecognition?: RecognitionClass }).SpeechRecognition ??
      (window as unknown as { webkitSpeechRecognition?: RecognitionClass })
        .webkitSpeechRecognition);

export const canDictate = RecognitionImpl !== undefined;

const CAPITALIZED = /^\p{Lu}\p{Ll}/u;

/**
 * Recognizers capitalize each phrase as if it opened a sentence. A phrase's first word goes back to
 * lower case unless the next word is capitalized too (a name such as "Việt Nam"); acronyms keep
 * their case since only a capital followed by lower case is touched.
 */
export function softCase(phrase: string): string {
  const text = phrase.trim();
  const [first, second] = text.split(/\s+/);
  if (first === undefined || !CAPITALIZED.test(first)) return text;
  if (second !== undefined && /^\p{Lu}/u.test(second)) return text;
  return text.charAt(0).toLocaleLowerCase("vi") + text.slice(1);
}

const ERRORS: Record<string, string> = {
  "not-allowed": "Chưa cho phép dùng micro. Bật quyền micro cho trang này rồi thử lại.",
  "service-not-allowed": "Trình duyệt không cho nhận giọng nói ở trang này.",
  "audio-capture": "Không thấy micro.",
  network: "Không kết nối được dịch vụ nhận giọng nói.",
};

interface Phrase {
  readonly text: string;
  readonly final: boolean;
}

/** What one dictation put in the draft, and how much of it has been corrected. */
interface Session {
  readonly before: string;
  readonly joiner: string;
  phrases: ReadonlyArray<Phrase>;
  /** The corrected text standing for phrases before `fixedUpTo`. */
  fixed: string;
  fixedUpTo: number;
  /** The draft as this session last set it; any other draft means the user edited it. */
  shown: string;
  busy: boolean;
  again: boolean;
}

const join = (...parts: ReadonlyArray<string>) => parts.filter((part) => part !== "").join(" ");
const bare = (word: string) => word.toLocaleLowerCase("vi").replace(/[^\p{L}\p{N}]/gu, "");

/** Words the correction changed, as "heard → meant" pairs, from a word-level longest common run. */
export function changedWords(heard: string, meant: string): ReadonlyArray<string> {
  const a = heard.split(/\s+/).filter(Boolean);
  const b = meant.split(/\s+/).filter(Boolean);
  const same = (i: number, j: number) => bare(a[i]!) === bare(b[j]!);
  const table = Array.from({ length: a.length + 1 }, () => Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      table[i]![j] = same(i, j)
        ? table[i + 1]![j + 1]! + 1
        : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
  const pairs: Array<string> = [];
  let i = 0;
  let j = 0;
  let from: Array<string> = [];
  let to: Array<string> = [];
  const flush = () => {
    const words = (list: ReadonlyArray<string>) =>
      list.map((word) => word.replace(/[.,!?;:]+$/, "")).join(" ");
    const left = words(from);
    const right = words(to);
    if (left !== "" && right !== "" && bare(left) !== bare(right)) pairs.push(`${left} → ${right}`);
    from = [];
    to = [];
  };
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && same(i, j)) {
      flush();
      i++;
      j++;
    } else if (j < b.length && (i === a.length || table[i]![j + 1]! >= table[i + 1]![j]!)) {
      to.push(b[j++]!);
    } else {
      from.push(a[i++]!);
    }
  }
  flush();
  return pairs;
}

// A pause this long ends a phrase: what was said so far goes to be corrected while the user goes on.
const PAUSE_MS = 900;

export function useDictation(props: {
  readonly draft: string;
  readonly setDraft: (text: string) => void;
  readonly onError: (message: string) => void;
  /** Corrects misheard words in `heard`, given the text already before it. */
  readonly fix?: ((heard: string, before: string) => Promise<string>) | undefined;
}) {
  const [listening, setListening] = useState(false);
  const [fixing, setFixing] = useState(false);
  const [fixes, setFixes] = useState<ReadonlyArray<string>>([]);
  // The draft as dictation last left it, to tell when the user has typed over it.
  const [shown, setShown] = useState<string | null>(null);
  const recognition = useRef<Recognition | null>(null);
  const session = useRef<Session | null>(null);
  const pause = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const latest = useRef(props);
  // Callbacks from the recognizer and the correction read the newest draft and handlers.
  useEffect(() => {
    latest.current = props;
  });

  // Releases the microphone when the composer goes away.
  useEffect(
    () => () => {
      recognition.current?.abort();
      clearTimeout(pause.current);
    },
    [],
  );

  const show = (current: Session) => {
    const heard = join(
      current.fixed,
      ...current.phrases.slice(current.fixedUpTo).map((phrase) => phrase.text),
    );
    current.shown = heard === "" ? current.before : current.before + current.joiner + heard;
    latest.current.setDraft(current.shown);
    setShown(current.shown);
  };

  const correct = (current: Session) => {
    const fix = latest.current.fix;
    if (fix === undefined || session.current !== current) return;
    if (current.busy) {
      current.again = true;
      return;
    }
    let upTo = current.fixedUpTo;
    while (current.phrases[upTo]?.final) upTo++;
    if (upTo === current.fixedUpTo) return;
    const heard = join(...current.phrases.slice(current.fixedUpTo, upTo).map((p) => p.text));
    current.busy = true;
    setFixing(true);
    fix(heard, current.before + current.joiner + current.fixed)
      .then(
        (meant) => {
          // Typed over or sent meanwhile: the user's own text wins.
          if (session.current !== current || latest.current.draft !== current.shown) return;
          current.fixed = join(current.fixed, meant);
          current.fixedUpTo = upTo;
          const changed = changedWords(heard, meant);
          if (changed.length > 0) setFixes((list) => [...list, ...changed]);
          show(current);
        },
        () => undefined,
      )
      .finally(() => {
        current.busy = false;
        if (session.current === current) setFixing(false);
        if (current.again) {
          current.again = false;
          correct(current);
        }
      });
  };

  const stop = (discard: boolean) => {
    if (discard) {
      session.current = null;
      clearTimeout(pause.current);
      setFixing(false);
      setFixes([]);
    }
    const current = recognition.current;
    if (current === null) return;
    recognition.current = null;
    setListening(false);
    if (discard) current.abort();
    else current.stop();
  };

  const start = () => {
    if (RecognitionImpl === undefined || recognition.current !== null) return;
    const next = new RecognitionImpl();
    next.lang = "vi-VN";
    next.continuous = true;
    next.interimResults = true;
    const before = props.draft;
    const current: Session = {
      before,
      joiner: before === "" || /\s$/.test(before) ? "" : " ",
      phrases: [],
      fixed: "",
      fixedUpTo: 0,
      shown: before,
      busy: false,
      again: false,
    };
    session.current = current;
    setFixes([]);
    next.onresult = (event) => {
      if (recognition.current !== next) return;
      // Rebuilt from every result each time, so a phrase revised mid-way never doubles.
      const phrases: Array<Phrase> = [];
      for (let index = 0; index < event.results.length; index++) {
        const result = event.results[index];
        const text = softCase(result?.[0]?.transcript ?? "");
        if (text !== "") phrases.push({ text, final: result?.isFinal ?? false });
      }
      // A recognizer that restarts its list mid-session would leave corrected text dangling.
      if (phrases.length < current.fixedUpTo) {
        current.fixedUpTo = 0;
        current.fixed = "";
      }
      current.phrases = phrases;
      show(current);
      clearTimeout(pause.current);
      // oxlint-disable-next-line effecttsgo/global-timers -- a React debounce, outside an Effect runtime
      pause.current = setTimeout(() => correct(current), PAUSE_MS);
    };
    next.onerror = (event) => {
      if (event.error === "no-speech" || event.error === "aborted") return;
      props.onError(ERRORS[event.error] ?? "Không nhận được giọng nói, thử lại.");
    };
    next.onend = () => {
      if (recognition.current !== next) return;
      recognition.current = null;
      setListening(false);
      clearTimeout(pause.current);
      current.phrases = current.phrases.map((phrase) => ({ ...phrase, final: true }));
      correct(current);
    };
    recognition.current = next;
    setListening(true);
    try {
      next.start();
    } catch {
      recognition.current = null;
      setListening(false);
      props.onError("Không bật được micro.");
    }
  };

  // The note stays only while the draft is still what the corrections left.
  const fresh = shown !== null && props.draft === shown;
  return {
    listening,
    start,
    stop,
    fixing: fixing && fresh,
    fixes: fresh ? fixes : [],
  };
}
