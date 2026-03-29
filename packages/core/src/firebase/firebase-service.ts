import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { applicationDefault, cert, getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";
import type { AppWalkBuildContext } from "../context";
import { DEFAULT_FIREBASE_COLLECTIONS } from "../constants";
import { saveFirebaseConnection } from "../config";
import { buildManifestBundle } from "../export/manifest-builder";
import type {
  AppWalkConfig,
  AssetRecord,
  FirebaseConnectionStatus,
  ManifestBundle
} from "../schemas";
import { hashFile } from "../utils/hash";
import type { Logger } from "../utils/logger";
import { ensureDirectory, exists, readJsonFile, writeJsonFile } from "../utils/fs";
import { getFirebaseCliAuthState } from "./firebase-cli";

interface FirebaseBackend {
  authMethod: FirebaseConnectionStatus["authMethod"];
  bucket: string;
  projectId: string;
  getDocument(documentPath: string): Promise<Record<string, unknown> | undefined>;
  setDocument(documentPath: string, value: Record<string, unknown>): Promise<void>;
  listDocuments(collectionPath: string): Promise<Array<Record<string, unknown>>>;
  uploadFile(
    localPath: string,
    objectPath: string,
    metadata: Record<string, string>
  ): Promise<{ storagePath: string; publicUrl: string }>;
  downloadFile(objectPath: string, localPath: string): Promise<void>;
}

type FirebaseCollections = {
  projects: string;
  screens: string;
  flows: string;
  assets: string;
  presentations: string;
};

function projectBasePath(projectId: string, collections: FirebaseCollections = DEFAULT_FIREBASE_COLLECTIONS): string {
  return `${collections.projects}/${projectId}`;
}

function toFirestoreValue(value: unknown): Record<string, unknown> {
  if (value === null || value === undefined) {
    return { nullValue: null };
  }
  if (typeof value === "string") {
    return { stringValue: value };
  }
  if (typeof value === "boolean") {
    return { booleanValue: value };
  }
  if (typeof value === "number") {
    if (Number.isInteger(value)) {
      return { integerValue: value.toString() };
    }
    return { doubleValue: value };
  }
  if (Array.isArray(value)) {
    return {
      arrayValue: {
        values: value.map((entry) => toFirestoreValue(entry))
      }
    };
  }
  if (typeof value === "object") {
    return {
      mapValue: {
        fields: Object.fromEntries(
          Object.entries(value as Record<string, unknown>).map(([key, entry]) => [
            key,
            toFirestoreValue(entry)
          ])
        )
      }
    };
  }

  return { stringValue: String(value) };
}

function fromFirestoreValue(value: Record<string, unknown> | undefined): unknown {
  if (!value) {
    return undefined;
  }
  if ("stringValue" in value) {
    return value.stringValue;
  }
  if ("booleanValue" in value) {
    return value.booleanValue;
  }
  if ("integerValue" in value) {
    return Number(value.integerValue);
  }
  if ("doubleValue" in value) {
    return Number(value.doubleValue);
  }
  if ("nullValue" in value) {
    return null;
  }
  if ("arrayValue" in value) {
    const values = (value.arrayValue as { values?: Array<Record<string, unknown>> }).values ?? [];
    return values.map((entry) => fromFirestoreValue(entry));
  }
  if ("mapValue" in value) {
    const fields = (value.mapValue as { fields?: Record<string, Record<string, unknown>> }).fields ?? {};
    return Object.fromEntries(
      Object.entries(fields).map(([key, entry]) => [key, fromFirestoreValue(entry)])
    );
  }
  return undefined;
}

function fromFirestoreDocument(document: Record<string, unknown>): Record<string, unknown> {
  const fields = (document.fields as Record<string, Record<string, unknown>> | undefined) ?? {};
  return Object.fromEntries(
    Object.entries(fields).map(([key, entry]) => [key, fromFirestoreValue(entry)])
  );
}

async function createAdminBackend(config: AppWalkConfig): Promise<FirebaseBackend | undefined> {
  if (!config.firebase?.projectId || !config.firebase.storageBucket) {
    return undefined;
  }

  const appName = `appwalk-${config.firebase.projectId}`;
  const existing = getApps().find((app) => app.name === appName);
  const app =
    existing ??
    initializeApp(
      {
        credential: config.firebase.serviceAccountPath
          ? cert(await readJsonFile<Record<string, string>>(config.firebase.serviceAccountPath))
          : applicationDefault(),
        storageBucket: config.firebase.storageBucket,
        projectId: config.firebase.projectId
      },
      appName
    );

  const firestore = getFirestore(app);
  const bucket = getStorage(app).bucket(config.firebase.storageBucket);

  return {
    authMethod: config.firebase.serviceAccountPath ? "service-account" : "application-default",
    bucket: config.firebase.storageBucket,
    projectId: config.firebase.projectId,
    async getDocument(documentPath) {
      const snapshot = await firestore.doc(documentPath).get();
      return snapshot.exists ? (snapshot.data() as Record<string, unknown>) : undefined;
    },
    async setDocument(documentPath, value) {
      await firestore.doc(documentPath).set(value, { merge: true });
    },
    async listDocuments(collectionPath) {
      const snapshot = await firestore.collection(collectionPath).get();
      return snapshot.docs.map((doc) => doc.data() as Record<string, unknown>);
    },
    async uploadFile(localPath, objectPath, metadata) {
      await bucket.upload(localPath, {
        destination: objectPath,
        metadata: {
          metadata
        }
      });
      return {
        storagePath: `gs://${config.firebase!.storageBucket}/${objectPath}`,
        publicUrl: `gs://${config.firebase!.storageBucket}/${objectPath}`
      };
    },
    async downloadFile(objectPath, localPath) {
      await ensureDirectory(path.dirname(localPath));
      await bucket.file(objectPath).download({ destination: localPath });
    }
  };
}

function firestoreRestUrl(projectId: string, suffix: string): string {
  return `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/${suffix}`;
}

function storageRestUrl(bucket: string, objectPath?: string): string {
  const encoded = objectPath ? `/${encodeURIComponent(objectPath)}` : "";
  return `https://storage.googleapis.com/storage/v1/b/${bucket}/o${encoded}`;
}

async function createCliBackend(config: AppWalkConfig): Promise<FirebaseBackend | undefined> {
  if (!config.firebase?.projectId || !config.firebase.storageBucket) {
    return undefined;
  }

  const cliAuth = await getFirebaseCliAuthState();
  if (!cliAuth.loggedIn || !cliAuth.accessToken) {
    return undefined;
  }

  const authHeaders = {
    Authorization: `Bearer ${cliAuth.accessToken}`
  };

  return {
    authMethod: "cli-login",
    bucket: config.firebase.storageBucket,
    projectId: config.firebase.projectId,
    async getDocument(documentPath) {
      const response = await fetch(firestoreRestUrl(config.firebase!.projectId!, documentPath), {
        headers: authHeaders
      });
      if (response.status === 404) {
        return undefined;
      }
      const json = (await response.json()) as Record<string, unknown>;
      return fromFirestoreDocument(json);
    },
    async setDocument(documentPath, value) {
      await fetch(firestoreRestUrl(config.firebase!.projectId!, documentPath), {
        method: "PATCH",
        headers: {
          ...authHeaders,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          fields: Object.fromEntries(
            Object.entries(value).map(([key, entry]) => [key, toFirestoreValue(entry)])
          )
        })
      });
    },
    async listDocuments(collectionPath) {
      const response = await fetch(firestoreRestUrl(config.firebase!.projectId!, collectionPath), {
        headers: authHeaders
      });
      if (response.status === 404) {
        return [];
      }
      const json = (await response.json()) as { documents?: Array<Record<string, unknown>> };
      return (json.documents ?? []).map((document) => fromFirestoreDocument(document));
    },
    async uploadFile(localPath, objectPath, metadata) {
      const existsResponse = await fetch(storageRestUrl(config.firebase!.storageBucket!, objectPath), {
        headers: authHeaders
      });
      if (existsResponse.ok) {
        return {
          storagePath: `gs://${config.firebase!.storageBucket}/${objectPath}`,
          publicUrl: `gs://${config.firebase!.storageBucket}/${objectPath}`
        };
      }

      const buffer = await readFile(localPath);
      const uploadResponse = await fetch(
        `https://storage.googleapis.com/upload/storage/v1/b/${config.firebase!.storageBucket}/o?uploadType=media&name=${encodeURIComponent(objectPath)}`,
        {
          method: "POST",
          headers: {
            ...authHeaders,
            "Content-Type": "application/octet-stream"
          },
          body: buffer
        }
      );
      if (!uploadResponse.ok) {
        throw new Error(`Storage upload failed for ${objectPath}`);
      }

      await fetch(storageRestUrl(config.firebase!.storageBucket!, objectPath), {
        method: "PATCH",
        headers: {
          ...authHeaders,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          metadata
        })
      });

      return {
        storagePath: `gs://${config.firebase!.storageBucket}/${objectPath}`,
        publicUrl: `gs://${config.firebase!.storageBucket}/${objectPath}`
      };
    },
    async downloadFile(objectPath, localPath) {
      const response = await fetch(
        `https://storage.googleapis.com/storage/v1/b/${config.firebase!.storageBucket}/o/${encodeURIComponent(objectPath)}?alt=media`,
        {
          headers: authHeaders
        }
      );
      if (!response.ok) {
        throw new Error(`Unable to download ${objectPath}`);
      }

      const buffer = Buffer.from(await response.arrayBuffer());
      await ensureDirectory(path.dirname(localPath));
      await writeFile(localPath, buffer);
    }
  };
}

