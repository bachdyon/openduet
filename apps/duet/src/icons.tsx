// Line icons (rounded Lucide-style paths, 24px grid) and provider marks copied from apps/web Icons.tsx.
import { type ReactNode, useId, useSyncExternalStore } from "react";

const PATHS = {
  menu: "M4 7h16M4 12h16M4 17h10",
  chat: "M7.5 4h9A3.5 3.5 0 0 1 20 7.5v6a3.5 3.5 0 0 1-3.5 3.5H12l-3.2 2.5a.8.8 0 0 1-1.3-.63V17A3.5 3.5 0 0 1 4 13.5v-6A3.5 3.5 0 0 1 7.5 4ZM8.5 10.5h.01M12 10.5h.01M15.5 10.5h.01",
  tasks:
    "m3.5 6.5 1.75 1.75L8.5 5M3.5 12.5l1.75 1.75L8.5 11M3.5 18.5l1.75 1.75L8.5 17M12.5 6.5h8M12.5 12.5h8M12.5 18.5h8",
  copy: "M10 8h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2ZM4 16a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2",
  select: "M4 7V5a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v2M9 20h6M12 4v16",
  sessions:
    "M10 8h9.5A2.5 2.5 0 0 1 22 10.5v9a2.5 2.5 0 0 1-2.5 2.5h-9A2.5 2.5 0 0 1 8 19.5v-9A2.5 2.5 0 0 1 10.5 8M4 16c-1.1 0-2-.9-2-2V5c0-1.1.9-2 2-2h9c1.1 0 2 .9 2 2",
  laptop:
    "M20 16V7a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v9m16 0H4m16 0 1.28 2.55a1 1 0 0 1-.9 1.45H3.62a1 1 0 0 1-.9-1.45L4 16",
  plus: "M5 12h14M12 5v14",
  camera:
    "M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3ZM12 16.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z",
  image:
    "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM9 11a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM21 15l-3.1-3.1a2 2 0 0 0-2.8 0L6 21",
  file: "M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7ZM14 2v4a2 2 0 0 0 2 2h4",
  send: "M12 19V5M5 12l7-7 7 7",
  mic: "M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3ZM19 10v2a7 7 0 0 1-14 0v-2M12 19v3",
  stop: "M8 7h8a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1Z",
  reply: "m15 10 5 5-5 5M4 4v7a4 4 0 0 0 4 4h12",
  layers:
    "M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83ZM22 17.65l-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65M22 12.65l-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65",
  trash: "M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2",
  folder:
    "M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z",
  term: "m4 17 6-6-6-6M12 19h8",
  check: "M20 6 9 17l-5-5",
  chevron: "m9 18 6-6-6-6",
  expand: "m6 9 6 6 6-6",
  search: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14ZM20 20l-4.2-4.2",
  play: "M8 5.5v13l10.5-6.5Z",
  video:
    "M4 6h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2ZM16 11l5.2-3.5a.5.5 0 0 1 .8.4v8.2a.5.5 0 0 1-.8.4L16 13",
  grid: "M5 4h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1ZM15 4h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1ZM5 14h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1ZM15 14h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1Z",
  edit: "M13 20h7M16.5 3.5a2.1 2.1 0 0 1 3 3L7.5 18.5 3.5 19.5l1-4Z",
  pencil:
    "M15.2 5.2l3.6 3.6M4 20l1-4.6L16.2 4.2a1.8 1.8 0 0 1 2.6 0l1 1a1.8 1.8 0 0 1 0 2.6L8.6 19z",
  list: "M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01",
  globe:
    "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM3 12h18M12 3c2.5 2.6 3.7 5.6 3.7 9s-1.2 6.4-3.7 9c-2.5-2.6-3.7-5.6-3.7-9S9.5 5.6 12 3Z",
  filter: "M4 7h16M7 12h10M10 17h4",
  bell: "M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0",
  moon: "M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z",
  clock: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 7v5l3 2",
  hand: "M18 11V6a2 2 0 0 0-4 0M14 10V4a2 2 0 0 0-4 0v2M10 10.5V6a2 2 0 0 0-4 0v8M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15",
  code: "m16 18 6-6-6-6M8 6l-6 6 6 6",
  close: "M18 6 6 18M6 6l12 12",
  back: "M19 12H5M12 19l-7-7 7-7",
  down: "M12 5v14M19 12l-7 7-7-7",
  refresh: "M21 12a9 9 0 1 1-2.64-6.36L21 8M21 3v5h-5",
  alert: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 8v4M12 16h.01",
  wifi: "M12 20h.01M2 8.82a15 15 0 0 1 20 0M5 12.86a10 10 0 0 1 14 0M8.5 16.43a5 5 0 0 1 7 0",
} as const;

