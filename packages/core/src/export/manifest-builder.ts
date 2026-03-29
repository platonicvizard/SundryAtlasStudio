import type { AppWalkBuildContext } from "../context";
import type {
  ActionRecord,
  AppMap,
  AssetRecord,
  BuildRecord,
  FlowRecord,
  ManifestBundle,
  NarrationRecord,
  PresentationRecord,
  ScreenRecord,
  StateRecord,
  TransitionRecord
} from "../schemas";
import { generatePresentations } from "../presentations/presentation-generator";

interface BuildManifestInput {
  context: AppWalkBuildContext;
  screens: Record<string, ScreenRecord>;
  states: Record<string, StateRecord>;
  actions: Record<string, ActionRecord>;
  transitions: Record<string, TransitionRecord>;
  flows: Record<string, FlowRecord>;
  assets?: Record<string, AssetRecord>;
  narrations?: Record<string, NarrationRecord>;
  presentations?: Record<string, PresentationRecord>;
  build?: BuildRecord;
}

function createAppMap(
  context: AppWalkBuildContext,
  build: BuildRecord,
  input: Omit<BuildManifestInput, "context" | "build">
): AppMap {
  return {
    project: context.project,
    build,
    summary: {
      screenCount: Object.keys(input.screens).length,
      stateCount: Object.keys(input.states).length,
      actionCount: Object.keys(input.actions).length,
      transitionCount: Object.keys(input.transitions).length,
      flowCount: Object.keys(input.flows).length,
      assetCount: Object.keys(input.assets ?? {}).length,
      narrationCount: Object.keys(input.narrations ?? {}).length
    },
    screenIds: Object.keys(input.screens).sort(),
    stateIds: Object.keys(input.states).sort(),
    actionIds: Object.keys(input.actions).sort(),
    transitionIds: Object.keys(input.transitions).sort(),
    flowIds: Object.keys(input.flows).sort(),
    assetIds: Object.keys(input.assets ?? {}).sort(),
    narrationIds: Object.keys(input.narrations ?? {}).sort()
  };
}

export function buildManifestBundle(input: BuildManifestInput): ManifestBundle {
  const assets = input.assets ?? {};
  const narrations = input.narrations ?? {};
  const presentations =
    input.presentations ??
    generatePresentations({
      buildId: input.context.build.id,
      projectId: input.context.project.id,
      screens: input.screens,
      flows: input.flows,
      narrations,
      assets
    });

  const build = input.build ?? input.context.build;

  return {
    project: input.context.project,
    build,
    appMap: createAppMap(input.context, build, {
      screens: input.screens,
      states: input.states,
      actions: input.actions,
      transitions: input.transitions,
      flows: input.flows,
      assets,
      narrations,
      presentations
    }),
    screens: input.screens,
    states: input.states,
    actions: input.actions,
    transitions: input.transitions,
    flows: input.flows,
    assets,
    narrations,
    presentations
  };
}