async function resolveBackend(config: AppWalkConfig): Promise<FirebaseBackend> {
  if (config.firebase?.serviceAccountPath || config.firebase?.useApplicationDefaultCredentials) {
    const adminBackend = await createAdminBackend(config);
    if (adminBackend) {
      return adminBackend;
    }
  }

  const cliBackend = await createCliBackend(config);
  if (cliBackend) {
    return cliBackend;
  }

  const adminBackend = await createAdminBackend(config);
  if (adminBackend) {
    return adminBackend;
  }

  throw new Error(
    "Firebase is not connected. Configure a service account, application default credentials, or CLI login."
  );
}

function syncCollections(config: AppWalkConfig): FirebaseCollections {
  return {
    ...DEFAULT_FIREBASE_COLLECTIONS,
    ...config.firebase?.metadataCollections
  };
}

function firestoreDocsForBundle(bundle: ManifestBundle, config: AppWalkConfig): Array<[string, Record<string, unknown>]> {
  const collections = syncCollections(config);
  const basePath = projectBasePath(bundle.project.id, collections);
  const docs: Array<[string, Record<string, unknown>]> = [
    [
      basePath,
      {
        ...bundle.project,
        updatedAt: bundle.build.timestamp
      }
    ],
    [
      `${basePath}/builds/${bundle.build.id}`,
      {
        ...bundle.build,
        screenIds: Object.keys(bundle.screens),
        stateIds: Object.keys(bundle.states),
        actionIds: Object.keys(bundle.actions),
        transitionIds: Object.keys(bundle.transitions),
        flowIds: Object.keys(bundle.flows),
        assetIds: Object.keys(bundle.assets),
        narrationIds: Object.keys(bundle.narrations),
        presentationIds: Object.keys(bundle.presentations)
      }
    ]
  ];

  const typedCollections: Array<[string, Record<string, Record<string, unknown>>]> = [
    [`${basePath}/${collections.screens}`, bundle.screens as Record<string, Record<string, unknown>>],
    [`${basePath}/states`, bundle.states as Record<string, Record<string, unknown>>],
    [`${basePath}/actions`, bundle.actions as Record<string, Record<string, unknown>>],
    [`${basePath}/transitions`, bundle.transitions as Record<string, Record<string, unknown>>],
    [`${basePath}/${collections.flows}`, bundle.flows as Record<string, Record<string, unknown>>],
    [`${basePath}/${collections.assets}`, bundle.assets as Record<string, Record<string, unknown>>],
    [`${basePath}/narrations`, bundle.narrations as Record<string, Record<string, unknown>>],
    [`${basePath}/${collections.presentations}`, bundle.presentations as Record<string, Record<string, unknown>>]
  ];

  for (const [collectionPath, records] of typedCollections) {
    for (const [id, value] of Object.entries(records)) {
      docs.push([`${collectionPath}/${id}`, value]);
    }
  }

  docs.push([
    `${basePath}/builds/${bundle.build.id}/exports/appMap`,
    bundle.appMap as unknown as Record<string, unknown>
  ]);
  docs.push([
    `${basePath}/builds/${bundle.build.id}/exports/screens`,
    { ids: Object.keys(bundle.screens) }
  ]);
  docs.push([
    `${basePath}/builds/${bundle.build.id}/exports/flows`,
    { ids: Object.keys(bundle.flows) }
  ]);
  docs.push([
    `${basePath}/builds/${bundle.build.id}/exports/assets`,
    { ids: Object.keys(bundle.assets) }
  ]);

  return docs;
}

