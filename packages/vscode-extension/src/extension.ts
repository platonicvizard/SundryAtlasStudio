import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import * as vscode from "vscode";
import type { FirebaseConnectionStatus, ManifestBundle } from "@appwalk/core";
import {
  captureWalkthrough,
  firebaseStatus,
  firebaseUpload,
  narrateWalkthrough,
  renderWalkthrough,
  scanWalkthrough
} from "@appwalk/core";

class AppWalkNode extends vscode.TreeItem {
  constructor(
    public readonly idValue: string,
    label: string,
    public readonly kind: "group" | "screen" | "state" | "flow" | "asset" | "sync",
    collapsibleState: vscode.TreeItemCollapsibleState,
    description?: string,
    tooltip?: string
  ) {
    super(label, collapsibleState);
    this.id = idValue;
    this.description = description;
    this.tooltip = tooltip;
  }
}

async function workspaceRoot(): Promise<string> {
  const folder = vscode.workspace.workspaceFolders?.[0];
  if (!folder) {
    throw new Error("Open a workspace folder to use SundryAtlasStudio.");
  }
  return folder.uri.fsPath;
}

async function loadLatestBuildId(rootPath: string): Promise<string | undefined> {
  const buildsRoot = path.join(rootPath, "output", "builds");
  const entries = await readdir(buildsRoot, { withFileTypes: true }).catch(() => []);
  return entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort((left, right) => right.localeCompare(left))[0];
}

async function loadBundle(rootPath: string, buildId?: string): Promise<ManifestBundle | undefined> {
  const resolvedBuildId = buildId ?? (await loadLatestBuildId(rootPath));
  if (!resolvedBuildId) {
    return undefined;
  }

  const filePath = path.join(rootPath, "output", "builds", resolvedBuildId, "manifest.bundle.json");
  const content = await readFile(filePath, "utf8").catch(() => undefined);
  return content ? (JSON.parse(content) as ManifestBundle) : undefined;
}

class AppWalkTreeProvider implements vscode.TreeDataProvider<AppWalkNode> {
  private readonly emitter = new vscode.EventEmitter<AppWalkNode | undefined | null>();
  readonly onDidChangeTreeData = this.emitter.event;
  private selectedBuildId?: string;
  private bundle?: ManifestBundle;
  private firebaseConnection?: FirebaseConnectionStatus;

  async refresh(rootPath: string): Promise<void> {
    this.bundle = await loadBundle(rootPath, this.selectedBuildId);
    this.firebaseConnection = await firebaseStatus({ targetRoot: rootPath }).catch(() => undefined);
    this.emitter.fire();
  }

  async setBuild(rootPath: string, buildId: string): Promise<void> {
    this.selectedBuildId = buildId;
    await this.refresh(rootPath);
  }

  async getBuildOptions(rootPath: string): Promise<string[]> {
    const buildsRoot = path.join(rootPath, "output", "builds");
    const entries = await readdir(buildsRoot, { withFileTypes: true }).catch(() => []);
    return entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort((left, right) => right.localeCompare(left));
  }

  getTreeItem(element: AppWalkNode): vscode.TreeItem {
    return element;
  }

