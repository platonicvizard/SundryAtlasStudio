import { access, copyFile, mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { stableJsonStringify } from "./json";

export async function exists(targetPath: string): Promise<boolean> {
  try {
    await access(targetPath);
    return true;
  } catch {
    return false;
  }
}

export async function ensureDirectory(targetPath: string): Promise<void> {
  await mkdir(targetPath, { recursive: true });
}

export async function readJsonFile<T>(targetPath: string): Promise<T> {
  const content = await readFile(targetPath, "utf8");
  return JSON.parse(content) as T;
}

export async function writeJsonFile(targetPath: string, value: unknown): Promise<void> {
  await ensureDirectory(path.dirname(targetPath));
  await writeFile(targetPath, stableJsonStringify(value), "utf8");
}

export async function readJsonFileIfExists<T>(targetPath: string): Promise<T | undefined> {
  if (!(await exists(targetPath))) {
    return undefined;
  }

  return await readJsonFile<T>(targetPath);
}

export async function writeTextFile(targetPath: string, value: string): Promise<void> {
  await ensureDirectory(path.dirname(targetPath));
  await writeFile(targetPath, value, "utf8");
}

export async function copyFileIfDifferent(sourcePath: string, targetPath: string): Promise<void> {
  await ensureDirectory(path.dirname(targetPath));
  if (await exists(targetPath)) {
    const [sourceStats, targetStats] = await Promise.all([stat(sourcePath), stat(targetPath)]);
    if (
      sourceStats.size === targetStats.size &&
      sourceStats.mtimeMs === targetStats.mtimeMs
    ) {
      return;
    }
  }

  await copyFile(sourcePath, targetPath);
}

export async function listDirectories(targetPath: string): Promise<string[]> {
  if (!(await exists(targetPath))) {
    return [];
  }

  const entries = await readdir(targetPath, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort((left, right) => right.localeCompare(left));
}
