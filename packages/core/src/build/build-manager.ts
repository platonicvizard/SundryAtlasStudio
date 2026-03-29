import path from "node:path";
import { DEFAULT_VARIANTS } from "../constants";
import { buildOutputPaths, ensureBuildLayout, type AppWalkBuildContext } from "../context";
import type {
  AppWalkConfig,
  BuildRecord,
  RepoMetadata,
  WalkthroughProject
} from "../schemas";
import { buildIdFromDate } from "../utils/ids";
import { resolveGitCommit } from "../utils/git";
import { listDirectories, writeJsonFile } from "../utils/fs";
import { timestamp } from "../utils/time";

function environmentLabel(): string {
  return process.env.NODE_ENV || "development";
}

export interface CreateBuildContextOptions {
  cwd?: string;
  buildId?: string;
  repoMetadata: RepoMetadata;
}

export async function createBuildContext(
  config: AppWalkConfig,
  options: CreateBuildContextOptions
): Promise<AppWalkBuildContext> {
  const cwd = path.resolve(options.cwd ?? process.cwd());
  const targetRoot = path.resolve(config.targets.projectRoot);
  const buildId = options.buildId ?? buildIdFromDate();
  const paths = buildOutputPaths(cwd, config, buildId);
  const createdAt = timestamp();
  const updatedAt = timestamp();
  const gitCommit = await resolveGitCommit(targetRoot);

  const project: WalkthroughProject = {
    id: config.projectId!,
    name: config.projectName!,
    repoPath: targetRoot,
    framework: options.repoMetadata.framework,
    routingType: options.repoMetadata.routingType,
    createdAt,
    updatedAt,
    targets: config.targets.platforms,
    mode: config.mode
  };

  const build: BuildRecord = {
    id: buildId,
    projectId: project.id,
    timestamp: timestamp(),
    gitCommit,
    environment: environmentLabel(),
    platformTargets: config.capture.platforms,
    variantCoverage: [...DEFAULT_VARIANTS],
    captureStatus: "pending",
    narrationStatus: "pending",
    assetStatus: "pending",
    syncMode: config.mode,
    framework: options.repoMetadata.framework,
    routingType: options.repoMetadata.routingType,
    exportRoot: paths.outputRoot,
    buildRoot: paths.buildRoot
  };

  const context: AppWalkBuildContext = {
    config,
    cwd,
    targetRoot,
    outputRoot: paths.outputRoot,
    buildsRoot: paths.buildsRoot,
    buildRoot: paths.buildRoot,
    project,
    build
  };

  await ensureBuildLayout(context);
  await persistProjectAndBuild(context);
  return context;
}

export async function persistProjectAndBuild(context: AppWalkBuildContext): Promise<void> {
  await Promise.all([
    writeJsonFile(path.join(context.buildRoot, "project.json"), context.project),
    writeJsonFile(path.join(context.buildRoot, "build.json"), context.build)
  ]);
}

export async function listLocalBuildIds(cwd: string, outputDir = "output"): Promise<string[]> {
  const buildsRoot = path.resolve(cwd, outputDir, "..", "builds");
  return await listDirectories(buildsRoot);
}
