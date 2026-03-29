import { z } from "zod";

export const PlatformSchema = z.enum(["web", "ios", "android"]);
export const NodeSyncStatusSchema = z.enum(["synced", "pending", "failed", "local-only"]);
export const SyncModeSchema = z.enum(["local-only", "firebase-sync", "hybrid"]);
export const AssetKindSchema = z.enum([
  "screenshot",
  "audio",
  "clip",
  "thumbnail",
  "storyboard"
]);
export const CaptureSourceSchema = z.enum(["live-app", "synthetic-preview", "native-adapter"]);
export const NarrationProviderNameSchema = z.enum(["template", "system-say", "command"]);

export const ViewportSchema = z.object({
  width: z.number().int().positive(),
  height: z.number().int().positive()
});

export const FirebaseCollectionsSchema = z.object({
  projects: z.string().default("walkthroughProjects"),
  screens: z.string().default("screens"),
  flows: z.string().default("flows"),
  assets: z.string().default("assets"),
  presentations: z.string().default("presentations")
});

export const FirebaseConfigSchema = z.object({
  enabled: z.boolean().default(true),
  projectId: z.string().optional(),
  storageBucket: z.string().optional(),
  region: z.string().default("us-central1"),
  serviceAccountPath: z.string().optional(),
  useApplicationDefaultCredentials: z.boolean().default(false),
  connectionFile: z.string().optional(),
  metadataCollections: FirebaseCollectionsSchema.default({
    projects: "walkthroughProjects",
    screens: "screens",
    flows: "flows",
    assets: "assets",
    presentations: "presentations"
  })
});

export const CaptureConfigSchema = z.object({
  desktopViewport: ViewportSchema.default({ width: 1440, height: 1024 }),
  mobileViewport: ViewportSchema.default({ width: 390, height: 844 }),
  platforms: z.array(PlatformSchema).default(["web"]),
  baseUrl: z.string().default(""),
  routePrefix: z.string().default(""),
  startCommand: z.string().optional(),
  startCommandCwd: z.string().optional(),
  startCommandTimeoutMs: z.number().int().positive().default(45_000),
  artifactsDir: z.string().default("output"),
  syntheticFallback: z.boolean().default(true),
  nativeAdapterCommand: z.string().optional(),
  ffmpegPath: z.string().default("ffmpeg")
});

export const NarrationConfigSchema = z.object({
  provider: NarrationProviderNameSchema.default("template"),
  voice: z.string().default("Samantha"),
  audioFormat: z.enum(["aiff", "wav", "mp3"]).default("aiff"),
  command: z.string().optional()
});

export const SyncConfigSchema = z.object({
  resumeUploads: z.boolean().default(true),
  dedupeByHash: z.boolean().default(true),
  uploadConcurrency: z.number().int().positive().default(4)
});

export const TargetsConfigSchema = z.object({
  projectRoot: z.string().default("."),
  sourceGlobs: z.array(z.string()).default(["app/**/*.{ts,tsx,js,jsx}", "src/**/*.{ts,tsx,js,jsx}"]),
  platforms: z.array(PlatformSchema).default(["web"])
});

export const AppWalkConfigSchema = z.object({
  projectId: z.string().optional(),
  projectName: z.string().optional(),
  mode: SyncModeSchema.default("local-only"),
  outputDir: z.string().default("output"),
  targets: TargetsConfigSchema.default({
    projectRoot: ".",
    sourceGlobs: ["app/**/*.{ts,tsx,js,jsx}", "src/**/*.{ts,tsx,js,jsx}"],
    platforms: ["web"]
  }),
  firebase: FirebaseConfigSchema.optional(),
  capture: CaptureConfigSchema.default({
    desktopViewport: { width: 1440, height: 1024 },
    mobileViewport: { width: 390, height: 844 },
    platforms: ["web"],
    baseUrl: "",
    routePrefix: "",
    startCommandTimeoutMs: 45_000,
    artifactsDir: "output",
    syntheticFallback: true,
    ffmpegPath: "ffmpeg"
  }),
  narration: NarrationConfigSchema.default({
    provider: "template",
    voice: "Samantha",
    audioFormat: "aiff"
  }),
  sync: SyncConfigSchema.default({
    resumeUploads: true,
    dedupeByHash: true,
    uploadConcurrency: 4
  })
});

