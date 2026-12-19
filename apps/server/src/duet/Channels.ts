// Channels the user added or removed. Project channels also appear on their own once a sub-session
// runs there; this file only records the user's choices on top of that.
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../config.ts";
import * as ProjectService from "../project/ProjectService.ts";

export const DuetChannel = Schema.Struct({
  id: Schema.String,
  /** `null` for a topic channel, which has no project behind it. */
  projectId: Schema.NullOr(Schema.String),
  title: Schema.String,
  /** `<glyph>:<tone>`, or "" for the default mark. */
  icon: Schema.String,
  /** What the secretary should know about the channel; sent along with each message from it. */
  purpose: Schema.String,
  /** Earlier titles, so messages sent before a rename stay in the channel. */
  aliases: Schema.Array(Schema.String),
  createdAt: Schema.String,
});
export type DuetChannel = typeof DuetChannel.Type;

const ChannelsJson = Schema.Struct({
  channels: Schema.Array(DuetChannel),
  /** Projects whose automatic channel the user removed. */
  hiddenProjects: Schema.Array(Schema.String),
  /** To-dos the user ticked off, by the id the app derives from the report that listed them. */
  doneTodos: Schema.optional(Schema.Array(Schema.String)),
  /** A channel's secretary thread once the user started it over; absent means the first one. */
  sessions: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  /** Whether tapping a suggestion sends it or puts it in the chat box, the same on every device. */
  todoTap: Schema.optional(Schema.Literals(["send", "fill"])),
});
type ChannelsState = typeof ChannelsJson.Type;

const encodeState = Schema.encodeEffect(Schema.fromJsonString(ChannelsJson));
const decodeState = Schema.decodeEffect(Schema.fromJsonString(ChannelsJson));

export const SaveChannelInput = Schema.Struct({
  /** Omit to create; a project channel that only existed on its own is saved under `project:<id>`. */
  id: Schema.optional(Schema.String),
  title: Schema.String,
  icon: Schema.String,
  purpose: Schema.String,
  projectId: Schema.NullOr(Schema.String),
});

export interface DuetProjectChoice {
  readonly id: string;
  readonly title: string;
  readonly workspaceRoot: string;
}

export class DuetChannels extends Context.Service<
  DuetChannels,
  {
    readonly list: Effect.Effect<{
      readonly channels: ReadonlyArray<DuetChannel>;
      readonly hiddenProjects: ReadonlyArray<string>;
      readonly doneTodos: ReadonlyArray<string>;
      /** `null` until set once, so each device keeps its own earlier choice till then. */
      readonly todoTap: "send" | "fill" | null;
      readonly projects: ReadonlyArray<DuetProjectChoice>;
    }>;
    readonly save: (input: typeof SaveChannelInput.Type) => Effect.Effect<DuetChannel | null>;
    readonly remove: (input: {
      readonly id: string;
      readonly projectId: string | null;
    }) => Effect.Effect<void>;
    readonly setTodoDone: (input: {
      readonly id: string;
      readonly done: boolean;
    }) => Effect.Effect<void>;
    readonly setTodoTap: (todoTap: "send" | "fill") => Effect.Effect<void>;
    readonly sessionOf: (channelId: string) => Effect.Effect<string | undefined>;
    readonly setSession: (channelId: string, threadId: string) => Effect.Effect<void>;
  }
>()("t3/duet/Channels/DuetChannels") {}

