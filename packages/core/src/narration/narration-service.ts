import path from "node:path";
import type { AppWalkBuildContext } from "../context";
import { DEFAULT_VARIANTS } from "../constants";
import type { AssetRecord, ManifestBundle, NarrationProviderName, NarrationRecord } from "../schemas";
import { hashFile } from "../utils/hash";
import { stableId } from "../utils/ids";
import type { Logger } from "../utils/logger";
import { exists } from "../utils/fs";
import { runCommand } from "../utils/process";

function desiredLocalStatus(context: AppWalkBuildContext): "local-only" | "pending" {
  return context.config.mode === "local-only" ? "local-only" : "pending";
}

function variantDirective(variant: string): string {
  switch (variant) {
    case "qa":
      return "Call out validation, branching, and edge-case controls.";
    case "demo":
      return "Keep the narration concise and outcome-oriented for stakeholder demos.";
    case "onboarding":
      return "Explain the purpose of the screen and the next likely action for a new user.";
    default:
      return "Explain the screen clearly.";
  }
}

function renderScreenNarration(bundle: ManifestBundle, screenId: string, variant: string): string {
  const screen = bundle.screens[screenId];
  const flow = Object.values(bundle.flows).find((candidate) => candidate.orderedScreenIds.includes(screenId));
  const transitions = screen.transitionIds
    .map((transitionId) => bundle.transitions[transitionId])
    .filter(Boolean)
    .map((transition) => {
      if (transition.toScreenId) {
        return bundle.screens[transition.toScreenId]?.title ?? transition.routeTarget ?? transition.id;
      }
      return transition.routeTarget ?? transition.id;
    });

  const actions = screen.actionIds
    .map((actionId) => bundle.actions[actionId]?.label)
    .filter(Boolean)
    .join(", ");

  return [
    `${screen.title} is available at route ${screen.route}.`,
    flow ? `It belongs to the ${flow.name} flow.` : undefined,
    screen.formIds.length > 0 ? `Detected form states: ${screen.formIds.map((id) => bundle.states[id]?.name ?? id).join(", ")}.` : undefined,
    actions ? `Primary actions include ${actions}.` : "No primary CTA labels were detected in static analysis.",
    transitions.length > 0 ? `Likely next transitions lead to ${transitions.join(", ")}.` : "No outbound navigation transition was detected.",
    screen.validationSchemas.length > 0
      ? `Validation schemas referenced: ${screen.validationSchemas.join(", ")}.`
      : undefined,
    variantDirective(variant)
  ]
    .filter(Boolean)
    .join(" ");
}

function renderFlowNarration(bundle: ManifestBundle, flowId: string, variant: string): string {
  const flow = bundle.flows[flowId];
  const titles = flow.orderedScreenIds.map((screenId) => bundle.screens[screenId]?.title ?? screenId);
  return [
    `${flow.name} flow covers ${titles.join(", ")}.`,
    `There are ${flow.transitionIds.length} transitions mapped across ${flow.orderedScreenIds.length} screens.`,
    variantDirective(variant)
  ].join(" ");
}

async function synthesizeWithSystemSay(
  text: string,
  outputPath: string,
  voice: string,
  ffmpegPath: string,
  requestedFormat: "aiff" | "wav" | "mp3"
): Promise<boolean> {
  const aiffPath = requestedFormat === "aiff" ? outputPath : `${outputPath}.aiff`;
  const sayResult = await runCommand("say", ["-v", voice, "-o", aiffPath, text]);
  if (sayResult.code !== 0) {
    return false;
  }

  if (requestedFormat === "aiff") {
    return true;
  }

  const convertResult = await runCommand(ffmpegPath, [
    "-y",
    "-i",
    aiffPath,
    outputPath
  ]);

  return convertResult.code === 0 && (await exists(outputPath));
}

async function synthesizeWithCommand(
  command: string,
  text: string,
  outputPath: string
): Promise<boolean> {
  const result = await runCommand("sh", ["-lc", command], {
    env: {
      APPWALK_NARRATION_TEXT: text,
      APPWALK_NARRATION_OUTPUT: outputPath
    }
  });
  return result.code === 0 && (await exists(outputPath));
}

async function synthesizeAudio(
  context: AppWalkBuildContext,
  providerName: NarrationProviderName,
  text: string,
  outputPath: string
): Promise<NarrationProviderName> {
  if (providerName === "command" && context.config.narration.command) {
    const success = await synthesizeWithCommand(context.config.narration.command, text, outputPath);
    return success ? "command" : "template";
  }

  const sayBacked =
    process.platform === "darwin" &&
    (providerName === "system-say" || providerName === "template");
  if (sayBacked) {
    const success = await synthesizeWithSystemSay(
      text,
      outputPath,
      context.config.narration.voice,
      context.config.capture.ffmpegPath,
      context.config.narration.audioFormat
    );
    return success ? "system-say" : "template";
  }

  return "template";
}

export async function generateNarrations(
  context: AppWalkBuildContext,
  bundle: ManifestBundle,
  logger: Logger
): Promise<{ narrations: Record<string, NarrationRecord>; assets: Record<string, AssetRecord> }> {
  const narrations: Record<string, NarrationRecord> = { ...bundle.narrations };
  const assets: Record<string, AssetRecord> = { ...bundle.assets };
  const extension = context.config.narration.audioFormat;

  for (const variant of DEFAULT_VARIANTS) {
    for (const screen of Object.values(bundle.screens).sort((left, right) => left.route.localeCompare(right.route))) {
      const narrationId = stableId("narration", variant, screen.id);
      const text = renderScreenNarration(bundle, screen.id, variant);
      const audioAssetId = stableId("asset", "audio", variant, screen.id);
      const audioPath = path.join(context.buildRoot, "audio", `${audioAssetId}.${extension}`);
      const providerUsed = await synthesizeAudio(
        context,
        context.config.narration.provider,
        text,
        audioPath
      );

      let audioRecordId: string | undefined;
      if (providerUsed !== "template") {
        audioRecordId = audioAssetId;
        assets[audioAssetId] = {
          id: audioAssetId,
          buildId: bundle.build.id,
          projectId: bundle.project.id,
          kind: "audio",
          hash: await hashFile(audioPath),
          localPath: audioPath,
          metadata: {
            screenId: screen.id,
            variant,
            resolution: "audio",
            platform: "web",
            timestamp: bundle.build.timestamp
          },
          status: desiredLocalStatus(context)
        };
      }

      narrations[narrationId] = {
        id: narrationId,
        buildId: bundle.build.id,
        screenId: screen.id,
        variant,
        provider: providerUsed,
        text,
        audioAssetId: audioRecordId,
        status: desiredLocalStatus(context)
      };
    }

    for (const flow of Object.values(bundle.flows).sort((left, right) => left.id.localeCompare(right.id))) {
      const narrationId = stableId("narration", variant, flow.id);
      const text = renderFlowNarration(bundle, flow.id, variant);
      narrations[narrationId] = {
        id: narrationId,
        buildId: bundle.build.id,
        flowId: flow.id,
        variant,
        provider: context.config.narration.provider,
        text,
        status: desiredLocalStatus(context)
      };
    }
  }

  logger.info("Narration generation completed", {
    narrations: Object.keys(narrations).length,
    audioAssets: Object.values(assets).filter((asset) => asset.kind === "audio").length
  });

  return { narrations, assets };
}