  getChildren(element?: AppWalkNode): Thenable<AppWalkNode[]> {
    if (!this.bundle) {
      return Promise.resolve([]);
    }

    if (!element) {
      return Promise.resolve([
        new AppWalkNode(
          "screens",
          `Screens (${Object.keys(this.bundle.screens).length})`,
          "group",
          vscode.TreeItemCollapsibleState.Expanded
        ),
        new AppWalkNode(
          "states",
          `States (${Object.keys(this.bundle.states).length})`,
          "group",
          vscode.TreeItemCollapsibleState.Collapsed
        ),
        new AppWalkNode(
          "flows",
          `Flows (${Object.keys(this.bundle.flows).length})`,
          "group",
          vscode.TreeItemCollapsibleState.Collapsed
        ),
        new AppWalkNode(
          "assets",
          `Assets (${Object.keys(this.bundle.assets).length})`,
          "group",
          vscode.TreeItemCollapsibleState.Collapsed
        ),
        new AppWalkNode(
          "firebase",
          `Firebase Sync (${this.firebaseConnection?.connected ? "connected" : "offline"})`,
          "group",
          vscode.TreeItemCollapsibleState.Collapsed
        )
      ]);
    }

    switch (element.idValue) {
      case "screens":
        return Promise.resolve(
          Object.values(this.bundle.screens)
            .sort((left, right) => left.route.localeCompare(right.route))
            .map((screen) => {
              const node = new AppWalkNode(
                screen.id,
                screen.title,
                "screen",
                vscode.TreeItemCollapsibleState.None,
                screen.status,
                `${screen.route} • ${screen.componentPath}`
              );
              return node;
            })
        );
      case "states":
        return Promise.resolve(
          Object.values(this.bundle.states)
            .sort((left, right) => left.id.localeCompare(right.id))
            .map((state) => {
              const node = new AppWalkNode(
                state.id,
                `${state.screenId} / ${state.name}`,
                "state",
                vscode.TreeItemCollapsibleState.None,
                state.status,
                state.description
              );
              return node;
            })
        );
      case "flows":
        return Promise.resolve(
          Object.values(this.bundle.flows)
            .sort((left, right) => left.name.localeCompare(right.name))
            .map((flow) => {
              const node = new AppWalkNode(
                flow.id,
                flow.name,
                "flow",
                vscode.TreeItemCollapsibleState.None,
                flow.status,
                flow.orderedScreenIds.join(", ")
              );
              return node;
            })
        );
      case "assets":
        return Promise.resolve(
          Object.values(this.bundle.assets)
            .sort((left, right) => left.id.localeCompare(right.id))
            .map((asset) => {
              const node = new AppWalkNode(
                asset.id,
                asset.id,
                "asset",
                vscode.TreeItemCollapsibleState.None,
                asset.status,
                asset.localPath
              );
              return node;
            })
        );
      case "firebase":
        return Promise.resolve([
          new AppWalkNode(
            "firebase-project",
            this.firebaseConnection?.projectId ?? "Not connected",
            "sync",
            vscode.TreeItemCollapsibleState.None,
            this.firebaseConnection?.authMethod ?? "none",
            this.firebaseConnection?.details.join("\n") ?? "No Firebase connection detected."
          )
        ]);
      default:
        return Promise.resolve([]);
    }
  }
}

async function withProgress<T>(
  title: string,
  task: () => Promise<T>
): Promise<T> {
  return await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title
    },
    task
  );
}

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const rootPath = await workspaceRoot().catch(() => undefined);
  const provider = new AppWalkTreeProvider();
  context.subscriptions.push(vscode.window.registerTreeDataProvider("appwalkExplorer", provider));

  if (rootPath) {
    await provider.refresh(rootPath);
  }

  const refresh = async (): Promise<void> => {
    const root = await workspaceRoot();
    await provider.refresh(root);
  };

  context.subscriptions.push(
    vscode.commands.registerCommand("appwalk.scanProject", async () => {
      const root = await workspaceRoot();
      await withProgress("SundryAtlasStudio: scanning project", async () => {
        await scanWalkthrough({ targetRoot: root });
      });
      await provider.refresh(root);
    }),
    vscode.commands.registerCommand("appwalk.captureScreens", async () => {
      const root = await workspaceRoot();
      await withProgress("SundryAtlasStudio: capturing screens", async () => {
        await captureWalkthrough({ targetRoot: root });
      });
      await provider.refresh(root);
    }),
    vscode.commands.registerCommand("appwalk.generateNarration", async () => {
      const root = await workspaceRoot();
      await withProgress("SundryAtlasStudio: generating narration", async () => {
        await narrateWalkthrough({ targetRoot: root });
      });
      await provider.refresh(root);
    }),
    vscode.commands.registerCommand("appwalk.uploadToFirebase", async () => {
      const root = await workspaceRoot();
      await withProgress("SundryAtlasStudio: uploading to Firebase", async () => {
        await firebaseUpload({ targetRoot: root });
      });
      await provider.refresh(root);
    }),
    vscode.commands.registerCommand("appwalk.previewSyncStatus", async () => {
      const root = await workspaceRoot();
      const status = await firebaseStatus({ targetRoot: root });
      const message = [
        `connected=${status.connected}`,
        `projectId=${status.projectId ?? "n/a"}`,
        `bucket=${status.storageBucket ?? "n/a"}`,
        `auth=${status.authMethod}`
      ].join("\n");
      await vscode.window.showInformationMessage(message, { modal: true });
      await refresh();
    }),
    vscode.commands.registerCommand("appwalk.previewStoryboard", async () => {
      const root = await workspaceRoot();
      const bundle = await renderWalkthrough({ targetRoot: root });
      const storyboardPath = path.join(root, "output", "builds", bundle.build.id, "storyboard", "index.html");
      await vscode.env.openExternal(vscode.Uri.file(storyboardPath));
    }),
    vscode.commands.registerCommand("appwalk.switchBuildVersion", async () => {
      const root = await workspaceRoot();
      const builds = await provider.getBuildOptions(root);
      const selected = await vscode.window.showQuickPick(builds, {
        title: "Select SundryAtlasStudio build"
      });
      if (selected) {
        await provider.setBuild(root, selected);
      }
    })
  );
}

export function deactivate(): void {
  // No-op.
}