export type IconName = keyof typeof PATHS;

export function Icon(props: {
  readonly name: IconName;
  readonly size?: number;
  /** Heavier strokes, for the selected tab. */
  readonly strong?: boolean;
}) {
  const size = props.size ?? 22;
  return (
    <svg
      className="icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={props.strong === true ? 2.4 : 2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={PATHS[props.name]} />
    </svg>
  );
}

const CLAUDE =
  "m50.228 170.321 50.357-28.257.843-2.463-.843-1.361h-2.462l-8.426-.518-28.775-.778-24.952-1.037-24.175-1.296-6.092-1.297L0 125.796l.583-3.759 5.12-3.434 7.324.648 16.202 1.101 24.304 1.685 17.629 1.037 26.118 2.722h4.148l.583-1.685-1.426-1.037-1.101-1.037-25.147-17.045-27.22-18.017-14.258-10.37-7.713-5.25-3.888-4.925-1.685-10.758 7-7.713 9.397.649 2.398.648 9.527 7.323 20.35 15.75L94.817 91.9l3.889 3.24 1.555-1.102.195-.777-1.75-2.917-14.453-26.118-15.425-26.572-6.87-11.018-1.814-6.61c-.648-2.723-1.102-4.991-1.102-7.778l7.972-10.823L71.42 0 82.05 1.426l4.472 3.888 6.61 15.101 10.694 23.786 16.591 32.34 4.861 9.592 2.592 8.879.973 2.722h1.685v-1.556l1.36-18.211 2.528-22.36 2.463-28.776.843-8.1 4.018-9.722 7.971-5.25 6.222 2.981 5.12 7.324-.713 4.73-3.046 19.768-5.962 30.98-3.889 20.739h2.268l2.593-2.593 10.499-13.934 17.628-22.036 7.778-8.749 9.073-9.657 5.833-4.601h11.018l8.1 12.055-3.628 12.443-11.342 14.388-9.398 12.184-13.48 18.147-8.426 14.518.778 1.166 2.01-.194 30.46-6.481 16.462-2.982 19.637-3.37 8.88 4.148.971 4.213-3.5 8.62-20.998 5.184-24.628 4.926-36.682 8.685-.454.324.519.648 16.526 1.555 7.065.389h17.304l32.21 2.398 8.426 5.574 5.055 6.805-.843 5.184-12.962 6.611-17.498-4.148-40.83-9.721-14-3.5h-1.944v1.167l11.666 11.406 21.387 19.314 26.767 24.887 1.36 6.157-3.434 4.86-3.63-.518-23.526-17.693-9.073-7.972-20.545-17.304h-1.36v1.814l4.73 6.935 25.017 37.59 1.296 11.536-1.814 3.76-6.481 2.268-7.13-1.297-14.647-20.544-15.1-23.138-12.185-20.739-1.49.843-7.194 77.448-3.37 3.953-7.778 2.981-6.48-4.925-3.436-7.972 3.435-15.749 4.148-20.544 3.37-16.333 3.046-20.285 1.815-6.74-.13-.454-1.49.194-15.295 20.999-23.267 31.433-18.406 19.702-4.407 1.75-7.648-3.954.713-7.064 4.277-6.286 25.47-32.405 15.36-20.092 9.917-11.6-.065-1.686h-.583L44.07 198.125l-12.055 1.555-5.185-4.86.648-7.972 2.463-2.593 20.35-13.999-.064.065Z";
