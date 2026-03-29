import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import type { AppWalkBuildContext } from "../context";
import {
  EXCLUDED_SCAN_SEGMENTS,
  SUPPORTED_SOURCE_EXTENSIONS,
  DEFAULT_VARIANTS
} from "../constants";
import type {
  ActionRecord,
  FlowRecord,
  ManifestBundle,
  NodeSyncStatus,
  Platform,
  ScreenRecord,
  StateRecord,
  TransitionRecord
} from "../schemas";
import { hashContent } from "../utils/hash";
import { stableId, slugify } from "../utils/ids";
import type { Logger } from "../utils/logger";
import { relativePosixPath } from "../utils/path";
import { timestamp } from "../utils/time";

interface SourceScreenCandidate {
  absolutePath: string;
  relativePath: string;
  route: string;
  title: string;
  platformSupport: Platform[];
  deepLinks: string[];
  dialogs: string[];
  bottomSheets: string[];
  forms: string[];
  validationSchemas: string[];
  ctas: string[];
  navigationTargets: string[];
  detectedFrom: string;
  sourceHash: string;
}

interface ScanGraph {
  screens: Record<string, ScreenRecord>;
  states: Record<string, StateRecord>;
  actions: Record<string, ActionRecord>;
  transitions: Record<string, TransitionRecord>;
  flows: Record<string, FlowRecord>;
}

