import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadAppWalkConfig } from "../src/config";
import { detectRepositoryMetadata } from "../src/analysis/repo-detector";
import { createBuildContext } from "../src/build/build-manager";
import { scanProjectGraph } from "../src/analysis/project-scanner";
import { createLogger } from "../src/utils/logger";
import { buildManifestBundle } from "../src/export/manifest-builder";
import { generatePresentations } from "../src/presentations/presentation-generator";

const workspaceRoot = path.resolve(__dirname, "../../..");
const fixtureRoot = path.join(workspaceRoot, "fixtures/demo-app");

describe("project scanner", () => {
  it("discovers screens, flows, and transitions with stable ids", async () => {
    const config = await loadAppWalkConfig({
      cwd: workspaceRoot,
      targetRoot: fixtureRoot
    });
    const repoMetadata = await detectRepositoryMetadata(config);
    const context = await createBuildContext(config, {
      cwd: workspaceRoot,
      buildId: "build_test_scan",
      repoMetadata
    });

    const graph = await scanProjectGraph(context, createLogger(false));
    expect(Object.keys(graph.screens).sort()).toEqual([
      "screen.auth.login",
      "screen.dashboard",
      "screen.home",
      "screen.settings"
    ]);
    expect(graph.transitions["transition.dashboard.settings.1"]?.toScreenId).toBe("screen.settings");
    expect(graph.flows["flow.home"]?.orderedScreenIds).toEqual(["screen.home"]);
  });

  it("filters presentation assets and narrations by variant", async () => {
    const config = await loadAppWalkConfig({
      cwd: workspaceRoot,
      targetRoot: fixtureRoot
    });
    const repoMetadata = await detectRepositoryMetadata(config);
    const context = await createBuildContext(config, {
      cwd: workspaceRoot,
      buildId: "build_test_presentations",
      repoMetadata
    });

    const bundle = buildManifestBundle({
      context,
      screens: {
        "screen.home": {
          id: "screen.home",
          route: "/",
          componentPath: "app/index.tsx",
          title: "Home",
          platformSupport: ["web"],
          stateIds: [],
          actionIds: [],
          transitionIds: [],
          deepLinks: [],
          dialogIds: [],
          bottomSheetIds: [],
          formIds: [],
          validationSchemas: [],
          ctaLabels: [],
          status: "local-only",
          detectedFrom: "fixture",
          sourceHash: "hash"
        }
      },
      states: {},
      actions: {},
      transitions: {},
      flows: {
        "flow.home": {
          id: "flow.home",
          name: "home",
          orderedScreenIds: ["screen.home"],
          transitionIds: [],
          narrationVariants: ["qa", "demo", "onboarding"],
          status: "local-only"
        }
      },
      assets: {
        "asset.audio.demo.screen.home": {
          id: "asset.audio.demo.screen.home",
          buildId: context.build.id,
          projectId: context.project.id,
          kind: "audio",
          hash: "demo-audio",
          localPath: "audio-demo.aiff",
          metadata: {
            screenId: "screen.home",
            variant: "demo",
            resolution: "audio",
            platform: "web",
            timestamp: context.build.timestamp
          },
          status: "local-only"
        },
        "asset.audio.qa.screen.home": {
          id: "asset.audio.qa.screen.home",
          buildId: context.build.id,
          projectId: context.project.id,
          kind: "audio",
          hash: "qa-audio",
          localPath: "audio-qa.aiff",
          metadata: {
            screenId: "screen.home",
            variant: "qa",
            resolution: "audio",
            platform: "web",
            timestamp: context.build.timestamp
          },
          status: "local-only"
        }
      },
      narrations: {
        "narration.demo.screen.home": {
          id: "narration.demo.screen.home",
          buildId: context.build.id,
          screenId: "screen.home",
          variant: "demo",
          provider: "template",
          text: "demo",
          status: "local-only"
        },
        "narration.qa.screen.home": {
          id: "narration.qa.screen.home",
          buildId: context.build.id,
          screenId: "screen.home",
          variant: "qa",
          provider: "template",
          text: "qa",
          status: "local-only"
        }
      }
    });

    const presentations = generatePresentations({
      buildId: context.build.id,
      projectId: context.project.id,
      screens: bundle.screens,
      flows: bundle.flows,
      narrations: bundle.narrations,
      assets: bundle.assets
    });

    expect(presentations.demo.assetIds).toContain("asset.audio.demo.screen.home");
    expect(presentations.demo.assetIds).not.toContain("asset.audio.qa.screen.home");
    expect(presentations.demo.narrationIds).toEqual(["narration.demo.screen.home"]);
  });
});