const OPENAI =
  "M252.794 108.802C289.191 99.0484 326.265 110.305 351.148 135.135C385.113 126.072 422.85 134.862 449.492 161.505C476.136 188.149 484.925 225.888 475.862 259.85V259.854C500.696 284.735 511.95 321.81 502.198 358.207C492.447 394.602 464.161 421.084 430.215 430.217C421.083 464.162 394.603 492.448 358.206 502.199C321.812 511.951 284.734 500.693 259.852 475.864C225.887 484.927 188.15 476.137 161.507 449.495C134.864 422.851 126.073 385.111 135.136 351.149C110.304 326.266 99.0496 289.192 108.801 252.795C118.552 216.4 146.84 189.918 180.784 180.785C189.917 146.841 216.396 118.553 252.794 108.802ZM374.292 407.145C374.292 411.271 372.092 415.086 368.517 417.148L283.723 466.102C302.487 480.585 327.555 486.459 352.217 479.852C386.997 470.532 410.068 439.312 410.555 405.006V317.717C410.555 315.08 409.125 312.621 406.843 311.303L374.292 292.509V407.145ZM251.868 415.897C248.296 417.959 243.893 417.959 240.317 415.897L155.526 366.942C152.366 390.436 159.811 415.08 177.866 433.136H177.863C203.325 458.594 241.896 462.962 271.85 446.232L347.449 402.586C349.735 401.268 351.148 398.8 351.148 396.163V358.579L251.868 415.897ZM368.602 220.628C366.319 219.309 363.474 219.318 361.191 220.637L328.641 239.431L427.921 296.749C431.496 298.811 433.697 302.627 433.697 306.752V404.661C455.622 395.654 473.244 376.881 479.851 352.218C489.169 317.442 473.668 281.85 444.201 264.274L368.602 220.628ZM177.303 206.34C155.377 215.348 137.756 234.122 131.148 258.783C121.832 293.561 137.331 329.153 166.799 346.727L242.398 390.373C244.68 391.692 247.525 391.684 249.807 390.366L282.357 371.572L183.078 314.253C179.504 312.189 177.303 308.375 177.303 304.251V206.34ZM259.849 279.145V331.858L305.5 358.213L351.15 331.858V279.145L305.5 252.789L259.849 279.145ZM327.276 144.9C308.512 130.418 283.445 124.543 258.782 131.15C224.002 140.471 200.931 171.691 200.445 205.995V293.286C200.445 295.923 201.875 298.381 204.158 299.7L236.707 318.493V203.856C236.707 199.731 238.909 195.916 242.483 193.853L327.276 144.9ZM433.137 177.867C407.675 152.407 369.103 148.038 339.149 164.769L263.55 208.415C261.265 209.734 259.852 212.202 259.852 214.838V252.423L359.132 195.105C362.703 193.041 367.108 193.041 370.682 195.105L455.473 244.06C458.635 220.567 451.189 195.922 433.135 177.867H433.137Z";

// Qwen Code's own icon, as its installer ships it.
const QWEN = [
  "M130.06,43.66h-33.37c0-1.42-.37-2.84-1.1-4.11l-4.47-7.74c-1.47-2.54-4.18-4.11-7.12-4.11h-8.93c-2.94,0-5.65,1.57-7.12,4.11l-13.68,23.69c-1.47,2.54-1.47,5.67,0,8.22l4.47,7.74c1.47,2.54,4.18,4.11,7.12,4.11h64.19c2.94,0,5.65-1.57,7.12-4.11l4.47-7.74c1.47-2.54,1.47-5.67,0-8.22l-4.47-7.74c-1.47-2.54-4.18-4.11-7.12-4.11Z",
  "M19.75,83.66l16.68,28.9c-1.23.71-2.27,1.74-3.01,3.01l-4.47,7.74c-1.47,2.54-1.47,5.67,0,8.22l4.47,7.74c1.47,2.54,4.18,4.11,7.12,4.11h27.35c2.94,0,5.65-1.57,7.12-4.11l4.47-7.74c1.47-2.54,1.47-5.67,0-8.22l-32.1-55.59c-1.47-2.54-4.18-4.11-7.12-4.11h-8.93c-2.94,0-5.65,1.57-7.12,4.11l-4.47,7.74c-1.47,2.54-1.47,5.67,0,8.22Z",
  "M109.55,159.19l16.68-28.9c1.23.71,2.64,1.1,4.11,1.1h8.93c2.94,0,5.65-1.57,7.12-4.11l4.47-7.74c1.47-2.54,1.47-5.67,0-8.22l-13.68-23.69c-1.47-2.54-4.18-4.11-7.12-4.11h-8.93c-2.94,0-5.65,1.57-7.12,4.11l-32.1,55.59c-1.47,2.54-1.47,5.67,0,8.22l4.47,7.74c1.47,2.54,4.18,4.11,7.12,4.11h8.93c2.94,0,5.65-1.57,7.12-4.11Z",
];

function Mark(props: { readonly provider: string }): ReactNode {
  if (props.provider === "claudeAgent") {
    return (
      <svg viewBox="-30 -30 316 317" aria-hidden="true">
        <path fill="#D97757" d={CLAUDE} />
      </svg>
    );
  }
  if (props.provider === "codex") {
    return (
      <svg viewBox="80 80 451 451" aria-hidden="true">
        <path fill="#1F1E1C" fillRule="evenodd" clipRule="evenodd" d={OPENAI} />
      </svg>
    );
  }
  if (props.provider === "qwen") {
    return (
      <svg viewBox="17.5 27.7 135.6 135.6" aria-hidden="true">
        {QWEN.map((d) => (
          <path key={d} fill="#082DFF" d={d} />
        ))}
      </svg>
    );
  }
  return <span className="mark-letter">{props.provider.slice(0, 1).toUpperCase()}</span>;
}

