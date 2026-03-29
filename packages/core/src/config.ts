import path from "node:path";
import { config as loadEnv } from "dotenv";
import {
  APPWALK_CONFIG_NAMES,
  DEFAULT_FIREBASE_COLLECTIONS,
  DEFAULT_OUTPUT_DIR
} from "./constants";
import {
  type AppWalkConfig,
  AppWalkConfigSchema,
  type FirebaseConfig
} from "./schemas";
import { exists, readJsonFileIfExists, writeJsonFile } from "./utils/fs";

interface PartialConfig {
  [key: string]: unknown;
}

function mergeObjects<T extends Record<string, unknown>>(
  baseValue: T,
  overrideValue: Record<string, unknown> | undefined
): T {
  if (!overrideValue) {
    return { ...baseValue };
  }

  const result: Record<string, unknown> = { ...baseValue };
  for (const [key, value] of Object.entries(overrideValue)) {
    if (
      value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      result[key] &&
      typeof result[key] === "object" &&
      !Array.isArray(result[key])
    ) {
      result[key] = mergeObjects(
        result[key] as Record<string, unknown>,
        value as Record<string, unknown>
      );
      continue;
    }

    result[key] = value;
  }

  return result as T;
}

function envConfig(): PartialConfig {
  const firebase: Record<string, unknown> = {};
  if (process.env.APPWALK_FIREBASE_PROJECT_ID) {
    firebase.projectId = process.env.APPWALK_FIREBASE_PROJECT_ID;
  }
  if (process.env.APPWALK_FIREBASE_STORAGE_BUCKET) {
    firebase.storageBucket = process.env.APPWALK_FIREBASE_STORAGE_BUCKET;
  }
  if (process.env.APPWALK_FIREBASE_REGION) {
    firebase.region = process.env.APPWALK_FIREBASE_REGION;
  }
  if (process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    firebase.serviceAccountPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  }

  const config: PartialConfig = {};
  if (process.env.APPWALK_PROJECT_ID) {
    config.projectId = process.env.APPWALK_PROJECT_ID;
  }
  if (process.env.APPWALK_PROJECT_NAME) {
    config.projectName = process.env.APPWALK_PROJECT_NAME;
  }
  if (process.env.APPWALK_MODE) {
    config.mode = process.env.APPWALK_MODE;
  }
  if (process.env.APPWALK_OUTPUT_DIR) {
    config.outputDir = process.env.APPWALK_OUTPUT_DIR;
  }
  if (Object.keys(firebase).length > 0) {
    config.firebase = firebase;
  }

  return config;
}

function titleCase(value: string): string {
  return value
    .split(/[-_.\s]+/)
    .filter(Boolean)
    .map((segment) => `${segment.slice(0, 1).toUpperCase()}${segment.slice(1)}`)
    .join(" ");
}

async function detectConfigFile(rootPath: string): Promise<string | undefined> {
  for (const fileName of APPWALK_CONFIG_NAMES) {
    const filePath = path.join(rootPath, fileName);
    if (await exists(filePath)) {
      return filePath;
    }
  }

  return undefined;
}

async function detectFirebaseFiles(rootPath: string): Promise<PartialConfig> {
  const firebaseJson = await readJsonFileIfExists<Record<string, unknown>>(
    path.join(rootPath, "firebase.json")
  );
  const firebaserc = await readJsonFileIfExists<{
    projects?: { default?: string };
  }>(path.join(rootPath, ".firebaserc"));
  const connectionFile = path.join(rootPath, ".appwalk", "firebase.connection.json");
  const manualConnection = await readJsonFileIfExists<Record<string, unknown>>(connectionFile);

  const firebase: Record<string, unknown> = {};
  if (firebaserc?.projects?.default) {
    firebase.projectId = firebaserc.projects.default;
  }

  if (firebaseJson && typeof firebaseJson === "object") {
    firebase.enabled = true;
  }

  if (manualConnection) {
    Object.assign(firebase, manualConnection);
    firebase.connectionFile = connectionFile;
  }

  return Object.keys(firebase).length > 0 ? { firebase } : {};
}

export interface LoadConfigOptions {
  cwd?: string;
  explicitConfigPath?: string;
  targetRoot?: string;
}

export async function loadAppWalkConfig(options: LoadConfigOptions = {}): Promise<AppWalkConfig> {
  const cwd = path.resolve(options.cwd ?? process.cwd());

  loadEnv({ path: path.join(cwd, ".env"), quiet: true });
  loadEnv({ path: path.join(cwd, ".env.local"), override: true, quiet: true });

  const defaultConfig = AppWalkConfigSchema.parse({});
  let merged: PartialConfig = defaultConfig;

  const configFilePath =
    options.explicitConfigPath ??
    (await detectConfigFile(cwd)) ??
    (options.targetRoot ? await detectConfigFile(path.resolve(options.targetRoot)) : undefined);
  const configBasePath = configFilePath ? path.dirname(configFilePath) : cwd;

  if (configFilePath) {
    const fileConfig = await readJsonFileIfExists<PartialConfig>(configFilePath);
    if (fileConfig) {
      merged = mergeObjects(merged, fileConfig);
    }
  }

  merged = mergeObjects(merged, await detectFirebaseFiles(cwd));
  if (options.targetRoot) {
    const explicitTargetRoot = path.resolve(options.targetRoot);
    if (explicitTargetRoot !== cwd) {
      merged = mergeObjects(merged, await detectFirebaseFiles(explicitTargetRoot));
    }
  }
  merged = mergeObjects(merged, envConfig());

  const configuredProjectRoot =
    typeof (merged.targets as Record<string, unknown> | undefined)?.projectRoot === "string"
      ? ((merged.targets as Record<string, unknown>).projectRoot as string)
      : undefined;
  const targetRoot = path.resolve(
    options.targetRoot ??
      (configuredProjectRoot
        ? path.resolve(configBasePath, configuredProjectRoot)
        : cwd)
  );

  if (targetRoot !== cwd) {
    loadEnv({ path: path.join(targetRoot, ".env"), override: false, quiet: true });
    loadEnv({ path: path.join(targetRoot, ".env.local"), override: true, quiet: true });
  }
  merged = mergeObjects(merged, envConfig());

  const parsed = AppWalkConfigSchema.parse({
    ...merged,
    targets: {
      ...(typeof merged.targets === "object" ? merged.targets : {}),
      projectRoot: targetRoot
    }
  });

  const projectId =
    parsed.projectId ??
    path.basename(targetRoot).replace(/[^a-zA-Z0-9._-]+/g, "-").toLowerCase();

  const projectName = parsed.projectName ?? titleCase(projectId);
  const firebase = parsed.firebase
    ? {
        ...parsed.firebase,
        projectId: parsed.firebase.projectId ?? projectId,
        metadataCollections: {
          ...DEFAULT_FIREBASE_COLLECTIONS,
          ...parsed.firebase.metadataCollections
        }
      }
    : undefined;

  return AppWalkConfigSchema.parse({
    ...parsed,
    projectId,
    projectName,
    outputDir: parsed.outputDir || DEFAULT_OUTPUT_DIR,
    firebase,
    capture: {
      ...parsed.capture,
      platforms: parsed.capture.platforms.length > 0 ? parsed.capture.platforms : parsed.targets.platforms
    }
  });
}

export async function saveFirebaseConnection(
  rootPath: string,
  firebaseConfig: FirebaseConfig
): Promise<string> {
  const connectionPath = path.join(rootPath, ".appwalk", "firebase.connection.json");
  await writeJsonFile(connectionPath, firebaseConfig);
  return connectionPath;
}
