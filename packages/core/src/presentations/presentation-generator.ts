import { DEFAULT_VARIANTS } from "../constants";
import type {
  FlowRecord,
  NarrationRecord,
  PresentationRecord,
  ScreenRecord,
  AssetRecord
} from "../schemas";
import { stableId } from "../utils/ids";
import { timestamp } from "../utils/time";

interface PresentationInput {
  buildId: string;
  projectId: string;
  screens: Record<string, ScreenRecord>;
  flows: Record<string, FlowRecord>;
  narrations: Record<string, NarrationRecord>;
  assets: Record<string, AssetRecord>;
}

function sortScreens(screens: Record<string, ScreenRecord>): string[] {
  return Object.values(screens)
    .sort((left, right) => left.route.localeCompare(right.route))
    .map((screen) => screen.id);
}

function sortFlows(flows: Record<string, FlowRecord>): string[] {
  return Object.values(flows)
    .sort((left, right) => left.name.localeCompare(right.name))
    .map((flow) => flow.id);
}

export function generatePresentations(input: PresentationInput): Record<string, PresentationRecord> {
  const allScreenIds = sortScreens(input.screens);
  const allFlowIds = sortFlows(input.flows);
  const allAssetIds = Object.values(input.assets)
    .sort((left, right) => left.id.localeCompare(right.id))
    .map((asset) => asset.id);

  return Object.fromEntries(
    DEFAULT_VARIANTS.map((variant) => {
      const narrationIds = Object.values(input.narrations)
        .filter((narration) => narration.variant === variant)
        .map((narration) => narration.id)
        .sort();

      const screenIds =
        variant === "onboarding"
          ? allScreenIds.slice(0, Math.min(5, allScreenIds.length))
          : variant === "demo"
            ? allScreenIds.filter((screenId) => !/auth|settings/i.test(screenId)).slice(0, Math.max(1, Math.min(6, allScreenIds.length)))
            : allScreenIds;

      const flowIds =
        variant === "qa"
          ? allFlowIds
          : allFlowIds.filter((flowId) => screenIds.some((screenId) => input.flows[flowId]?.orderedScreenIds.includes(screenId)));

      const filteredNarrationIds = narrationIds.filter((narrationId) => {
        const narration = input.narrations[narrationId];
        if (narration.screenId) {
          return screenIds.includes(narration.screenId);
        }
        if (narration.flowId) {
          return flowIds.includes(narration.flowId);
        }
        return true;
      });

      const presentation: PresentationRecord = {
        id: stableId("presentation", variant),
        buildId: input.buildId,
        projectId: input.projectId,
        variant,
        screenIds,
        flowIds,
        narrationIds: filteredNarrationIds,
        assetIds: allAssetIds.filter((assetId) => {
          const asset = input.assets[assetId];
          const variantMatches = asset.metadata.variant === "default" || asset.metadata.variant === variant;
          if (!variantMatches) {
            return false;
          }
          if (asset.metadata.screenId) {
            return screenIds.includes(asset.metadata.screenId);
          }
          if (asset.metadata.flowId) {
            return flowIds.includes(asset.metadata.flowId);
          }
          return true;
        }),
        generatedAt: timestamp()
      };

      return [variant, presentation];
    })
  );
}