// Titles and purposes travel inside a `[Kênh …]` prefix, so brackets would end it early.
const clean = (text: string, max: number) =>
  text
    .replace(/[[\]·]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const projects = yield* ProjectService.ProjectService;
  const random = yield* SecureRandom.SecureRandom;

  const dir = path.join(config.baseDir, "duet");
  yield* fileSystem.makeDirectory(dir, { recursive: true });
  const file = path.join(dir, "channels.json");
  const homeRoot = path.join(config.baseDir, "duet-home");

  const loaded = yield* fileSystem.readFileString(file).pipe(
    Effect.flatMap(decodeState),
    Effect.orElseSucceed((): ChannelsState => ({ channels: [], hiddenProjects: [] })),
  );
  const state = yield* Ref.make<ChannelsState>(loaded);
  const persist = Ref.get(state).pipe(
    Effect.flatMap(encodeState),
    Effect.flatMap((text) => fileSystem.writeFileString(file, text)),
    Effect.catchCause((cause) => Effect.logWarning("saving openduet channels failed", { cause })),
  );

  const projectChoices = projects.listShells().pipe(
    Effect.map((shells) =>
      shells
        .filter((shell) => shell.archivedAt == null && shell.workspaceRoot !== homeRoot)
        .map((shell) => ({ id: shell.id, title: shell.title, workspaceRoot: shell.workspaceRoot })),
    ),
    Effect.orElseSucceed((): ReadonlyArray<DuetProjectChoice> => []),
  );

  const list = Effect.gen(function* () {
    const current = yield* Ref.get(state);
    return {
      channels: current.channels,
      hiddenProjects: current.hiddenProjects,
      doneTodos: current.doneTodos ?? [],
      todoTap: current.todoTap ?? null,
      projects: yield* projectChoices,
    };
  });

  const save = Effect.fn("DuetChannels.save")(function* (input: typeof SaveChannelInput.Type) {
    const title = clean(input.title, 60);
    if (title === "") return null;
    if (input.projectId !== null) {
      const known = (yield* projectChoices).some((choice) => choice.id === input.projectId);
      if (!known) return null;
    }
    const current = yield* Ref.get(state);
    const existing = current.channels.find((channel) => channel.id === input.id);
    // A second channel on the same folder gets its own id instead of overwriting the first.
    const id =
      existing?.id ??
      (input.id !== undefined && input.id === `project:${input.projectId}`
        ? input.id
        : input.projectId !== null &&
            !current.channels.some((other) => other.id === `project:${input.projectId}`)
          ? `project:${input.projectId}`
          : `topic:${yield* random.uuidV4()}`);
    const channel: DuetChannel = {
      id,
      projectId: input.projectId,
      title,
      icon: /^[a-z]{1,16}:(?:[a-z]{1,16}|#[0-9a-f]{6})$/.test(input.icon) ? input.icon : "",
      purpose: clean(input.purpose, 400),
      aliases:
        existing === undefined
          ? []
          : [...new Set([...existing.aliases, existing.title])].filter((alias) => alias !== title),
      createdAt: existing?.createdAt ?? DateTime.formatIso(yield* DateTime.now),
    };
    yield* Ref.set(state, {
      ...current,
      channels: [...current.channels.filter((other) => other.id !== id), channel],
      hiddenProjects: current.hiddenProjects.filter((projectId) => projectId !== input.projectId),
    });
    yield* persist;
    return channel;
  });

  const remove = Effect.fn("DuetChannels.remove")(function* (input: {
    readonly id: string;
    readonly projectId: string | null;
  }) {
    yield* Ref.update(state, (current) => ({
      ...current,
      channels: current.channels.filter((existing) => existing.id !== input.id),
      hiddenProjects:
        input.projectId === null || current.hiddenProjects.includes(input.projectId)
          ? current.hiddenProjects
          : [...current.hiddenProjects, input.projectId],
    }));
    yield* persist;
  });

  // Only the newest ids matter: old reports scroll out of the conversation the app reads.
  const setTodoDone = Effect.fn("DuetChannels.setTodoDone")(function* (input: {
    readonly id: string;
    readonly done: boolean;
  }) {
    yield* Ref.update(state, (current) => {
      const rest = (current.doneTodos ?? []).filter((id) => id !== input.id);
      return { ...current, doneTodos: input.done ? [...rest, input.id].slice(-500) : rest };
    });
    yield* persist;
  });

  const setTodoTap = Effect.fn("DuetChannels.setTodoTap")(function* (todoTap: "send" | "fill") {
    yield* Ref.update(state, (current) => ({ ...current, todoTap }));
    yield* persist;
  });

  const sessionOf = (channelId: string) =>
    Ref.get(state).pipe(Effect.map((current) => current.sessions?.[channelId]));
  const setSession = Effect.fn("DuetChannels.setSession")(function* (
    channelId: string,
    threadId: string,
  ) {
    yield* Ref.update(state, (current) => ({
      ...current,
      sessions: { ...current.sessions, [channelId]: threadId },
    }));
    yield* persist;
  });

  return {
    list,
    save,
    remove,
    setTodoDone,
    setTodoTap,
    sessionOf,
    setSession,
  } satisfies DuetChannels["Service"];
});

export const layer = Layer.effect(DuetChannels, make);
