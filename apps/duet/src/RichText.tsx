// A small reader for the markdown agents write: paragraphs, bullet lists, `code` and **bold**.
// Links point at T3 threads the phone cannot open, so only their label is kept.
import type { ReactNode } from "react";

const INLINE = /(`[^`]+`|\*\*[^*]+\*\*)/g;

function inline(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let offset = 0;
  for (const part of text.replace(/\[([^\]]+)\]\([^)\s]+\)/g, "$1").split(INLINE)) {
    const at = offset;
    offset += part.length;
    if (part === "") continue;
    if (part.startsWith("`") && part.endsWith("`")) {
      nodes.push(<code key={at}>{part.slice(1, -1)}</code>);
    } else if (part.startsWith("**") && part.endsWith("**")) {
      nodes.push(<b key={at}>{part.slice(2, -2)}</b>);
    } else {
      nodes.push(part);
    }
  }
  return nodes;
}

const BULLET = /^\s*([-*]|\d+\.)\s+/;

export function RichText(props: { readonly text: string }) {
  const nodes: ReactNode[] = [];
  let offset = 0;
  for (const block of props.text.trim().split(/\n{2,}/)) {
    const at = offset;
    offset += block.length + 2;
    const lines = block.split("\n");
    if (lines.every((line) => BULLET.test(line))) {
      let lineAt = at;
      const items: ReactNode[] = [];
      for (const line of lines) {
        items.push(<li key={lineAt}>{inline(line.replace(BULLET, ""))}</li>);
        lineAt += line.length + 1;
      }
      nodes.push(<ul key={at}>{items}</ul>);
    } else {
      nodes.push(<p key={at}>{inline(lines.join(" ").replace(/^#+\s*/, ""))}</p>);
    }
  }
  return <>{nodes}</>;
}
