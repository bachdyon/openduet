// Channels the user added or removed. Project channels also appear on their own once a sub-session
// runs there; this file only records the user's choices on top of that.
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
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
  createdAt: Schema.String,
});
export type DuetChannel = typeof DuetChannel.Type;

const ChannelsJson = Schema.Struct({
  channels: Schema.Array(DuetChannel),
  /** Projects whose automatic channel the user removed. */
  hiddenProjects: Schema.Array(Schema.String),
});
type ChannelsState = typeof ChannelsJson.Type;

const encodeState = Schema.encodeEffect(Schema.fromJsonString(ChannelsJson));
const decodeState = Schema.decodeEffect(Schema.fromJsonString(ChannelsJson));

export const AddChannelInput = Schema.Union([
  Schema.Struct({ projectId: Schema.String.check(Schema.isNonEmpty()) }),
  Schema.Struct({ title: Schema.String.check(Schema.isNonEmpty()) }),
]);

export interface DuetProjectChoice {
  readonly id: string;
  readonly title: string;
}

export class DuetChannels extends Context.Service<
  DuetChannels,
  {
    readonly list: Effect.Effect<{
      readonly channels: ReadonlyArray<DuetChannel>;
      readonly hiddenProjects: ReadonlyArray<string>;
      readonly projects: ReadonlyArray<DuetProjectChoice>;
    }>;
    readonly add: (input: typeof AddChannelInput.Type) => Effect.Effect<DuetChannel | null>;
    readonly remove: (input: {
      readonly id: string;
      readonly projectId: string | null;
    }) => Effect.Effect<void>;
  }
>()("t3/duet/Channels/DuetChannels") {}

// Topic names travel inside a `[Kênh …]` prefix, so brackets would end it early.
const cleanTitle = (title: string) =>
  title.replace(/[[\]]/g, "").replace(/\s+/g, " ").trim().slice(0, 60);

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const projects = yield* ProjectService.ProjectService;

  const dir = path.join(config.baseDir, "duet");
  yield* fileSystem.makeDirectory(dir, { recursive: true });
  const file = path.join(dir, "channels.json");
  const homeRoot = path.join(config.baseDir, "duet-home");

  const loaded = yield* fileSystem.readFileString(file).pipe(
    Effect.flatMap(decodeState),
    Effect.orElseSucceed((): ChannelsState => ({ channels: [], hiddenProjects: [] })),
  );
  const state = yield* Ref.make<ChannelsState>(loaded);
  const save = Ref.get(state).pipe(
    Effect.flatMap(encodeState),
    Effect.flatMap((text) => fileSystem.writeFileString(file, text)),
    Effect.catchCause((cause) => Effect.logWarning("saving openduet channels failed", { cause })),
  );

  const projectChoices = projects.listShells().pipe(
    Effect.map((shells) =>
      shells
        .filter((shell) => shell.archivedAt == null && shell.workspaceRoot !== homeRoot)
        .map((shell) => ({ id: shell.id, title: shell.title })),
    ),
    Effect.orElseSucceed((): ReadonlyArray<DuetProjectChoice> => []),
  );

  const list = Effect.gen(function* () {
    const current = yield* Ref.get(state);
    return { ...current, projects: yield* projectChoices };
  });

  const add = Effect.fn("DuetChannels.add")(function* (input: typeof AddChannelInput.Type) {
    const now = DateTime.formatIso(yield* DateTime.now);
    let channel: DuetChannel;
    if ("projectId" in input) {
      const project = (yield* projectChoices).find((choice) => choice.id === input.projectId);
      if (project === undefined) return null;
      channel = {
        id: `project:${project.id}`,
        projectId: project.id,
        title: project.title,
        createdAt: now,
      };
    } else {
      const title = cleanTitle(input.title);
      if (title === "") return null;
      channel = { id: `topic:${title.toLowerCase()}`, projectId: null, title, createdAt: now };
    }
    yield* Ref.update(state, (current) => ({
      channels: [...current.channels.filter((existing) => existing.id !== channel.id), channel],
      hiddenProjects: current.hiddenProjects.filter((id) => id !== channel.projectId),
    }));
    yield* save;
    return channel;
  });

  const remove = Effect.fn("DuetChannels.remove")(function* (input: {
    readonly id: string;
    readonly projectId: string | null;
  }) {
    yield* Ref.update(state, (current) => ({
      channels: current.channels.filter((existing) => existing.id !== input.id),
      hiddenProjects:
        input.projectId === null || current.hiddenProjects.includes(input.projectId)
          ? current.hiddenProjects
          : [...current.hiddenProjects, input.projectId],
    }));
    yield* save;
  });

  return { list, add, remove } satisfies DuetChannels["Service"];
});

export const layer = Layer.effect(DuetChannels, make);
