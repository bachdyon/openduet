// A small reader for the markdown agents write: paragraphs, headings, lists, tables, quotes, code
// blocks, `code`, **bold** and *italic*.
// Web links open; other links point at T3 threads the phone cannot open, so only their label is kept.
import { type ReactNode, useEffect, useRef, useState } from "react";

import { AUDIO_FILE, mediaSrc, VIDEO_FILE } from "./result.ts";

const INLINE =
  /(`[^`]+`|\*\*[^*]+\*\*|\*[^*\s](?:[^*]*[^*\s])?\*|\[[^\]]+\]\(https?:\/\/[^)\s]+\)|https?:\/\/[^\s<>()"'`]+[^\s<>()"'`.,;:!?])/g;
const MD_LINK = /^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/;

// Agents also write videos as markdown images; they play in place, like pictures show in place.
const Video = (props: { readonly src: string }) => (
  <video className="rt-video" src={props.src} controls playsInline preload="metadata" />
);

const Audio = (props: { readonly src: string }) => (
  <audio className="rt-audio" src={props.src} controls preload="metadata" />
);

// One clip plays at a time: starting another stops the one before, as a list of samples expects.
let stopPlaying: (() => void) | null = null;

/** A link to a sound file plays it in place: the phone would otherwise leave the app for it. */
function PlayLink(props: { readonly src: string; readonly label: string }) {
  const [state, setState] = useState<"idle" | "playing" | "failed">("idle");
  const sound = useRef<HTMLAudioElement | null>(null);
  // Leaving the chat stops a clip that would go on playing unseen.
  useEffect(() => () => sound.current?.pause(), []);
  const stop = () => {
    sound.current?.pause();
    setState("idle");
  };
  return (
    <button
      type="button"
      className={`rt-play${state === "playing" ? " on" : ""}`}
      onClick={() => {
        if (state === "playing") {
          stop();
          stopPlaying = null;
          return;
        }
        stopPlaying?.();
        stopPlaying = stop;
        sound.current ??= new window.Audio(props.src);
        sound.current.currentTime = 0;
        sound.current.onended = () => setState("idle");
        sound.current.play().then(
          () => setState("playing"),
          () => setState("failed"),
        );
      }}
    >
      {state === "playing" ? "❚❚ Dừng" : state === "failed" ? "Không phát được" : props.label}
    </button>
  );
}

const playable = (href: string) =>
  AUDIO_FILE.test(new URL(href, location.origin).pathname) ||
  AUDIO_FILE.test(new URL(href, location.origin).searchParams.get("path") ?? "");

// A picture the server will not give (outside any project, gone) is left out, not an empty gap.
function Picture(props: { readonly src: string; readonly alt: string }) {
  const [broken, setBroken] = useState(false);
  if (broken) return null;
  return (
    <a className="rt-img" href={props.src} target="_blank" rel="noreferrer">
      <img src={props.src} alt={props.alt} loading="lazy" onError={() => setBroken(true)} />
    </a>
  );
}

// A signed bfile download link makes the phone save the file and snap back to the app; its viewer
// page, same id and signature, plays it instead.
const BFILE_DOWNLOAD = /^(https?:\/\/[^/]+)\/d\/([\w-]+)(?:\/[^?#]*)?(\?[^#]*\bsig=[^#]*)$/;
const viewable = (href: string) => {
  const bfile = BFILE_DOWNLOAD.exec(href);
  return bfile === null ? href : `${bfile[1]}/v/${bfile[2]}${bfile[3]}`;
};

const link = (key: number, href: string, label: string) => (
  <a key={key} className="rt-link" href={viewable(href)} target="_blank" rel="noreferrer">
    {label}
  </a>
);

function inline(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let offset = 0;
  // A link to a picture or video on this machine opens through the server; other paths cannot open.
  const linked = text.replace(
    /\[([^\]]+)\]\((?!https?:\/\/)(?:<([^>]+)>|([^)\s]+))\)/g,
    (_, label: string, angled?: string, bare?: string) => {
      const target = angled ?? bare ?? "";
      return VIDEO_PATH.test(target) || IMAGE_PATH.test(target) || AUDIO_PATH.test(target)
        ? `[${label}](${location.origin}${mediaSrc(target)})`
        : label;
    },
  );
  for (const part of linked.split(INLINE)) {
    const at = offset;
    offset += part.length;
    if (part === "") continue;
    const md = MD_LINK.exec(part);
    if (md !== null && playable(md[2]!)) {
      nodes.push(<PlayLink key={at} src={md[2]!} label={md[1]!} />);
    } else if (md !== null) {
      nodes.push(link(at, md[2]!, md[1]!));
    } else if (/^https?:\/\//.test(part)) {
      nodes.push(link(at, part, part));
    } else if (part.startsWith("`") && part.endsWith("`") && VIDEO_PATH.test(part.slice(1, -1))) {
      nodes.push(<Video key={at} src={mediaSrc(part.slice(1, -1))} />);
    } else if (part.startsWith("`") && part.endsWith("`") && IMAGE_PATH.test(part.slice(1, -1))) {
      // A picture named by its path is shown, since the phone cannot open the path.
      const src = mediaSrc(part.slice(1, -1));
      nodes.push(<Picture key={at} src={src} alt={part.slice(1, -1).split("/").at(-1) ?? ""} />);
    } else if (part.startsWith("`") && part.endsWith("`")) {
      nodes.push(<code key={at}>{part.slice(1, -1)}</code>);
    } else if (part.startsWith("**") && part.endsWith("**")) {
      nodes.push(<b key={at}>{inline(part.slice(2, -2))}</b>);
    } else if (part.length > 2 && part.startsWith("*") && part.endsWith("*")) {
      nodes.push(<em key={at}>{inline(part.slice(1, -1))}</em>);
    } else {
      nodes.push(part);
    }
  }
  return nodes;
}

const BULLET = /^\s*([-*•]|\d+[.)])\s+/;
const TABLE_ROW = /^\s*\|.*\|\s*$/;
const TABLE_RULE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const HEADING = /^\s*#{1,6}\s+/;

