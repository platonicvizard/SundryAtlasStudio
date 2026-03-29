export const APPWALK_CONFIG_NAMES = [
  "appwalk.config.json",
  "appwalk.config.local.json"
] as const;

export const DEFAULT_OUTPUT_DIR = "output";
export const DEFAULT_BUILDS_DIR = "output/builds";
export const DEFAULT_FIREBASE_COLLECTIONS = {
  projects: "walkthroughProjects",
  screens: "screens",
  flows: "flows",
  assets: "assets",
  presentations: "presentations"
} as const;

export const DEFAULT_VARIANTS = ["qa", "demo", "onboarding"] as const;
export const SCREENSHOT_FILE_EXT = "png";
export const CLIP_FILE_EXT = "mp4";
export const THUMBNAIL_FILE_EXT = "png";

export const EXPORT_FILE_NAMES = {
  appMap: "app-map.json",
  screens: "screens.json",
  flows: "flows.json",
  assets: "assets.json",
  states: "states.json",
  actions: "actions.json",
  transitions: "transitions.json",
  narrations: "narrations.json",
  builds: "builds.json",
  sync: "sync-status.json"
} as const;

export const PRESENTATION_FILE_NAMES = DEFAULT_VARIANTS.reduce<Record<string, string>>(
  (accumulator, variant) => {
    accumulator[variant] = `presentations/${variant}.json`;
    return accumulator;
  },
  {}
);

export const SUPPORTED_SOURCE_EXTENSIONS = [
  ".ts",
  ".tsx",
  ".js",
  ".jsx"
] as const;

export const EXCLUDED_SCAN_SEGMENTS = [
  "node_modules",
  "dist",
  "build",
  ".git",
  ".expo",
  "coverage",
  "output"
] as const;
