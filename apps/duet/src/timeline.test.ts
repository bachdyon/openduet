import { describe, expect, it } from "vite-plus/test";

import type { DuetTask } from "./api.ts";
import { buildChannels, buildTimeline, launchedBy, stripChannelPrefix } from "./timeline.ts";

const CONTENT = "topic:70ab95f2";
const VIDEO_PROJECT = "mcp:video-agent";

const task = (overrides: Partial<DuetTask>): DuetTask => ({
  threadId: "mcp:task",
  parent: "openduet-main",
  title: "Việc",
  projectId: VIDEO_PROJECT,
  projectTitle: "video-agent",
  provider: "claudeAgent",
  createdAt: "2026-12-15T10:00:00.000Z",
  status: "running",
  stuck: false,
  startedAt: "2026-12-15T10:00:00.000Z",
  completedAt: null,
  failure: null,
  approval: null,
  ...overrides,
});

const stored = {
  channels: [
    {
      id: CONTENT,
      projectId: null,
      title: "Content",
      icon: "",
      purpose: "",
      aliases: [],
      createdAt: "2026-12-15T09:00:00.000Z",
    },
  ],
  hiddenProjects: [],
  doneTodos: [],
  projects: [{ id: VIDEO_PROJECT, title: "video-agent", workspaceRoot: "/work/video-agent" }],
};

describe("channels", () => {
  it("are only Mọi thứ and the ones the user made, never one per project", () => {
    const channels = buildChannels([task({})], 0, stored);
    expect(channels.map((channel) => channel.id)).toEqual(["main", CONTENT]);
  });

  it("count running work their own secretary launched, in any of its sessions", () => {
    const tasks = [
      task({ threadId: "a", parent: "openduet-ch-topic-70ab95f2" }),
      task({ threadId: "b", parent: "openduet-ch-topic-70ab95f2--mxob48hd" }),
      task({ threadId: "c", parent: "openduet-ch-topic-other--x" }),
      task({ threadId: "d", parent: "openduet-main" }),
    ];
    expect(
      tasks.filter((candidate) => launchedBy(CONTENT, candidate)).map((t) => t.threadId),
    ).toEqual(["a", "b"]);
    expect(buildChannels(tasks, 0, stored)[1]?.subtitle).toBe("2 việc đang làm");
  });
});

describe("the chat", () => {
  it("never shows the brief a new session's first message carries, nor the channel prefix", () => {
    const sent =
      "<openduet-brief>\nBạn là thư ký của một kênh…\n</openduet-brief>\n\n[Kênh Content] Chào";
    expect(stripChannelPrefix(sent)).toBe("Chào");
    const items = buildTimeline(
      [{ id: "m1", role: "user", authored: true, text: sent, at: 0 }],
      [],
      "openduet-ch-topic-70ab95f2",
    );
    expect(items).toMatchObject([{ kind: "user", text: "Chào" }]);
  });
});