async function uploadAssets(
  backend: FirebaseBackend,
  context: AppWalkBuildContext,
  bundle: ManifestBundle,
  logger: Logger
): Promise<Record<string, AssetRecord>> {
  const collections = syncCollections(context.config);
  const basePath = projectBasePath(bundle.project.id, collections);
  const assets: Record<string, AssetRecord> = { ...bundle.assets };

  for (const asset of Object.values(assets).sort((left, right) => left.id.localeCompare(right.id))) {
    if (!(await exists(asset.localPath))) {
      continue;
    }

    const hashPath = `${basePath}/assetHashes/${asset.hash}`;
    const knownHash = await backend.getDocument(hashPath);
    if (knownHash?.storagePath && typeof knownHash.storagePath === "string") {
      assets[asset.id] = {
        ...asset,
        storagePath: knownHash.storagePath,
        publicUrl: typeof knownHash.publicUrl === "string" ? knownHash.publicUrl : knownHash.storagePath,
        status: "synced"
      };
      continue;
    }

    const objectPath = (() => {
      switch (asset.kind) {
        case "audio":
          return `walkthroughs/${bundle.project.id}/${bundle.build.id}/audio/${path.basename(asset.localPath)}`;
        case "clip":
          return `walkthroughs/${bundle.project.id}/${bundle.build.id}/clips/${path.basename(asset.localPath)}`;
        case "thumbnail":
          return `walkthroughs/${bundle.project.id}/${bundle.build.id}/thumbnails/${path.basename(asset.localPath)}`;
        default:
          return `walkthroughs/${bundle.project.id}/${bundle.build.id}/screens/${path.basename(asset.localPath)}`;
      }
    })();

    logger.info("Uploading asset", { assetId: asset.id, objectPath });
    const uploaded = await backend.uploadFile(asset.localPath, objectPath, {
      screenId: asset.metadata.screenId ?? "",
      flowId: asset.metadata.flowId ?? "",
      variant: asset.metadata.variant,
      resolution: asset.metadata.resolution,
      platform: asset.metadata.platform,
      timestamp: asset.metadata.timestamp
    });

    assets[asset.id] = {
      ...asset,
      storagePath: uploaded.storagePath,
      publicUrl: uploaded.publicUrl,
      hash: await hashFile(asset.localPath),
      status: "synced"
    };

    await backend.setDocument(hashPath, {
      hash: asset.hash,
      storagePath: uploaded.storagePath,
      publicUrl: uploaded.publicUrl,
      assetId: asset.id,
      updatedAt: bundle.build.timestamp
    });
  }

  return assets;
}

