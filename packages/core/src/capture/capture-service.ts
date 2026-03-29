import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import type { AppWalkBuildContext } from "../context";
import type { AssetRecord, CaptureSource, ManifestBundle, Platform } from "../schemas";
import { hashFile } from "../utils/hash";
import { stableId } from "../utils/ids";
import type { Logger } from "../utils/logger";
import { runCommand } from "../utils/process";
import { copyFileIfDifferent, ensureDirectory, exists, writeTextFile } from "../utils/fs";

async function waitForUrl(targetUrl: string, timeoutMs: number): Promise<boolean> {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    try {
      const response = await fetch(targetUrl);
      if (response.ok) {
        return true;
      }
    } catch {
      // Retry until timeout.
    }
    await new Promise((resolve) => setTimeout(resolve, 750));
  }
  return false;
}

function startServer(command: string, cwd: string): ChildProcess {
  return spawn(command, {
    cwd,
    shell: true,
    stdio: "ignore"
  });
}

async function resolveLiveCapture(
  context: AppWalkBuildContext,
  logger: Logger
): Promise<{ cleanup?: () => void; liveReady: boolean; reason?: string }> {
  const { baseUrl, startCommand, startCommandCwd, startCommandTimeoutMs } = context.config.capture;
  if (!baseUrl) {
    return {
      liveReady: false,
      reason: "capture.baseUrl is not configured"
    };
  }

  if (!startCommand) {
    const liveReady = await waitForUrl(baseUrl, startCommandTimeoutMs);
    return {
      liveReady,
      reason: liveReady
        ? undefined
        : `capture.baseUrl ${baseUrl} was not reachable within ${startCommandTimeoutMs}ms`
    };
  }

  logger.info("Starting capture server", { command: startCommand });
  const child = startServer(startCommand, path.resolve(startCommandCwd ?? context.targetRoot));
  const liveReady = await waitForUrl(baseUrl, startCommandTimeoutMs);
  return {
    liveReady,
    reason: liveReady
      ? undefined
      : `capture.startCommand completed without making ${baseUrl} reachable within ${startCommandTimeoutMs}ms`,
    cleanup: () => {
      child.kill();
    }
  };
}

function viewportForPlatform(context: AppWalkBuildContext, platform: Platform): { width: number; height: number } {
  return platform === "web" ? context.config.capture.desktopViewport : context.config.capture.mobileViewport;
}

async function capturePage(
  targetUrl: string,
  viewport: { width: number; height: number },
  outputPath: string
): Promise<void> {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport });
  await page.goto(targetUrl, { waitUntil: "networkidle" });
  await page.screenshot({ path: outputPath, fullPage: true });
  await browser.close();
}

async function captureNativeWithCommand(
  context: AppWalkBuildContext,
  screenId: string,
  route: string,
  platform: Platform,
  outputPath: string
): Promise<boolean> {
  const command = context.config.capture.nativeAdapterCommand;
  if (!command) {
    return false;
  }

  const result = await runCommand("sh", ["-lc", command], {
    cwd: context.targetRoot,
    env: {
      APPWALK_SCREEN_ID: screenId,
      APPWALK_ROUTE: route,
      APPWALK_PLATFORM: platform,
      APPWALK_OUTPUT: outputPath
    }
  });

  return result.code === 0 && (await exists(outputPath));
}

async function createClipFromScreenshots(
  context: AppWalkBuildContext,
  screenshots: string[],
  outputPath: string
): Promise<boolean> {
  if (screenshots.length === 0) {
    return false;
  }

  if (screenshots.length === 1) {
    const result = await runCommand(context.config.capture.ffmpegPath, [
      "-y",
      "-loop",
      "1",
      "-t",
      "3",
      "-i",
      screenshots[0],
      "-vf",
      "scale=1280:-2,format=yuv420p",
      outputPath
    ]);
    return result.code === 0;
  }

  const listPath = path.join(context.buildRoot, "clips", `${path.basename(outputPath)}.txt`);
  const manifest = screenshots
    .map((filePath) => `file '${filePath.replace(/'/g, "'\\''")}'\nduration 2`)
    .join("\n");
  await writeTextFile(listPath, `${manifest}\nfile '${screenshots[screenshots.length - 1].replace(/'/g, "'\\''")}'\n`);

  const result = await runCommand(context.config.capture.ffmpegPath, [
    "-y",
    "-f",
    "concat",
    "-safe",
    "0",
    "-i",
    listPath,
    "-vf",
    "fps=24,scale=1280:-2,format=yuv420p",
    outputPath
  ]);
  return result.code === 0;
}

function desiredLocalStatus(context: AppWalkBuildContext): "local-only" | "pending" {
  return context.config.mode === "local-only" ? "local-only" : "pending";
}

