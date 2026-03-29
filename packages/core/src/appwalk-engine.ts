import { buildManifestBundle } from "./export/manifest-builder";
import { createBuildContext, persistProjectAndBuild } from "./build/build-manager";
import { loadAppWalkConfig, saveFirebaseConnection } from "./config";
import type { AppWalkBuildContext } from "./context";
import { detectRepositoryMetadata } from "./analysis/repo-detector";
import { scanProjectGraph } from "./analysis/project-scanner";
import type {
  AppWalkConfig,
  BuildRecord,
  FirebaseConnectionStatus,
  FirebaseConfig,
  ManifestBundle
} from "./schemas";
import { renderStoryboard } from "./render/storyboard-renderer";
import { LocalOutputStore } from "./store/local-store";
import { captureBundleAssets } from "./capture/capture-service";
import { generateNarrations } from "./narration/narration-service";
import type { Logger } from "./utils/logger";
import { createLogger } from "./utils/logger";
import { exists } from "./utils/fs";
import { getFirebaseConnectionStatus, initializeFirebaseProject, pullFirebaseBundle, uploadBundleToFirebase } from "./firebase/firebase-service";
import { firebaseLogin } from "./firebase/firebase-cli";

export interface EngineOptions {
  cwd?: string;
  targetRoot?: string;
  configPath?: string;
  buildId?: string;
  debug?: boolean;
}

interface PreparedEngine {
  context: AppWalkBuildContext;
  logger: Logger;
  store: LocalOutputStore;
}

async function prepareEngine(options: EngineOptions = {}): Promise<PreparedEngine> {
  const logger = createLogger(options.debug);
  const config = await loadAppWalkConfig({
    cwd: options.cwd,
    explicitConfigPath: options.configPath,
    targetRoot: options.targetRoot
  });
  const repoMetadata = await detectRepositoryMetadata(config);
  const context = await createBuildContext(config, {
    cwd: options.cwd,
    buildId: options.buildId,
    repoMetadata
  });
  return {
    context,
    logger,
    store: new LocalOutputStore(context)
  };
}

async function loadOrScanBundle(prepared: PreparedEngine): Promise<ManifestBundle> {
  const existing = await prepared.store.loadManifestBundle();
  if (existing) {
    return existing;
  }

  return await scanWalkthrough({
    cwd: prepared.context.cwd,
    targetRoot: prepared.context.targetRoot,
    configPath: undefined,
    buildId: prepared.context.build.id
  });
}

export async function scanWalkthrough(options: EngineOptions = {}): Promise<ManifestBundle> {
  const prepared = await prepareEngine(options);
  const { context, logger, store } = prepared;
  const graph = await scanProjectGraph(context, logger);
  const localStatus = context.config.mode === "local-only" ? "local-only" : "pending";
  Object.values(graph.screens).forEach((screen) => {
    screen.status = localStatus;
  });
  Object.values(graph.states).forEach((state) => {
    state.status = localStatus;
  });
  Object.values(graph.actions).forEach((action) => {
    action.status = localStatus;
  });
  Object.values(graph.transitions).forEach((transition) => {
    transition.status = localStatus;
  });
  Object.values(graph.flows).forEach((flow) => {
    flow.status = localStatus;
  });

  context.build.captureStatus = localStatus;
  context.build.narrationStatus = localStatus;
  context.build.assetStatus = localStatus;
  await persistProjectAndBuild(context);

  const bundle = buildManifestBundle({
    context,
    ...graph,
    build: context.build
  });

  await store.saveManifestBundle(bundle);
  await store.publishLatest(bundle);
  await renderStoryboard(context, bundle);
  await store.writeSyncStatus({
    buildId: bundle.build.id,
    projectId: bundle.project.id,
    status: localStatus,
    message:
      context.config.mode === "local-only"
        ? "Bundle generated in local-only mode."
        : "Bundle generated locally and pending Firebase sync.",
    timestamp: bundle.build.timestamp
  });
  return bundle;
}

export async function renderWalkthrough(options: EngineOptions = {}): Promise<ManifestBundle> {
  const prepared = await prepareEngine(options);
  const bundle = await loadOrScanBundle(prepared);
  await renderStoryboard(prepared.context, bundle);
  await prepared.store.publishLatest(bundle);
  return bundle;
}

export async function captureWalkthrough(options: EngineOptions = {}): Promise<ManifestBundle> {
  const prepared = await prepareEngine(options);
  const baseBundle = await loadOrScanBundle(prepared);
  await renderStoryboard(prepared.context, baseBundle);
  const assets = await captureBundleAssets(prepared.context, baseBundle, prepared.logger);
  const status: BuildRecord["captureStatus"] =
    prepared.context.config.mode === "local-only" ? "local-only" : "pending";
  const build: BuildRecord = {
    ...baseBundle.build,
    captureStatus: status,
    assetStatus: status
  };
  const bundle = buildManifestBundle({
    context: prepared.context,
    build,
    screens: baseBundle.screens,
    states: baseBundle.states,
    actions: baseBundle.actions,
    transitions: baseBundle.transitions,
    flows: baseBundle.flows,
    narrations: baseBundle.narrations,
    assets,
    presentations: baseBundle.presentations
  });

  await prepared.store.saveManifestBundle(bundle);
  await prepared.store.publishLatest(bundle);
  return bundle;
}