function syncedBundle(context: AppWalkBuildContext, bundle: ManifestBundle): ManifestBundle {
  const build: ManifestBundle["build"] = {
    ...bundle.build,
    captureStatus:
      bundle.build.captureStatus === "failed" ? "failed" : "synced",
    narrationStatus:
      bundle.build.narrationStatus === "failed" ? "failed" : "synced",
    assetStatus:
      bundle.build.assetStatus === "failed" ? "failed" : "synced"
  };

  return buildManifestBundle({
    context,
    build,
    screens: Object.fromEntries(
      Object.entries(bundle.screens).map(([id, record]) => [id, { ...record, status: "synced" }])
    ),
    states: Object.fromEntries(
      Object.entries(bundle.states).map(([id, record]) => [id, { ...record, status: "synced" }])
    ),
    actions: Object.fromEntries(
      Object.entries(bundle.actions).map(([id, record]) => [id, { ...record, status: "synced" }])
    ),
    transitions: Object.fromEntries(
      Object.entries(bundle.transitions).map(([id, record]) => [id, { ...record, status: "synced" }])
    ),
    flows: Object.fromEntries(
      Object.entries(bundle.flows).map(([id, record]) => [id, { ...record, status: "synced" }])
    ),
    narrations: Object.fromEntries(
      Object.entries(bundle.narrations).map(([id, record]) => [id, { ...record, status: "synced" }])
    ),
    assets: Object.fromEntries(
      Object.entries(bundle.assets).map(([id, record]) => [id, { ...record, status: "synced" }])
    ),
    presentations: bundle.presentations
  });
}

