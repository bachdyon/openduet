// What a finished session made, read from its last reply, so Việc can show it under the task.

export type TaskResult =
  | { readonly kind: "image"; readonly src: string; readonly name: string }
  | { readonly kind: "video"; readonly href: string; readonly name: string }
  | { readonly kind: "link"; readonly href: string; readonly name: string }
  | { readonly kind: "file"; readonly name: string };

const IMAGE_FILE = /\.(?:png|jpe?g|gif|webp|avif|bmp)$/i;
// Absolute paths only: a relative one cannot be found again from here.
const ABSOLUTE_IMAGE = /(?:file:\/\/)?(\/[^\s`'"()<>[\]]+\.(?:png|jpe?g|gif|webp|avif|bmp))/i;
const WEB_LINK = /https?:\/\/[^\s<>()"'`]+[^\s<>()"'`.,;:!?]/g;
const VIDEO_NAME = /[\w.-]+\.(?:mp4|mov|webm)\b/i;
const DOC_NAME = /[\w.-]+\.(?:md|html|pdf|docx?|xlsx?|pptx?|csv)\b/i;

export const VIDEO_FILE = /\.(?:mp4|m4v|mov|webm)$/i;
export const AUDIO_FILE = /\.(?:mp3|m4a|wav|aac|ogg)$/i;
const ABSOLUTE_VIDEO = /(?:file:\/\/)?(\/[^\s`'"()<>[\]]+\.(?:mp4|m4v|mov|webm))(?![\w.])/i;

/** A file on this machine comes through the server, which serves media in project folders only. */
export const mediaSrc = (target: string) =>
  /^https?:\/\//.test(target)
    ? target
    : `/api/duet/media?path=${encodeURIComponent(target.replace(/^file:\/\//, ""))}`;

export function findResult(text: string): TaskResult | null {
  const image = ABSOLUTE_IMAGE.exec(text)?.[1];
  if (image !== undefined) {
    return { kind: "image", src: mediaSrc(image), name: image.split("/").at(-1) ?? "" };
  }
  const links = [...text.matchAll(WEB_LINK)].map((match) => match[0]);
  const video = VIDEO_NAME.exec(text)?.[0];
  // bfile shares a file as /v/<id>, a page that plays it.
  const player = links.find((href) => /\/v\/[\w-]+/.test(href));
  if (player !== undefined) return { kind: "video", href: player, name: video ?? "Video" };
  const local = ABSOLUTE_VIDEO.exec(text)?.[1];
  if (local !== undefined) {
    return { kind: "video", href: mediaSrc(local), name: local.split("/").at(-1) ?? "Video" };
  }
  const page = links.find((href) => !IMAGE_FILE.test(href.split(/[?#]/)[0]!));
  if (page !== undefined) {
    return { kind: "link", href: page, name: page.replace(/^https?:\/\//, "").split(/[/?#]/)[0]! };
  }
  const file = video ?? DOC_NAME.exec(text)?.[0];
  return file === undefined ? null : { kind: "file", name: file };
}

/** Something a conversation made or was given, for its Tài nguyên list. */
export type Resource =
  | { readonly kind: "image" | "video"; readonly src: string; readonly name: string }
  | { readonly kind: "link"; readonly href: string; readonly name: string }
  | { readonly kind: "file"; readonly path: string; readonly name: string };

const ANY_PATH =
  /(?:file:\/\/)?(\/(?:[^\s`'"()<>[\]]+\/)+[^\s`'"()<>[\]/]+\.([a-z0-9]{1,5}))(?![\w.])/gi;
// Paths to source code are the agent's working files, not things the user was handed.
const KEPT_FILE = /^(?:pdf|docx?|xlsx?|pptx?|csv|txt|md|html|json|zip|srt|mp3|wav|m4a|svg)$/i;

/** Every web link, picture, video and document a message names. */
export function findResources(text: string): ReadonlyArray<Resource> {
  const found: Array<Resource> = [];
  for (const [href] of text.matchAll(WEB_LINK)) {
    const path = href.split(/[?#]/)[0]!;
    const name = path.split("/").at(-1) || href.replace(/^https?:\/\//, "");
    if (IMAGE_FILE.test(path)) found.push({ kind: "image", src: href, name });
    else if (VIDEO_FILE.test(path)) found.push({ kind: "video", src: href, name });
    else found.push({ kind: "link", href, name: href.replace(/^https?:\/\/(www\.)?/, "") });
  }
  for (const [, path, ext] of text.replace(WEB_LINK, " ").matchAll(ANY_PATH)) {
    const name = path!.split("/").at(-1)!;
    if (IMAGE_FILE.test(path!)) found.push({ kind: "image", src: mediaSrc(path!), name });
    else if (VIDEO_FILE.test(path!)) found.push({ kind: "video", src: mediaSrc(path!), name });
    else if (KEPT_FILE.test(ext!)) found.push({ kind: "file", path: path!, name });
  }
  return found;
}