const QUOTE = /^\s*>\s?/;
const IMAGE_PATH = /^(?:file:\/\/)?\/\S+\.(?:png|jpe?g|gif|webp|avif|bmp)$/i;
const VIDEO_PATH = /^(?:file:\/\/)?\/\S+\.(?:mp4|m4v|mov|webm)$/i;
const AUDIO_PATH = /^(?:file:\/\/)?\/\S+\.(?:mp3|m4a|wav|aac|ogg)$/i;
// The target may be in angle brackets, as markdown allows for paths with spaces.
const IMAGE = /^\s*!\[([^\]]*)\]\((?:<([^>]+)>|([^)\s]+))\)\s*$/;

const FENCE = /^\s*(```|~~~)/;

type Block =
  | { readonly kind: "p" | "h"; readonly at: number; readonly text: string }
  | { readonly kind: "img"; readonly at: number; readonly alt: string; readonly src: string }
  | { readonly kind: "video" | "audio"; readonly at: number; readonly src: string }
  // Raw lines: a quote is read again as markdown, code is shown as is.
  | { readonly kind: "quote" | "code"; readonly at: number; lines: Array<string> }
  | {
      readonly kind: "ul" | "ol";
      readonly at: number;
      readonly items: Array<{ at: number; text: string }>;
    }
  | {
      readonly kind: "table";
      readonly at: number;
      readonly rows: Array<{ at: number; cells: Array<{ at: number; text: string }> }>;
    };

// Each cell keyed by its offset in the message, like every other block here.
const cells = (line: string, lineAt: number) => {
  const found: Array<{ at: number; text: string }> = [];
  let at = lineAt;
  for (const part of line.split("|")) {
    if (part.trim() !== "") found.push({ at, text: part.trim() });
    at += part.length + 1;
  }
  return found;
};

function parse(text: string): Block[] {
  const blocks: Block[] = [];
  let at = 0;
  let fence: { readonly marker: string; readonly block: { lines: Array<string> } } | null = null;
  for (const line of text.trim().split("\n")) {
    const lineAt = at;
    at += line.length + 1;
    const last = blocks.at(-1);
    const fenceMark = FENCE.exec(line)?.[1];
    if (fence !== null) {
      if (fenceMark === fence.marker) fence = null;
      else fence.block.lines.push(line);
      continue;
    }
    if (fenceMark !== undefined) {
      const block = { kind: "code" as const, at: lineAt, lines: [] };
      blocks.push(block);
      fence = { marker: fenceMark, block };
      continue;
    }
    const image = IMAGE.exec(line);
    if (image !== null) {
      const target = (image[2] ?? image[3])!;
      const file = target.split(/[?#]/)[0]!;
      blocks.push(
        VIDEO_FILE.test(file)
          ? { kind: "video", at: lineAt, src: mediaSrc(target) }
          : AUDIO_FILE.test(file)
            ? { kind: "audio", at: lineAt, src: mediaSrc(target) }
            : { kind: "img", at: lineAt, alt: image[1]!, src: mediaSrc(target) },
      );
      continue;
    }
    if (QUOTE.test(line)) {
      const inner = line.replace(QUOTE, "");
      if (last?.kind === "quote") last.lines.push(inner);
      else blocks.push({ kind: "quote", at: lineAt, lines: [inner] });
      continue;
    }
    if (line.trim() === "") {
      blocks.push({ kind: "p", at: lineAt, text: "" });
      continue;
    }
    if (HEADING.test(line)) {
      blocks.push({ kind: "h", at: lineAt, text: line.replace(HEADING, "") });
      continue;
    }
    if (TABLE_ROW.test(line)) {
      if (TABLE_RULE.test(line)) continue;
      if (last?.kind === "table") last.rows.push({ at: lineAt, cells: cells(line, lineAt) });
      else
        blocks.push({
          kind: "table",
          at: lineAt,
          rows: [{ at: lineAt, cells: cells(line, lineAt) }],
        });
      continue;
    }
    const bullet = BULLET.exec(line);
    if (bullet !== null) {
      const kind = /\d/.test(bullet[1]!) ? "ol" : "ul";
      const item = { at: lineAt, text: line.slice(bullet[0].length) };
      if (last?.kind === kind) last.items.push(item);
      else blocks.push({ kind, at: lineAt, items: [item] });
      continue;
    }
    // An indented line under a list item continues it.
    if ((last?.kind === "ul" || last?.kind === "ol") && /^\s+/.test(line)) {
      const item = last.items.at(-1)!;
      item.text += ` ${line.trim()}`;
      continue;
    }
    if (last?.kind === "p" && last.text !== "") {
      // Agents mean their line breaks (script lines, label: value pairs), so they are kept.
      blocks[blocks.length - 1] = { ...last, text: `${last.text}\n${line.trim()}` };
    } else {
      blocks.push({ kind: "p", at: lineAt, text: line.trim() });
    }
  }
  return blocks.filter((block) => block.kind !== "p" || block.text !== "");
}

export function RichText(props: { readonly text: string }) {
  return (
    <>
      {parse(props.text).map((block) => {
        switch (block.kind) {
          case "video":
            return <Video key={block.at} src={block.src} />;
          case "audio":
            return <Audio key={block.at} src={block.src} />;
          case "img":
            return <Picture key={block.at} src={block.src} alt={block.alt} />;
          case "quote":
            return (
              <blockquote key={block.at} className="rt-quote">
                <RichText text={block.lines.join("\n")} />
              </blockquote>
            );
          case "code":
            return (
              <pre key={block.at} className="rt-code">
                <code>{block.lines.join("\n")}</code>
              </pre>
            );
          case "h":
            return (
              <p key={block.at} className="rt-h">
                <b>{inline(block.text)}</b>
              </p>
            );
          case "p":
            return (
              <p key={block.at} className="rt-p">
                {inline(block.text)}
              </p>
            );
          case "ul":
          case "ol": {
            const List = block.kind;
            return (
              <List key={block.at}>
                {block.items.map((item) => (
                  <li key={item.at}>{inline(item.text)}</li>
                ))}
              </List>
            );
          }
          case "table":
            return (
              <div key={block.at} className="rt-table">
                <table>
                  <tbody>
                    {block.rows.map((row, index) => (
                      <tr key={row.at}>
                        {row.cells.map((cell) =>
                          index === 0 ? (
                            <th key={cell.at}>{inline(cell.text)}</th>
                          ) : (
                            <td key={cell.at}>{inline(cell.text)}</td>
                          ),
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
        }
      })}
    </>
  );
}