export async function getFirebaseConnectionStatus(
  config: AppWalkConfig
): Promise<FirebaseConnectionStatus> {
  const details: string[] = [];
  const cliAuth = await getFirebaseCliAuthState();

  if (!config.firebase?.projectId) {
    details.push("No Firebase projectId configured.");
  }
  if (!config.firebase?.storageBucket) {
    details.push("No Firebase storage bucket configured.");
  }

  if (config.firebase?.serviceAccountPath) {
    details.push(`Service account: ${config.firebase.serviceAccountPath}`);
  }

  if (config.firebase?.useApplicationDefaultCredentials) {
    details.push("Application default credentials enabled.");
  }

  if (cliAuth.loggedIn) {
    details.push(`CLI login active for ${cliAuth.email ?? "unknown account"}.`);
  }

  const authMethod = config.firebase?.serviceAccountPath
    ? "service-account"
    : config.firebase?.useApplicationDefaultCredentials
      ? "application-default"
      : cliAuth.loggedIn
        ? "cli-login"
        : "none";

  return {
    connected: Boolean(config.firebase?.projectId && config.firebase?.storageBucket && authMethod !== "none"),
    projectId: config.firebase?.projectId,
    storageBucket: config.firebase?.storageBucket,
    region: config.firebase?.region,
    authMethod,
    details
  };
}

export async function initializeFirebaseProject(
  config: AppWalkConfig,
  rootPath: string
): Promise<string> {
  if (!config.firebase) {
    throw new Error("Firebase settings are not configured in appwalk.config.json or environment.");
  }
  return await saveFirebaseConnection(rootPath, {
    ...config.firebase,
    projectId: config.firebase.projectId ?? config.projectId,
    storageBucket:
      config.firebase.storageBucket ??
      `${config.firebase.projectId ?? config.projectId}.appspot.com`,
    metadataCollections: {
      ...DEFAULT_FIREBASE_COLLECTIONS,
      ...config.firebase.metadataCollections
    }
  });
}

