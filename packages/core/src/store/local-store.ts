import path from "node:path";
import { EXPORT_FILE_NAMES, PRESENTATION_FILE_NAMES } from "../constants";
import type { AppWalkBuildContext } from "../context";
import type { ManifestBundle } from "../schemas";
import {
  copyFileIfDifferent,
  readJsonFile,
  readJsonFileIfExists,
  writeJsonFile,
  writeTextFile
} from "../utils/fs";

export interface SyncStatusRecord {
  buildId: string;
  projectId: string;
  status: "synced" | "pending" | "failed" | "local-only";
  message: string;
  timestamp: string;
}

export class LocalOutputStore {
  constructor(private readonly context: AppWalkBuildContext) {}

  buildFilePath(...segments: string[]): string {
    return path.join(this.context.buildRoot, ...segments);
  }

  outputFilePath(...segments: string[]): string {
    return path.join(this.context.outputRoot, ...segments);
  }

  async writeBuildJson(relativePath: string, value: unknown): Promise<string> {
    const filePath = this.buildFilePath(relativePath);
    await writeJsonFile(filePath, value);
    return filePath;
  }

  async writeBuildText(relativePath: string, value: string): Promise<string> {
    const filePath = this.buildFilePath(relativePath);
    await writeTextFile(filePath, value);
    return filePath;
  }

  async publishLatest(bundle: ManifestBundle): Promise<void> {
    const buildMappings: Array<[string, unknown]> = [
      [EXPORT_FILE_NAMES.appMap, bundle.appMap],
      [EXPORT_FILE_NAMES.screens, bundle.screens],
      [EXPORT_FILE_NAMES.flows, bundle.flows],
      [EXPORT_FILE_NAMES.assets, bundle.assets],
      [EXPORT_FILE_NAMES.states, bundle.states],
      [EXPORT_FILE_NAMES.actions, bundle.actions],
      [EXPORT_FILE_NAMES.transitions, bundle.transitions],
      [EXPORT_FILE_NAMES.narrations, bundle.narrations],
      [EXPORT_FILE_NAMES.builds, { [bundle.build.id]: bundle.build }]
    ];

    for (const [relativePath, value] of buildMappings) {
      await writeJsonFile(this.outputFilePath(relativePath), value);
      await writeJsonFile(this.buildFilePath(relativePath), value);
    }

    for (const [variant, relativePath] of Object.entries(PRESENTATION_FILE_NAMES)) {
      const presentation = bundle.presentations[variant];
      if (presentation) {
        await writeJsonFile(this.outputFilePath(relativePath), presentation);
        await writeJsonFile(this.buildFilePath(relativePath), presentation);
      }
    }
  }

  async publishAsset(sourcePath: string, relativeTargetPath: string): Promise<string> {
    const buildTargetPath = this.buildFilePath(relativeTargetPath);
    const outputTargetPath = this.outputFilePath(relativeTargetPath);
    await copyFileIfDifferent(sourcePath, buildTargetPath);
    await copyFileIfDifferent(sourcePath, outputTargetPath);
    return buildTargetPath;
  }

  async writeSyncStatus(value: SyncStatusRecord): Promise<void> {
    await writeJsonFile(this.outputFilePath(EXPORT_FILE_NAMES.sync), value);
    await writeJsonFile(this.buildFilePath(EXPORT_FILE_NAMES.sync), value);
  }

  async loadManifestBundle(): Promise<ManifestBundle | undefined> {
    const filePath = this.buildFilePath("manifest.bundle.json");
    return await readJsonFileIfExists<ManifestBundle>(filePath);
  }

  async saveManifestBundle(bundle: ManifestBundle): Promise<string> {
    const filePath = this.buildFilePath("manifest.bundle.json");
    await writeJsonFile(filePath, bundle);
    return filePath;
  }

  async readBuildJson<T>(relativePath: string): Promise<T> {
    return await readJsonFile<T>(this.buildFilePath(relativePath));
  }
}
