import path from "node:path";
import type { AppWalkConfig, RepoMetadata } from "../schemas";
import { readJsonFileIfExists } from "../utils/fs";

interface PackageManifest {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

function hasDependency(manifest: PackageManifest | undefined, name: string): boolean {
  return Boolean(manifest?.dependencies?.[name] || manifest?.devDependencies?.[name]);
}

function anyDependency(manifest: PackageManifest | undefined, matcher: RegExp): boolean {
  const names = [
    ...Object.keys(manifest?.dependencies ?? {}),
    ...Object.keys(manifest?.devDependencies ?? {})
  ];
  return names.some((name) => matcher.test(name));
}

export async function detectRepositoryMetadata(config: AppWalkConfig): Promise<RepoMetadata> {
  const targetRoot = path.resolve(config.targets.projectRoot);
  const packageManifest = await readJsonFileIfExists<PackageManifest>(
    path.join(targetRoot, "package.json")
  );

  const hasExpo = hasDependency(packageManifest, "expo") || hasDependency(packageManifest, "expo-router");
  const hasReactNative = hasDependency(packageManifest, "react-native");
  const hasWeb =
    hasDependency(packageManifest, "react-dom") ||
    hasDependency(packageManifest, "react-router-dom") ||
    hasDependency(packageManifest, "next");

  if (hasDependency(packageManifest, "expo-router")) {
    return {
      framework: "expo-router",
      routingType: "file-system",
      hasExpo,
      hasReactNative,
      hasWeb: true
    };
  }

  if (anyDependency(packageManifest, /^@react-navigation\//)) {
    return {
      framework: "react-navigation",
      routingType: "declarative",
      hasExpo,
      hasReactNative: hasReactNative || hasExpo,
      hasWeb
    };
  }

  if (hasDependency(packageManifest, "react-router-dom") || hasDependency(packageManifest, "react-router")) {
    return {
      framework: "react-router",
      routingType: "declarative",
      hasExpo,
      hasReactNative,
      hasWeb: true
    };
  }

  if (hasDependency(packageManifest, "next")) {
    return {
      framework: "nextjs",
      routingType: "file-system",
      hasExpo,
      hasReactNative,
      hasWeb: true
    };
  }

  return {
    framework: "unknown",
    routingType: "unknown",
    hasExpo,
    hasReactNative,
    hasWeb
  };
}
