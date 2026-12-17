// Everything openduet adds to the server, so server.ts carries two lines for it.
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ProjectionStoreV2 from "../orchestration-v2/ProjectionStore.ts";
import * as AgentWork from "./AgentWork.ts";
import * as Channels from "./Channels.ts";
import * as Conductor from "./Conductor.ts";
import * as Heartbeat from "./Heartbeat.ts";
import * as Push from "./Push.ts";

export { routes } from "./http.ts";

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    yield* Effect.forkScoped(Conductor.start);
    yield* (yield* Heartbeat.DuetHeartbeat).start();
    yield* (yield* AgentWork.DuetAgentWork).start();
  }),
).pipe(
  Layer.provideMerge(Heartbeat.layer),
  Layer.provideMerge(AgentWork.layer),
  Layer.provideMerge(Channels.layer),
  Layer.provideMerge(Push.layer),
  Layer.provide(ProjectionStoreV2.layer),
);
