import { describe, expect, it } from "vite-plus/test";

import { jsonLines, sessionFacts } from "./agentTranscripts.ts";

const lines = (...values: ReadonlyArray<unknown>) =>
  jsonLines(values.map((value) => JSON.stringify(value)).join("\n"));

describe("sessionFacts", () => {
  it("reads a Claude Code session: folder, title, the user's own words", () => {
    const file = lines(
      { type: "user", cwd: "/work/app", message: { role: "user", content: "Sửa nút gửi" } },
      {
        type: "user",
        cwd: "/work/app",
        isMeta: true,
        message: { role: "user", content: "<command-name>/clear</command-name>" },
      },
      {
        type: "assistant",
        cwd: "/work/app",
        message: { content: [{ type: "text", text: "Đã sửa." }, { type: "tool_use" }] },
      },
      {
        type: "user",
        cwd: "/work/app",
        message: { content: [{ type: "tool_result", content: "ok" }] },
      },
      {
        type: "user",
        cwd: "/work/app",
        isCompactSummary: true,
        message: { content: "This session is being continued…" },
      },
      { type: "custom-title", customTitle: "Nút gửi" },
    );
    const facts = sessionFacts("claude", file, file, 10);
    expect(facts).toMatchObject({
      cwd: "/work/app",
      title: "Nút gửi",
      automated: false,
      firstAsk: "Sửa nút gửi",
      lastAsk: "Sửa nút gửi",
    });
    expect(facts.tail.map((turn) => turn.role)).toEqual(["user", "assistant"]);
  });

  it("marks Claude sessions run by a script or by T3 as automated", () => {
    const file = lines({
      type: "user",
      entrypoint: "sdk-cli",
      cwd: "/work/app",
      message: { content: "Kiểm duyệt bài này" },
    });
    expect(sessionFacts("claude", file, file, 10).automated).toBe(true);
  });

  it("reads a Codex session and skips its injected instructions", () => {
    const file = lines(
      {
        type: "session_meta",
        payload: { id: "abc", cwd: "/work/film", originator: "Codex Desktop", source: "vscode" },
      },
      {
        type: "response_item",
        payload: {
          type: "message",
          role: "user",
          content: [{ type: "input_text", text: "# AGENTS.md instructions for /work/film" }],
        },
      },
      {
        type: "response_item",
        payload: {
          type: "message",
          role: "user",
          content: [{ type: "input_text", text: "Dựng cảnh 2" }],
        },
      },
      {
        type: "response_item",
        payload: {
          type: "message",
          role: "assistant",
          content: [{ type: "output_text", text: "Xong cảnh 2." }],
        },
      },
    );
    expect(sessionFacts("codex", file, file, 10)).toMatchObject({
      id: "abc",
      cwd: "/work/film",
      automated: false,
      lastAsk: "Dựng cảnh 2",
    });
  });

  it("marks codex exec runs and subagents as automated", () => {
    for (const payload of [
      { cwd: "/w", originator: "codex_exec" },
      { cwd: "/w", originator: "Codex Desktop", source: { subagent: { thread_spawn: {} } } },
    ]) {
      const file = lines({ type: "session_meta", payload });
      expect(sessionFacts("codex", file, file, 10).automated).toBe(true);
    }
  });

  it("reads Cursor and Grok transcripts, dropping their time and query tags", () => {
    const file = lines(
      {
        role: "user",
        message: {
          content: [
            {
              type: "text",
              text: "<timestamp>Tuesday</timestamp>\n<user_query>\nThêm trang giá\n</user_query>",
            },
          ],
        },
      },
      { role: "assistant", message: { content: [{ type: "text", text: "Đã thêm." }] } },
    );
    expect(sessionFacts("grok", file, file, 10)).toMatchObject({
      lastAsk: "Thêm trang giá",
      tail: [
        { role: "user", text: "Thêm trang giá", at: null },
        { role: "assistant", text: "Đã thêm.", at: null },
      ],
    });
  });

  it("leaves the last ask empty when the tail holds no user turn", () => {
    const head = lines({ type: "user", cwd: "/w", message: { content: "Bắt đầu" } });
    const tail = lines({ type: "assistant", cwd: "/w", message: { content: "…" } });
    expect(sessionFacts("claude", head, tail, 10)).toMatchObject({
      firstAsk: "Bắt đầu",
      lastAsk: null,
    });
  });

  it("skips a line cut by the read window", () => {
    expect(jsonLines('{"a":1}\n{"b":')).toEqual([{ a: 1 }]);
  });
});
