import path from "node:path";
import type { AppWalkBuildContext } from "../context";
import type { AssetRecord, ManifestBundle, ScreenRecord } from "../schemas";
import { writeTextFile } from "../utils/fs";

function css(): string {
  return `
    :root {
      --bg: #f4efe6;
      --panel: #fffaf1;
      --line: #d7c7aa;
      --ink: #1d1a16;
      --accent: #c74e2d;
      --muted: #766858;
      --pill: #f0dfbf;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: Georgia, "Times New Roman", serif;
      background:
        radial-gradient(circle at top left, rgba(199, 78, 45, 0.14), transparent 30%),
        linear-gradient(180deg, #fbf4e6 0%, #efe7d7 100%);
      color: var(--ink);
    }
    main { max-width: 1180px; margin: 0 auto; padding: 32px; }
    .hero { display: grid; gap: 16px; margin-bottom: 24px; }
    .eyebrow {
      display: inline-flex; width: fit-content; padding: 6px 10px;
      border: 1px solid var(--line); border-radius: 999px; background: var(--pill);
      letter-spacing: 0.08em; font-size: 12px; text-transform: uppercase;
    }
    .grid { display: grid; gap: 18px; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); }
    .card {
      border: 1px solid var(--line); border-radius: 18px; background: rgba(255, 250, 241, 0.9);
      box-shadow: 0 20px 40px rgba(42, 28, 13, 0.08); overflow: hidden;
    }
    .frame {
      aspect-ratio: 16 / 10;
      background:
        linear-gradient(135deg, rgba(199,78,45,0.14), transparent 60%),
        linear-gradient(180deg, #ffffff, #f5ebd8);
      border-bottom: 1px solid var(--line);
      display: grid; place-items: center;
      padding: 20px;
    }
    .title { font-size: 26px; margin: 0; }
    .meta { color: var(--muted); font-size: 14px; margin: 0; }
    .body { padding: 18px; display: grid; gap: 12px; }
    .row { display: flex; gap: 8px; flex-wrap: wrap; }
    .pill {
      display: inline-flex; align-items: center; gap: 6px; padding: 6px 10px; border-radius: 999px;
      background: var(--pill); border: 1px solid var(--line); font-size: 12px;
    }
    ul { margin: 0; padding-left: 18px; }
    a { color: var(--accent); text-decoration: none; }
    .cover {
      padding: 28px;
      background:
        linear-gradient(160deg, rgba(199,78,45,0.16), transparent 55%),
        linear-gradient(120deg, rgba(10,46,78,0.12), transparent 60%);
      border-radius: 18px;
      border: 1px solid var(--line);
    }
  `;
}

function screenCard(screen: ScreenRecord, bundle: ManifestBundle, thumbnailAsset?: AssetRecord): string {
  const actions = screen.actionIds.map((id) => bundle.actions[id]?.label).filter(Boolean);
  const transitions = screen.transitionIds
    .map((id) => bundle.transitions[id])
    .filter(Boolean)
    .map((transition) => transition.toScreenId ? bundle.screens[transition.toScreenId]?.title ?? transition.routeTarget : transition.routeTarget)
    .filter(Boolean);
  const assetImage = thumbnailAsset?.localPath
    ? `<img src="../${path.relative(path.join(bundle.build.buildRoot, "storyboard"), thumbnailAsset.localPath).split(path.sep).join("/")}" alt="${screen.title}" style="width:100%;height:100%;object-fit:cover;border-radius:12px;" />`
    : `<div>
        <div class="eyebrow">${screen.id}</div>
        <h2 class="title">${screen.title}</h2>
        <p class="meta">${screen.route}</p>
      </div>`;

  return `
    <article class="card">
      <div class="frame">${assetImage}</div>
      <div class="body">
        <div>
          <h2 class="title">${screen.title}</h2>
          <p class="meta">${screen.route} • ${screen.componentPath}</p>
        </div>
        <div class="row">${screen.platformSupport.map((platform) => `<span class="pill">${platform}</span>`).join("")}</div>
        <div>
          <strong>Actions</strong>
          <ul>${actions.length > 0 ? actions.map((action) => `<li>${action}</li>`).join("") : "<li>No CTA detected</li>"}</ul>
        </div>
        <div>
          <strong>Transitions</strong>
          <ul>${transitions.length > 0 ? transitions.map((transition) => `<li>${transition}</li>`).join("") : "<li>No transition detected</li>"}</ul>
        </div>
      </div>
    </article>
  `;
}

export async function renderStoryboard(
  context: AppWalkBuildContext,
  bundle: ManifestBundle
): Promise<{ indexPath: string; screenPages: Record<string, string> }> {
  const screenPages: Record<string, string> = {};
  const thumbnailAssets = Object.values(bundle.assets).filter((asset) => asset.kind === "thumbnail");
  const thumbnailMap = new Map(thumbnailAssets.map((asset) => [asset.metadata.screenId, asset]));

  for (const screen of Object.values(bundle.screens).sort((left, right) => left.route.localeCompare(right.route))) {
    const pagePath = path.join(context.buildRoot, "storyboard", `${screen.id}.html`);
    const html = `
      <!doctype html>
      <html lang="en">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <title>${screen.title}</title>
          <style>${css()}</style>
        </head>
        <body>
          <main>
            <section class="cover">
              <div class="eyebrow">AppWalk Screen Preview</div>
              <h1 class="title">${screen.title}</h1>
              <p class="meta">${screen.route} • ${screen.componentPath}</p>
            </section>
            <section style="margin-top:24px;">
              ${screenCard(screen, bundle, thumbnailMap.get(screen.id))}
            </section>
          </main>
        </body>
      </html>
    `;
    await writeTextFile(pagePath, html);
    screenPages[screen.id] = pagePath;
  }

  const indexPath = path.join(context.buildRoot, "storyboard", "index.html");
  const html = `
    <!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>${bundle.project.name} storyboard</title>
        <style>${css()}</style>
      </head>
      <body>
        <main>
          <section class="cover">
            <div class="eyebrow">Walkthrough Build</div>
            <h1 class="title">${bundle.project.name}</h1>
            <p class="meta">${bundle.build.id} • ${bundle.build.timestamp}</p>
          </section>
          <section class="hero">
            <p class="meta">
              ${bundle.appMap.summary.screenCount} screens •
              ${bundle.appMap.summary.flowCount} flows •
              ${bundle.appMap.summary.assetCount} assets •
              ${bundle.appMap.summary.narrationCount} narrations
            </p>
          </section>
          <section class="grid">
            ${Object.values(bundle.screens)
              .sort((left, right) => left.route.localeCompare(right.route))
              .map((screen) => screenCard(screen, bundle, thumbnailMap.get(screen.id)))
              .join("")}
          </section>
        </main>
      </body>
    </html>
  `;

  await writeTextFile(indexPath, html);
  return {
    indexPath,
    screenPages
  };
}
