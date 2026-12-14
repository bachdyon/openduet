import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

export const DUET_PATH_PREFIX = "/duet";

export const isDuetPath = (pathname: string) =>
  pathname === DUET_PATH_PREFIX || pathname.startsWith(`${DUET_PATH_PREFIX}/`);

/** The built PWA (apps/duet/dist). It is served built in dev too: the web dev server owns HMR. */
export const resolveDuetStaticDir = Effect.fn("DuetStatic.resolveDir")(function* () {
  const path = yield* Path.Path;
  const fileSystem = yield* FileSystem.FileSystem;
  const dir = path.resolve(import.meta.dirname, "../../../duet/dist");
  const built = yield* fileSystem
    .exists(path.join(dir, "index.html"))
    .pipe(Effect.orElseSucceed(() => false));
  return built ? dir : undefined;
});