const BUTTON_LABEL_PATTERNS = [
  /<Button[^>]*title=["'`]([^"'`]+)["'`]/g,
  /<(?:Pressable|TouchableOpacity|TouchableHighlight|Link|PrimaryButton|SecondaryButton)[^>]*accessibilityLabel=["'`]([^"'`]+)["'`]/g,
  /<(?:Pressable|TouchableOpacity|TouchableHighlight|Link)[^>]*>\s*<Text[^>]*>\s*([^<]+?)\s*<\/Text>/g
] as const;

const NAVIGATION_PATTERNS = [
  /navigate\(\s*["'`]([^"'`]+)["'`]/g,
  /router\.(?:push|replace)\(\s*["'`]([^"'`]+)["'`]/g,
  /<Link[^>]*(?:to|href)=["'`]([^"'`]+)["'`]/g
] as const;

const DEEP_LINK_PATTERNS = [
  /Linking\.openURL\(\s*["'`]([^"'`]+)["'`]/g,
  /["'`]([a-z][a-z0-9+.-]*:\/\/[^"'`]+)["'`]/g
] as const;

function matchesExtension(filePath: string): boolean {
  return SUPPORTED_SOURCE_EXTENSIONS.some((extension) => filePath.endsWith(extension));
}

async function walkSourceFiles(rootPath: string): Promise<string[]> {
  const entries = await readdir(rootPath, { withFileTypes: true });
  const files: string[] = [];

  for (const entry of entries) {
    const entryPath = path.join(rootPath, entry.name);
    if (entry.isDirectory()) {
      if (EXCLUDED_SCAN_SEGMENTS.includes(entry.name as (typeof EXCLUDED_SCAN_SEGMENTS)[number])) {
        continue;
      }
      files.push(...(await walkSourceFiles(entryPath)));
      continue;
    }

    if (entry.isFile() && matchesExtension(entryPath)) {
      files.push(entryPath);
    }
  }

  return files;
}

function humanizeRoute(route: string): string {
  return route
    .replace(/^\//, "")
    .split("/")
    .filter(Boolean)
    .map((segment) => segment.replace(/[:[\]()]/g, ""))
    .map((segment) => `${segment.slice(0, 1).toUpperCase()}${segment.slice(1)}`)
    .join(" ")
    .trim() || "Home";
}

function normalizeRouteFromPath(relativePath: string): string {
  let route = relativePath
    .replace(/\.(tsx|ts|jsx|js)$/, "")
    .replace(/^app\//, "")
    .replace(/^pages\//, "")
    .replace(/^screens\//, "")
    .replace(/^routes\//, "")
    .replace(/^src\/app\//, "")
    .replace(/^src\/(?:screens|pages)\//, "")
    .replace(/^src\/routes\//, "")
    .replace(/^src\//, "");

  route = route
    .replace(/Screen$/i, "")
    .replace(/Page$/i, "")
    .replace(/\/index$/i, "")
    .replace(/^index$/i, "")
    .replace(/_layout$/i, "")
    .replace(/\(([^)]+)\)\//g, "")
    .replace(/\[([^\]]+)\]/g, ":$1");

  const normalized = `/${route}`
    .replace(/\/+/g, "/")
    .replace(/\/$/, "")
    .split("/")
    .map((segment, index) => {
      if (index === 0 || !segment || segment.startsWith(":")) {
        return segment;
      }
      return segment.toLowerCase();
    })
    .join("/");

  return normalized || "/";
}

function inferPlatformSupport(relativePath: string, fallback: Platform[]): Platform[] {
  if (relativePath.includes(".web.")) {
    return ["web"];
  }
  if (relativePath.includes(".native.")) {
    return ["ios", "android"];
  }
  if (relativePath.includes(".ios.")) {
    return ["ios"];
  }
  if (relativePath.includes(".android.")) {
    return ["android"];
  }

  return fallback;
}

function extractMatches(content: string, pattern: RegExp): string[] {
  const matches = new Set<string>();
  const regex = new RegExp(pattern.source, pattern.flags);
  let next: RegExpExecArray | null;
  while ((next = regex.exec(content)) !== null) {
    const value = next[1]?.trim();
    if (value) {
      matches.add(value);
    }
  }
  return [...matches];
}

function inferTitle(content: string, route: string): string {
  const titlePatterns = [
    /title\s*:\s*["'`]([^"'`]+)["'`]/,
    /navigation\.setOptions\(\s*\{\s*title:\s*["'`]([^"'`]+)["'`]/,
    /headerTitle\s*:\s*["'`]([^"'`]+)["'`]/
  ];

  for (const pattern of titlePatterns) {
    const match = content.match(pattern);
    if (match?.[1]) {
      return match[1];
    }
  }

  return humanizeRoute(route);
}

function inferDetectionSource(relativePath: string): string {
  if (relativePath.startsWith("app/")) {
    return "file-system-route";
  }
  if (relativePath.includes("navigation")) {
    return "navigation-stack";
  }
  if (relativePath.includes("screens")) {
    return "screen-folder";
  }
  return "source-file";
}

function extractForms(content: string): string[] {
  const forms: string[] = [];
  if (/<form[\s>]/.test(content) || /useForm\(/.test(content) || /Formik/.test(content)) {
    forms.push("primary");
  }
  if (/Controller/.test(content) || /TextInput/.test(content) || /<Input/.test(content)) {
    forms.push("inputs");
  }
  return [...new Set(forms)];
}

function extractValidationSchemas(content: string): string[] {
  const schemas = new Set<string>();
  const schemaPattern = /const\s+([A-Za-z0-9_]+(?:Schema|schema))\s*=\s*.*(?:z\.object|yup\.object|Joi\.object)/g;
  let match: RegExpExecArray | null;
  while ((match = schemaPattern.exec(content)) !== null) {
    schemas.add(match[1]);
  }
  return [...schemas];
}

function extractDialogs(content: string): string[] {
  const dialogs = new Set<string>();
  if (/<(?:Modal|Dialog)[\s>]/.test(content)) {
    dialogs.add("dialog");
  }
  if (/Alert\.alert\(/.test(content)) {
    dialogs.add("alert");
  }
  return [...dialogs];
}

function extractBottomSheets(content: string): string[] {
  const sheets = new Set<string>();
  if (/<(?:BottomSheet|BottomSheetModal)[\s>]/.test(content) || /useBottomSheet/.test(content)) {
    sheets.add("bottom-sheet");
  }
  return [...sheets];
}

function extractCandidateData(
  relativePath: string,
  content: string,
  platforms: Platform[]
): SourceScreenCandidate {
  const route = normalizeRouteFromPath(relativePath);
  return {
    absolutePath: "",
    relativePath,
    route,
    title: inferTitle(content, route),
    platformSupport: inferPlatformSupport(relativePath, platforms),
    deepLinks: DEEP_LINK_PATTERNS.flatMap((pattern) => extractMatches(content, pattern)),
    dialogs: extractDialogs(content),
    bottomSheets: extractBottomSheets(content),
    forms: extractForms(content),
    validationSchemas: extractValidationSchemas(content),
    ctas: BUTTON_LABEL_PATTERNS.flatMap((pattern) => extractMatches(content, pattern)),
    navigationTargets: NAVIGATION_PATTERNS.flatMap((pattern) => extractMatches(content, pattern)),
    detectedFrom: inferDetectionSource(relativePath),
    sourceHash: hashContent(content)
  };
}

const EXCLUDED_SCREEN_SEGMENTS = new Set([
  "__tests__",
  "__mocks__",
  "api",
  "assets",
  "components",
  "constants",
  "contexts",
  "hooks",
  "icons",
  "lib",
  "providers",
  "services",
  "styles",
  "theme",
  "types",
  "ui",
  "utils"
]);

function hasExcludedScreenSegment(relativePath: string): boolean {
  const segments = relativePath.split("/").map((segment) => segment.toLowerCase());
  return segments.some((segment) => EXCLUDED_SCREEN_SEGMENTS.has(segment));
}

function isFileSystemRoute(relativePath: string): boolean {
  return /^(?:app|pages|src\/app|src\/pages)\//.test(relativePath);
}

function isExplicitScreenContainer(relativePath: string): boolean {
  return /(?:^|\/)(?:screens|routes)(?:\/|$)/.test(relativePath);
}

function hasScreenLikeFileName(relativePath: string): boolean {
  const extension = path.extname(relativePath);
  const fileName = path.basename(relativePath, extension);
  return /(?:Screen|Page|Route)$/i.test(fileName);
}

function hasScreenLikeDefaultExport(content: string): boolean {
  return (
    /export\s+default\s+function\s+[A-Z][A-Za-z0-9]*(?:Screen|Page|Route)\b/.test(content) ||
    (/const\s+[A-Z][A-Za-z0-9]*(?:Screen|Page|Route)\s*=/.test(content) &&
      /export\s+default\s+[A-Z][A-Za-z0-9]*(?:Screen|Page|Route)\b/.test(content)) ||
    (/function\s+[A-Z][A-Za-z0-9]*(?:Screen|Page|Route)\b/.test(content) &&
      /export\s+default\s+[A-Z][A-Za-z0-9]*(?:Screen|Page|Route)\b/.test(content))
  );
}

function shouldTreatAsScreen(relativePath: string, content: string): boolean {
  if (/_layout\.(tsx|jsx|ts|js)$/.test(relativePath)) {
    return false;
  }

  if (/\.(?:test|spec)\.(tsx|jsx|ts|js)$/.test(relativePath) || relativePath.endsWith(".d.ts")) {
    return false;
  }

  if (hasExcludedScreenSegment(relativePath)) {
    return false;
  }

  if (isFileSystemRoute(relativePath)) {
    return true;
  }

  return (
    hasScreenLikeFileName(relativePath) ||
    isExplicitScreenContainer(relativePath) ||
    hasScreenLikeDefaultExport(content)
  );
}

function routeKey(route: string): string {
  return slugify(route.replace(/^\//, "").replace(/\//g, ".") || "home");
}

function candidateToGraph(candidates: SourceScreenCandidate[]): ScanGraph {
  const screens: Record<string, ScreenRecord> = {};
  const states: Record<string, StateRecord> = {};
  const actions: Record<string, ActionRecord> = {};
  const transitions: Record<string, TransitionRecord> = {};
  const flows: Record<string, FlowRecord> = {};
  const routeToScreenId = new Map<string, string>();
  const screenKeyToId = new Map<string, string>();

  for (const candidate of candidates.sort((left, right) => left.route.localeCompare(right.route))) {
    const screenId = stableId("screen", routeKey(candidate.route));
    routeToScreenId.set(candidate.route, screenId);
    screenKeyToId.set(routeKey(candidate.route), screenId);

    const screenStates: string[] = [];
    const actionIds: string[] = [];
    const transitionIds: string[] = [];

    const defaultStateId = stableId("state", routeKey(candidate.route), "default");
    states[defaultStateId] = {
      id: defaultStateId,
      screenId,
      name: "default",
      type: "default",
      description: `${candidate.title} default visible state`,
      status: "pending"
    };
    screenStates.push(defaultStateId);

    for (const dialog of candidate.dialogs) {
      const stateId = stableId("state", routeKey(candidate.route), dialog);
      states[stateId] = {
        id: stateId,
        screenId,
        name: dialog,
        type: "dialog",
        description: `${candidate.title} dialog state`,
        status: "pending"
      };
      screenStates.push(stateId);
    }

    for (const bottomSheet of candidate.bottomSheets) {
      const stateId = stableId("state", routeKey(candidate.route), bottomSheet);
      states[stateId] = {
        id: stateId,
        screenId,
        name: bottomSheet,
        type: "bottom-sheet",
        description: `${candidate.title} bottom sheet state`,
        status: "pending"
      };
      screenStates.push(stateId);
    }

    for (const form of candidate.forms) {
      const stateId = stableId("state", routeKey(candidate.route), form);
      states[stateId] = {
        id: stateId,
        screenId,
        name: form,
        type: "form",
        description: `${candidate.title} form interaction state`,
        status: "pending"
      };
      screenStates.push(stateId);
    }

    const uniqueCtas = [...new Set(candidate.ctas)];
    uniqueCtas.forEach((label, index) => {
      const actionId = stableId("action", routeKey(candidate.route), label || `cta-${index + 1}`);
      actions[actionId] = {
        id: actionId,
        screenId,
        label,
        kind: /submit|save|continue|sign in|log in/i.test(label) ? "submit" : "cta",
        sourcePath: candidate.relativePath,
        targetTransitionIds: [],
        status: "pending"
      };
      actionIds.push(actionId);
    });

    screens[screenId] = {
      id: screenId,
      route: candidate.route,
      componentPath: candidate.relativePath,
      title: candidate.title,
      platformSupport: candidate.platformSupport,
      stateIds: screenStates,
      actionIds,
      transitionIds,
      deepLinks: candidate.deepLinks,
      dialogIds: candidate.dialogs.map((dialog) => stableId("state", routeKey(candidate.route), dialog)),
      bottomSheetIds: candidate.bottomSheets.map((sheet) => stableId("state", routeKey(candidate.route), sheet)),
      formIds: candidate.forms.map((form) => stableId("state", routeKey(candidate.route), form)),
      validationSchemas: candidate.validationSchemas,
      ctaLabels: uniqueCtas,
      status: "pending",
      detectedFrom: candidate.detectedFrom,
      sourceHash: candidate.sourceHash
    };
  }

  for (const candidate of candidates) {
    const fromScreenId = stableId("screen", routeKey(candidate.route));
    const screen = screens[fromScreenId];
    if (!screen) {
      continue;
    }

    const uniqueTargets = [...new Set(candidate.navigationTargets)];
    uniqueTargets.forEach((routeTarget, index) => {
      const normalizedTarget = routeTarget.startsWith("/")
        ? routeTarget
        : `/${routeTarget.replace(/^\//, "")}`;
      const actionId =
        screen.actionIds[index] ??
        (() => {
          const generatedActionId = stableId("action", routeKey(candidate.route), routeKey(routeTarget));
          if (!actions[generatedActionId]) {
            actions[generatedActionId] = {
              id: generatedActionId,
              screenId: fromScreenId,
              label: `Go to ${humanizeRoute(normalizedTarget)}`,
              kind: "navigate",
              sourcePath: candidate.relativePath,
              targetTransitionIds: [],
              status: "pending"
            };
            screen.actionIds.push(generatedActionId);
          }
          return generatedActionId;
        })();
      const candidateTargetId =
        routeToScreenId.get(normalizedTarget) ??
        screenKeyToId.get(routeKey(normalizedTarget)) ??
        screenKeyToId.get(routeKey(routeTarget));
      const transitionId = stableId(
        "transition",
        routeKey(candidate.route),
        routeKey(routeTarget),
        `${index + 1}`
      );
      transitions[transitionId] = {
        id: transitionId,
        fromScreenId,
        actionId,
        toScreenId: candidateTargetId,
        routeTarget: routeTarget,
        kind: /^https?:/.test(routeTarget) ? "link" : "navigate",
        status: "pending"
      };

      if (actions[actionId]) {
        actions[actionId].targetTransitionIds.push(transitionId);
      }
      screen.transitionIds.push(transitionId);
    });

    if (candidate.dialogs.length > 0) {
      candidate.dialogs.forEach((dialog) => {
        const transitionId = stableId("transition", routeKey(candidate.route), dialog);
        transitions[transitionId] = {
          id: transitionId,
          fromScreenId,
          kind: "open-dialog",
          routeTarget: dialog,
          status: "pending"
        };
        screen.transitionIds.push(transitionId);
      });
    }

    if (candidate.bottomSheets.length > 0) {
      candidate.bottomSheets.forEach((sheet) => {
        const transitionId = stableId("transition", routeKey(candidate.route), sheet);
        transitions[transitionId] = {
          id: transitionId,
          fromScreenId,
          kind: "open-bottom-sheet",
          routeTarget: sheet,
          status: "pending"
        };
        screen.transitionIds.push(transitionId);
      });
    }
  }

  const flowGroups = new Map<string, string[]>();
  for (const screen of Object.values(screens)) {
    const segments = screen.route.split("/").filter(Boolean);
    const group = segments[0] || "home";
    const list = flowGroups.get(group) ?? [];
    list.push(screen.id);
    flowGroups.set(group, list);
  }

  for (const [group, screenIds] of [...flowGroups.entries()].sort(([left], [right]) =>
    left.localeCompare(right)
  )) {
    const orderedScreenIds = [...screenIds].sort((left, right) =>
      screens[left].route.localeCompare(screens[right].route)
    );
    const transitionIds = orderedScreenIds.flatMap((screenId) => screens[screenId].transitionIds);
    const flowId = stableId("flow", group);
    flows[flowId] = {
      id: flowId,
      name: group,
      orderedScreenIds,
      transitionIds,
      narrationVariants: [...DEFAULT_VARIANTS],
      status: "pending"
    };
  }

  return {
    screens,
    states,
    actions,
    transitions,
    flows
  };
}

export async function scanProjectGraph(
  context: AppWalkBuildContext,
  logger: Logger
): Promise<Pick<
  ManifestBundle,
  "screens" | "states" | "actions" | "transitions" | "flows"
>> {
  const targetRoot = context.targetRoot;
  const absoluteFiles = await walkSourceFiles(targetRoot);
  logger.info("Scanning source files", { fileCount: absoluteFiles.length, targetRoot });

  const candidates: SourceScreenCandidate[] = [];
  for (const absolutePath of absoluteFiles.sort()) {
    const relativePath = relativePosixPath(targetRoot, absolutePath);
    const content = await readFile(absolutePath, "utf8");
    if (!shouldTreatAsScreen(relativePath, content)) {
      continue;
    }

    const candidate = extractCandidateData(relativePath, content, context.config.targets.platforms);
    candidate.absolutePath = absolutePath;
    candidates.push(candidate);
  }

  if (candidates.length === 0) {
    const fallbackId = stableId("screen", "home");
    return {
      screens: {
        [fallbackId]: {
          id: fallbackId,
          route: "/",
          componentPath: "unknown",
          title: "Home",
          platformSupport: context.config.targets.platforms,
          stateIds: [stableId("state", "home", "default")],
          actionIds: [],
          transitionIds: [],
          deepLinks: [],
          dialogIds: [],
          bottomSheetIds: [],
          formIds: [],
          validationSchemas: [],
          ctaLabels: [],
          status: "pending",
          detectedFrom: "fallback",
          sourceHash: hashContent(timestamp())
        }
      },
      states: {
        [stableId("state", "home", "default")]: {
          id: stableId("state", "home", "default"),
          screenId: fallbackId,
          name: "default",
          type: "default",
          description: "Fallback home state",
          status: "pending"
        }
      },
      actions: {},
      transitions: {},
      flows: {
        [stableId("flow", "home")]: {
          id: stableId("flow", "home"),
          name: "home",
          orderedScreenIds: [fallbackId],
          transitionIds: [],
          narrationVariants: [...DEFAULT_VARIANTS],
          status: "pending"
        }
      }
    };
  }

  const graph = candidateToGraph(candidates);
  logger.info("Static analysis completed", {
    screens: Object.keys(graph.screens).length,
    states: Object.keys(graph.states).length,
    actions: Object.keys(graph.actions).length,
    transitions: Object.keys(graph.transitions).length,
    flows: Object.keys(graph.flows).length
  });
  return graph;
}