const PROVIDER_NAME: Record<string, string> = {
  claudeAgent: "Claude",
  codex: "Codex",
  qwen: "Qwen Code",
  acpRegistry: "Trợ lý ACP",
};

export const providerName = (provider: string) => PROVIDER_NAME[provider] ?? provider;

/** A provider's mark in a small white disc, as a badge or inline. */
export function ProviderMark(props: {
  readonly provider: string;
  readonly variant: "badge" | "inline";
}) {
  return (
    <span className={`mark ${props.variant}`} role="img" aria-label={providerName(props.provider)}>
      <Mark provider={props.provider} />
    </span>
  );
}

/** The ready-made channel colours, with the names the picker reads out. */
export const MARK_TONES = [
  ["violet", "#8A7BE0", "Tím"],
  ["indigo", "#5B6CD9", "Chàm"],
  ["sky", "#4F93D8", "Xanh dương"],
  ["teal", "#2FA5A0", "Xanh ngọc"],
  ["sage", "#62A173", "Xanh lá"],
  ["lime", "#9DBB3E", "Xanh cốm"],
  ["amber", "#E4A637", "Cam"],
  ["orange", "#EE8A3C", "Cam đậm"],
  ["clay", "#D9774B", "Đất nung"],
  ["red", "#D9534F", "Đỏ"],
  ["rose", "#DE6B8F", "Hồng"],
  ["slate", "#5E6773", "Than chì"],
] as const;
const MARK_FILL: Record<string, string> = Object.fromEntries(
  MARK_TONES.map(([name, fill]) => [name, fill]),
);
const HEX = /^#[0-9a-f]{6}$/;

/** The disc's colour for a tone: a ready-made name or a colour the user picked. */
export const markFill = (tone: string) => MARK_FILL[tone] ?? (HEX.test(tone) ? tone : "#D9774B");

const INK = "#1F1E1C";
const STROKE = { strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" } as const;

// On a dark disc ink waves vanish, so they turn white.
const inkOn = (fill: string) => {
  const [r, g, b] = [1, 3, 5].map((at) => Number.parseInt(fill.slice(at, at + 2), 16) / 255);
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b! < 0.42 ? "#FFFFFF" : INK;
};

// One shared beat for every moving mark, in steps rather than a running animation: a few
// repaints a second instead of one per frame (see AGENTS.md on continuous animations).
const beat = { step: 0, listeners: new Set<() => void>(), timer: 0 };
const onBeat = (listener: () => void) => {
  beat.listeners.add(listener);
  if (beat.listeners.size === 1) {
    beat.timer = window.setInterval(() => {
      beat.step = (beat.step + 1) % 2;
      for (const each of beat.listeners) each();
    }, 420);
  }
  return () => {
    beat.listeners.delete(listener);
    if (beat.listeners.size === 0) window.clearInterval(beat.timer);
  };
};
const stillBeat = () => () => undefined;

const WAVE = "q1.75-1.4 3.5 0t3.5 0 3.5 0 3.5 0";

// Same language as the logo: a filled disc under thin ink lines, here two waves instead of a ring.
/** A channel's mark; `moving` while its sub-sessions work, its two waves ripple. */
export function HashMark(props: {
  readonly tone: string;
  readonly size?: number;
  readonly moving?: boolean;
}) {
  const size = props.size ?? 22;
  const step = useSyncExternalStore(props.moving ? onBeat : stillBeat, () =>
    props.moving ? beat.step : 0,
  );
  const shift = step === 0 ? 0 : 1.75;
  // React ids carry colons, which a url(#…) reference does not take.
  const clip = `mark${useId().replace(/[^\w-]/g, "")}`;
  const fill = markFill(props.tone);
  const waves = `M${17.5 - shift} 14.5${WAVE}M${16.5 + shift} 19.5${WAVE}`;
  const light = inkOn(fill) !== INK;
  return (
    <svg width={size} height={size} viewBox="0 0 34 34" fill="none" aria-hidden="true">
      {/* The disc dims a little on the off beat, so a working channel blinks softly. */}
      <circle cx="14" cy="17" r="12" fill={fill} fillOpacity={step === 0 ? 1 : 0.62} />
      <path d={waves} stroke={INK} {...STROKE} />
      {/* On a dark disc only the part of the waves over it turns white; the rest stays ink. */}
      {light ? (
        <>
          <clipPath id={clip}>
            <circle cx="14" cy="17" r="12" />
          </clipPath>
          <path d={waves} stroke="#FFFFFF" clipPath={`url(#${clip})`} {...STROKE} />
        </>
      ) : null}
    </svg>
  );
}