export async function narrateWalkthrough(options: EngineOptions = {}): Promise<ManifestBundle> {
  const prepared = await prepareEngine(options);
  const baseBundle = await loadOrScanBundle(prepared);
  const { narrations, assets } = await generateNarrations(prepared.context, baseBundle, prepared.logger);
  const status: BuildRecord["narrationStatus"] =
    prepared.context.config.mode === "local-only" ? "local-only" : "pending";
  const build: BuildRecord = {
    ...baseBundle.build,
    narrationStatus: status,
    assetStatus: Object.keys(assets).length > 0 ? status : baseBundle.build.assetStatus
  };
  const bundle = buildManifestBundle({
    context: prepared.context,
    build,
    screens: baseBundle.screens,
    states: baseBundle.states,
    actions: baseBundle.actions,
    transitions: baseBundle.transitions,
    flows: baseBundle.flows,
    narrations,
    assets,
    presentations: baseBundle.presentations
  });
  await prepared.store.saveManifestBundle(bundle);
  await prepared.store.publishLatest(bundle);
  return bundle;
}

export async function exportWalkthrough(options: EngineOptions = {}): Promise<ManifestBundle> {
  const prepared = await prepareEngine(options);
  const bundle = await loadOrScanBundle(prepared);
  const nextBundle = buildManifestBundle({
    context: prepared.context,
    build: bundle.build,
    screens: bundle.screens,
    states: bundle.states,
    actions: bundle.actions,
    transitions: bundle.transitions,
    flows: bundle.flows,
    assets: bundle.assets,
    narrations: bundle.narrations
  });
  await prepared.store.saveManifestBundle(nextBundle);
  await prepared.store.publishLatest(nextBundle);
  await renderStoryboard(prepared.context, nextBundle);
  return nextBundle;
}

export async function doctorWalkthrough(options: EngineOptions = {}): Promise<{
  config: AppWalkConfig;
  firebase: FirebaseConnectionStatus;
  checks: Array<{ name: string; ok: boolean; detail: string }>;
}> {
  const config = await loadAppWalkConfig({
    cwd: options.cwd,
    explicitConfigPath: options.configPath,
    targetRoot: options.targetRoot
  });
  const firebase = await getFirebaseConnectionStatus(config);
  const checks = [
    {
      name: "outputDir",
      ok: await exists(config.outputDir),
      detail: config.outputDir
    },
    {
      name: "projectRoot",
      ok: await exists(config.targets.projectRoot),
      detail: config.targets.projectRoot
    },
    {
      name: "firebase",
      ok: firebase.connected || config.mode === "local-only",
      detail: firebase.details.join("; ")
    }
  ];
  return { config, firebase, checks };
}

export async function firebaseInit(options: EngineOptions = {}): Promise<string> {
  const config = await loadAppWalkConfig({
    cwd: options.cwd,
    explicitConfigPath: options.configPath,
    targetRoot: options.targetRoot
  });
  return await initializeFirebaseProject(config, pathOrUndefined(options.cwd) ?? process.cwd());
}

function pathOrUndefined(value?: string): string | undefined {
  return value ? value : undefined;
}

export async function firebaseConnect(
  firebaseConfig: FirebaseConfig,
  options: EngineOptions = {}
): Promise<string> {
  const cwd = pathOrUndefined(options.cwd) ?? process.cwd();
  return await saveFirebaseConnection(cwd, firebaseConfig);
}

export async function firebaseStatus(options: EngineOptions = {}): Promise<FirebaseConnectionStatus> {
  const config = await loadAppWalkConfig({
    cwd: options.cwd,
    explicitConfigPath: options.configPath,
    targetRoot: options.targetRoot
  });
  return await getFirebaseConnectionStatus(config);
}

export async function firebaseUpload(options: EngineOptions = {}): Promise<ManifestBundle> {
  const prepared = await prepareEngine(options);
  const bundle = await loadOrScanBundle(prepared);
  const uploaded = await uploadBundleToFirebase(prepared.context, bundle, prepared.logger);
  await prepared.store.saveManifestBundle(uploaded);
  await prepared.store.publishLatest(uploaded);
  await prepared.store.writeSyncStatus({
    buildId: uploaded.build.id,
    projectId: uploaded.project.id,
    status: "synced",
    message: "Firebase upload completed.",
    timestamp: uploaded.build.timestamp
  });
  return uploaded;
}

export async function firebasePull(options: EngineOptions = {}): Promise<ManifestBundle> {
  const prepared = await prepareEngine(options);
  const bundle = await pullFirebaseBundle(prepared.context, prepared.logger);
  await prepared.store.saveManifestBundle(bundle);
  await prepared.store.publishLatest(bundle);
  await renderStoryboard(prepared.context, bundle);
  return bundle;
}

export async function firebaseLoginCommand(): Promise<number> {
  return await firebaseLogin();
}
