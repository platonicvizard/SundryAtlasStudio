import path from "node:path";
import { DEFAULT_BUILDS_DIR, DEFAULT_OUTPUT_DIR } from "./constants";
import type { AppWalkConfig, BuildRecord, WalkthroughProject } from "./schemas";
import { ensureDirectory } from "./utils/fs";

export interface AppWalkBuildContext {
  config: AppWalkConfig;
  cwd: string;
  targetRoot: string;
  outputRoot: string;
  buildsRoot: string;
  buildRoot: string;
  project: WalkthroughProject;
  build: BuildRecord;
}

export async function ensureBuildLayout(context: AppWalkBuildContext): Promise<void> {
  await Promise.all([
    ensureDirectory(context.outputRoot),
    ensureDirectory(context.buildsRoot),
    ensureDirectory(context.buildRoot),
    ensureDirectory(path.join(context.buildRoot, "screens")),
    ensureDirectory(path.join(context.buildRoot, "audio")),
    ensureDirectory(path.join(context.buildRoot, "clips")),
    ensureDirectory(path.join(context.buildRoot, "thumbnails")),
    ensureDirectory(path.join(context.buildRoot, "storyboard")),
    ensureDirectory(path.join(context.buildRoot, "presentations"))
  ]);
}

export function buildOutputPaths(cwd: string, config: AppWalkConfig, buildId: string): {
  outputRoot: string;
  buildsRoot: string;
  buildRoot: string;
} {
  const outputRoot = path.resolve(cwd, config.outputDir || DEFAULT_OUTPUT_DIR);
  const buildsRoot = path.resolve(cwd, DEFAULT_BUILDS_DIR);
  const buildRoot = path.join(buildsRoot, buildId);

  return {
    outputRoot,
    buildsRoot,
    buildRoot
  };
}