export async function captureBundleAssets(
  context: AppWalkBuildContext,
  bundle: ManifestBundle,
  logger: Logger
): Promise<Record<string, AssetRecord>> {
  const assets: Record<string, AssetRecord> = { ...bundle.assets };
  const { cleanup, liveReady, reason } = await resolveLiveCapture(context, logger);
  const storyboardRoot = path.join(context.buildRoot, "storyboard");
  const hasWebScreens = Object.values(bundle.screens).some((screen) => screen.platformSupport.includes("web"));

  if (!liveReady && hasWebScreens) {
    if (!context.config.capture.syntheticFallback) {
      throw new Error(
        reason
          ? `${reason}. Configure capture.baseUrl and optionally capture.startCommand, or enable capture.syntheticFallback.`
          : "Live web capture is unavailable. Configure capture.baseUrl and optionally capture.startCommand, or enable capture.syntheticFallback."
      );
    }

    logger.warn("Falling back to synthetic preview capture", {
      reason: reason ?? "live capture unavailable"
    });
  }

  try {
    for (const screen of Object.values(bundle.screens).sort((left, right) => left.route.localeCompare(right.route))) {
      for (const platform of screen.platformSupport) {
        const viewport = viewportForPlatform(context, platform);
        const screenshotRelativePath = path.join("screens", `${screen.id}.${platform}.png`);
        const screenshotPath = path.join(context.buildRoot, screenshotRelativePath);
        const thumbnailRelativePath = path.join("thumbnails", `${screen.id}.${platform}.png`);
        const thumbnailPath = path.join(context.buildRoot, thumbnailRelativePath);

        let captureSource: CaptureSource = "synthetic-preview";
        if (platform !== "web") {
          const nativeCaptured = await captureNativeWithCommand(
            context,
            screen.id,
            screen.route,
            platform,
            screenshotPath
          );
          if (nativeCaptured) {
            captureSource = "native-adapter";
          }
        }

        if (!(await exists(screenshotPath))) {
          if (platform === "web" && !liveReady && !context.config.capture.syntheticFallback) {
            throw new Error(
              reason
                ? `${reason}. Synthetic fallback is disabled for web capture.`
                : "Live web capture is unavailable and synthetic fallback is disabled."
            );
          }

          const screenPageUrl = liveReady && platform === "web" && context.config.capture.baseUrl
            ? new URL(`${context.config.capture.routePrefix}${screen.route}`.replace(/\/+/g, "/"), context.config.capture.baseUrl).toString()
            : pathToFileURL(path.join(storyboardRoot, `${screen.id}.html`)).toString();

          captureSource = liveReady && platform === "web" ? "live-app" : "synthetic-preview";
          await capturePage(screenPageUrl, viewport, screenshotPath);
        }

        await copyFileIfDifferent(screenshotPath, thumbnailPath);
        const [screenshotHash, thumbnailHash] = await Promise.all([
          hashFile(screenshotPath),
          hashFile(thumbnailPath)
        ]);

        const screenshotAssetId = stableId("asset", "screenshot", screen.id, platform);
        assets[screenshotAssetId] = {
          id: screenshotAssetId,
          buildId: bundle.build.id,
          projectId: bundle.project.id,
          kind: "screenshot",
          hash: screenshotHash,
          localPath: screenshotPath,
          metadata: {
            screenId: screen.id,
            variant: "default",
            resolution: `${viewport.width}x${viewport.height}`,
            platform,
            timestamp: bundle.build.timestamp
          },
          captureSource,
          status: desiredLocalStatus(context)
        };

        const thumbnailAssetId = stableId("asset", "thumbnail", screen.id, platform);
        assets[thumbnailAssetId] = {
          id: thumbnailAssetId,
          buildId: bundle.build.id,
          projectId: bundle.project.id,
          kind: "thumbnail",
          hash: thumbnailHash,
          localPath: thumbnailPath,
          metadata: {
            screenId: screen.id,
            variant: "default",
            resolution: `${viewport.width}x${viewport.height}`,
            platform,
            timestamp: bundle.build.timestamp
          },
          captureSource,
          status: desiredLocalStatus(context)
        };
      }
    }

    for (const flow of Object.values(bundle.flows).sort((left, right) => left.id.localeCompare(right.id))) {
      for (const platform of context.config.capture.platforms) {
        const screenshots = flow.orderedScreenIds
          .map((screenId) => assets[stableId("asset", "screenshot", screenId, platform)]?.localPath)
          .filter((value): value is string => Boolean(value));
        if (screenshots.length === 0) {
          continue;
        }

        const clipRelativePath = path.join("clips", `${flow.id}.${platform}.mp4`);
        const clipPath = path.join(context.buildRoot, clipRelativePath);
        await ensureDirectory(path.dirname(clipPath));
        const generated = await createClipFromScreenshots(context, screenshots, clipPath);
        if (!generated) {
          continue;
        }

        const clipAssetId = stableId("asset", "clip", flow.id, platform);
        assets[clipAssetId] = {
          id: clipAssetId,
          buildId: bundle.build.id,
          projectId: bundle.project.id,
          kind: "clip",
          hash: await hashFile(clipPath),
          localPath: clipPath,
          metadata: {
            flowId: flow.id,
            variant: "default",
            resolution: "1280x720",
            platform,
            timestamp: bundle.build.timestamp
          },
          captureSource: "synthetic-preview",
          status: desiredLocalStatus(context)
        };
      }
    }

    return assets;
  } finally {
    cleanup?.();
  }
}