export async function uploadBundleToFirebase(
  context: AppWalkBuildContext,
  bundle: ManifestBundle,
  logger: Logger
): Promise<ManifestBundle> {
  const backend = await resolveBackend(context.config);
  const uploadedAssets = await uploadAssets(backend, context, bundle, logger);
  const synced = syncedBundle(context, {
    ...bundle,
    assets: uploadedAssets
  });

  const docs = firestoreDocsForBundle(synced, context.config);
  for (const [documentPath, value] of docs) {
    await backend.setDocument(documentPath, value);
  }

  return synced;
}

export async function pullFirebaseBundle(
  context: AppWalkBuildContext,
  logger: Logger
): Promise<ManifestBundle> {
  const backend = await resolveBackend(context.config);
  const collections = syncCollections(context.config);
  const basePath = projectBasePath(context.project.id, collections);
  const remoteProject = await backend.getDocument(basePath);
  const remoteBuild = await backend.getDocument(`${basePath}/builds/${context.build.id}`);
  if (!remoteProject || !remoteBuild) {
    throw new Error(`Remote walkthrough build ${context.build.id} not found for project ${context.project.id}.`);
  }

  const screens = Object.fromEntries(
    (await backend.listDocuments(`${basePath}/${collections.screens}`)).map((value) => [String(value.id), value])
  );
  const states = Object.fromEntries(
    (await backend.listDocuments(`${basePath}/states`)).map((value) => [String(value.id), value])
  );
  const actions = Object.fromEntries(
    (await backend.listDocuments(`${basePath}/actions`)).map((value) => [String(value.id), value])
  );
  const transitions = Object.fromEntries(
    (await backend.listDocuments(`${basePath}/transitions`)).map((value) => [String(value.id), value])
  );
  const flows = Object.fromEntries(
    (await backend.listDocuments(`${basePath}/${collections.flows}`)).map((value) => [String(value.id), value])
  );
  const assets = Object.fromEntries(
    (await backend.listDocuments(`${basePath}/${collections.assets}`)).map((value) => [String(value.id), value])
  ) as Record<string, AssetRecord>;
  const narrations = Object.fromEntries(
    (await backend.listDocuments(`${basePath}/narrations`)).map((value) => [String(value.id), value])
  );
  const presentations = Object.fromEntries(
    (await backend.listDocuments(`${basePath}/${collections.presentations}`)).map((value) => [String(value.id), value])
  );

  for (const asset of Object.values(assets)) {
    if (!asset.storagePath) {
      continue;
    }
    const objectPath = asset.storagePath.replace(`gs://${backend.bucket}/`, "");
    const localPath = path.join(context.buildRoot, asset.kind === "audio" ? "audio" : asset.kind === "clip" ? "clips" : asset.kind === "thumbnail" ? "thumbnails" : "screens", path.basename(objectPath));
    logger.info("Downloading asset", { assetId: asset.id, objectPath });
    await backend.downloadFile(objectPath, localPath);
    asset.localPath = localPath;
  }

  const bundle = buildManifestBundle({
    context: {
      ...context,
      project: remoteProject as ManifestBundle["project"],
      build: remoteBuild as ManifestBundle["build"]
    },
    build: remoteBuild as ManifestBundle["build"],
    screens: screens as ManifestBundle["screens"],
    states: states as ManifestBundle["states"],
    actions: actions as ManifestBundle["actions"],
    transitions: transitions as ManifestBundle["transitions"],
    flows: flows as ManifestBundle["flows"],
    assets: assets as ManifestBundle["assets"],
    narrations: narrations as ManifestBundle["narrations"],
    presentations: presentations as ManifestBundle["presentations"]
  });

  await writeJsonFile(path.join(context.buildRoot, "firebase.pull.cache.json"), {
    pulledAt: new Date().toISOString(),
    buildId: bundle.build.id
  });
  return bundle;
}