export const FrameworkSchema = z.enum([
  "react-router",
  "expo-router",
  "react-navigation",
  "nextjs",
  "unknown"
]);

export const RoutingTypeSchema = z.enum(["file-system", "declarative", "hybrid", "unknown"]);

export const RepoMetadataSchema = z.object({
  framework: FrameworkSchema,
  routingType: RoutingTypeSchema,
  hasExpo: z.boolean(),
  hasReactNative: z.boolean(),
  hasWeb: z.boolean()
});

export const WalkthroughProjectSchema = z.object({
  id: z.string(),
  name: z.string(),
  repoPath: z.string(),
  framework: FrameworkSchema,
  routingType: RoutingTypeSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
  targets: z.array(PlatformSchema),
  mode: SyncModeSchema
});

export const BuildRecordSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  timestamp: z.string(),
  gitCommit: z.string().optional(),
  environment: z.string(),
  platformTargets: z.array(PlatformSchema),
  variantCoverage: z.array(z.string()),
  captureStatus: NodeSyncStatusSchema,
  narrationStatus: NodeSyncStatusSchema,
  assetStatus: NodeSyncStatusSchema,
  syncMode: SyncModeSchema,
  framework: FrameworkSchema,
  routingType: RoutingTypeSchema,
  exportRoot: z.string(),
  buildRoot: z.string()
});

export const ScreenRecordSchema = z.object({
  id: z.string(),
  route: z.string(),
  componentPath: z.string(),
  title: z.string(),
  platformSupport: z.array(PlatformSchema),
  stateIds: z.array(z.string()),
  actionIds: z.array(z.string()),
  transitionIds: z.array(z.string()),
  deepLinks: z.array(z.string()),
  dialogIds: z.array(z.string()),
  bottomSheetIds: z.array(z.string()),
  formIds: z.array(z.string()),
  validationSchemas: z.array(z.string()),
  ctaLabels: z.array(z.string()),
  status: NodeSyncStatusSchema,
  detectedFrom: z.string(),
  sourceHash: z.string()
});

export const StateRecordSchema = z.object({
  id: z.string(),
  screenId: z.string(),
  name: z.string(),
  type: z.enum(["default", "dialog", "bottom-sheet", "form", "variant"]),
  description: z.string(),
  status: NodeSyncStatusSchema
});

export const ActionRecordSchema = z.object({
  id: z.string(),
  screenId: z.string(),
  label: z.string(),
  kind: z.enum(["cta", "submit", "navigate", "deep-link", "open-dialog"]),
  sourcePath: z.string(),
  targetTransitionIds: z.array(z.string()),
  status: NodeSyncStatusSchema
});

export const TransitionRecordSchema = z.object({
  id: z.string(),
  fromScreenId: z.string(),
  actionId: z.string().optional(),
  toScreenId: z.string().optional(),
  routeTarget: z.string().optional(),
  kind: z.enum(["navigate", "link", "submit", "open-dialog", "open-bottom-sheet"]),
  status: NodeSyncStatusSchema
});

export const FlowRecordSchema = z.object({
  id: z.string(),
  name: z.string(),
  orderedScreenIds: z.array(z.string()),
  transitionIds: z.array(z.string()),
  narrationVariants: z.array(z.string()),
  status: NodeSyncStatusSchema
});

export const AssetMetadataSchema = z.object({
  screenId: z.string().optional(),
  flowId: z.string().optional(),
  variant: z.string(),
  resolution: z.string(),
  platform: PlatformSchema,
  timestamp: z.string()
});

export const AssetRecordSchema = z.object({
  id: z.string(),
  buildId: z.string(),
  projectId: z.string(),
  kind: AssetKindSchema,
  hash: z.string(),
  localPath: z.string(),
  storagePath: z.string().optional(),
  publicUrl: z.string().optional(),
  metadata: AssetMetadataSchema,
  captureSource: CaptureSourceSchema.optional(),
  status: NodeSyncStatusSchema
});

