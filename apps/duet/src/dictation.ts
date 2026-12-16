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

export function useDictation(props: {
  readonly draft: string;
  readonly setDraft: (text: string) => void;
  readonly onError: (message: string) => void;
}) {
  const [listening, setListening] = useState(false);
  const recognition = useRef<Recognition | null>(null);

  // Releases the microphone when the composer goes away.
  useEffect(() => () => recognition.current?.abort(), []);

  const stop = (discard: boolean) => {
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
    const joiner = before === "" || /\s$/.test(before) ? "" : " ";
    next.onresult = (event) => {
      if (recognition.current !== next) return;
      // Rebuilt from every result each time, so a phrase revised mid-way never doubles.
      const phrases: Array<string> = [];
      for (let index = 0; index < event.results.length; index++) {
        const phrase = softCase(event.results[index]?.[0]?.transcript ?? "");
        if (phrase !== "") phrases.push(phrase);
      }
      const heard = phrases.join(" ");
      props.setDraft(heard === "" ? before : before + joiner + heard);
    };
    next.onerror = (event) => {
      if (event.error === "no-speech" || event.error === "aborted") return;
      props.onError(ERRORS[event.error] ?? "Không nhận được giọng nói, thử lại.");
    };
    next.onend = () => {
      if (recognition.current !== next) return;
      recognition.current = null;
      setListening(false);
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

  return { listening, start, stop };
}