export const NarrationRecordSchema = z.object({
  id: z.string(),
  buildId: z.string(),
  screenId: z.string().optional(),
  flowId: z.string().optional(),
  variant: z.string(),
  provider: NarrationProviderNameSchema,
  text: z.string(),
  audioAssetId: z.string().optional(),
  status: NodeSyncStatusSchema
});

export const PresentationRecordSchema = z.object({
  id: z.string(),
  buildId: z.string(),
  projectId: z.string(),
  variant: z.string(),
  screenIds: z.array(z.string()),
  flowIds: z.array(z.string()),
  narrationIds: z.array(z.string()),
  assetIds: z.array(z.string()),
  generatedAt: z.string()
});

export const AppMapSchema = z.object({
  project: WalkthroughProjectSchema,
  build: BuildRecordSchema,
  summary: z.object({
    screenCount: z.number().int().nonnegative(),
    stateCount: z.number().int().nonnegative(),
    actionCount: z.number().int().nonnegative(),
    transitionCount: z.number().int().nonnegative(),
    flowCount: z.number().int().nonnegative(),
    assetCount: z.number().int().nonnegative(),
    narrationCount: z.number().int().nonnegative()
  }),
  screenIds: z.array(z.string()),
  stateIds: z.array(z.string()),
  actionIds: z.array(z.string()),
  transitionIds: z.array(z.string()),
  flowIds: z.array(z.string()),
  assetIds: z.array(z.string()),
  narrationIds: z.array(z.string())
});

export const ManifestBundleSchema = z.object({
  project: WalkthroughProjectSchema,
  build: BuildRecordSchema,
  appMap: AppMapSchema,
  screens: z.record(z.string(), ScreenRecordSchema),
  states: z.record(z.string(), StateRecordSchema),
  actions: z.record(z.string(), ActionRecordSchema),
  transitions: z.record(z.string(), TransitionRecordSchema),
  flows: z.record(z.string(), FlowRecordSchema),
  assets: z.record(z.string(), AssetRecordSchema),
  narrations: z.record(z.string(), NarrationRecordSchema),
  presentations: z.record(z.string(), PresentationRecordSchema)
});

export const FirebaseConnectionStatusSchema = z.object({
  connected: z.boolean(),
  projectId: z.string().optional(),
  storageBucket: z.string().optional(),
  region: z.string().optional(),
  authMethod: z.enum(["service-account", "application-default", "cli-login", "none"]),
  details: z.array(z.string())
});

export type Platform = z.infer<typeof PlatformSchema>;
export type NodeSyncStatus = z.infer<typeof NodeSyncStatusSchema>;
export type SyncMode = z.infer<typeof SyncModeSchema>;
export type AssetKind = z.infer<typeof AssetKindSchema>;
export type CaptureSource = z.infer<typeof CaptureSourceSchema>;
export type NarrationProviderName = z.infer<typeof NarrationProviderNameSchema>;
export type AppWalkConfig = z.infer<typeof AppWalkConfigSchema>;
export type FirebaseConfig = z.infer<typeof FirebaseConfigSchema>;
export type RepoMetadata = z.infer<typeof RepoMetadataSchema>;
export type WalkthroughProject = z.infer<typeof WalkthroughProjectSchema>;
export type BuildRecord = z.infer<typeof BuildRecordSchema>;
export type ScreenRecord = z.infer<typeof ScreenRecordSchema>;
export type StateRecord = z.infer<typeof StateRecordSchema>;
export type ActionRecord = z.infer<typeof ActionRecordSchema>;
export type TransitionRecord = z.infer<typeof TransitionRecordSchema>;
export type FlowRecord = z.infer<typeof FlowRecordSchema>;
export type AssetRecord = z.infer<typeof AssetRecordSchema>;
export type NarrationRecord = z.infer<typeof NarrationRecordSchema>;
export type PresentationRecord = z.infer<typeof PresentationRecordSchema>;
export type AppMap = z.infer<typeof AppMapSchema>;
export type ManifestBundle = z.infer<typeof ManifestBundleSchema>;
export type FirebaseConnectionStatus = z.infer<typeof FirebaseConnectionStatusSchema>;
