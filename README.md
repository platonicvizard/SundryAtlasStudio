# SundryAtlasStudio

SundryAtlasStudio is a production-oriented walkthrough capture pipeline for React Native and web applications. This repository ships three integrated surfaces:

- a shared TypeScript core
- a Node CLI exposed as `appwalk`
- a VS Code extension for scan, capture, narration, storyboard preview, and Firebase sync

The pipeline crawls source files, builds a normalized application graph with stable ids, captures media, generates narration metadata and audio, exports player-ready JSON, and optionally syncs everything to Firebase.

## Architecture

Workspace packages:

- `packages/core`: config loading, schema validation, static analysis, capture, narration, export, and Firebase sync
- `packages/cli`: the `appwalk` command surface
- `packages/vscode-extension`: tree view, commands, and local build inspection

Output layout:

- `output/app-map.json`
- `output/screens.json`
- `output/flows.json`
- `output/assets.json`
- `output/states.json`
- `output/actions.json`
- `output/transitions.json`
- `output/narrations.json`
- `output/presentations/qa.json`
- `output/presentations/demo.json`
- `output/presentations/onboarding.json`
- `output/builds/<buildId>/...`

Every record is keyed by a stable id:

- `screen.home`
- `state.home.default`
- `flow.auth.login`
- `asset.screenshot.screen.home.web`
- `narration.qa.screen.home`

## Firebase model

Firestore collections:

- `walkthroughProjects/{projectId}`
- `walkthroughProjects/{projectId}/builds/{buildId}`
- `walkthroughProjects/{projectId}/screens/{screenId}`
- `walkthroughProjects/{projectId}/states/{stateId}`
- `walkthroughProjects/{projectId}/actions/{actionId}`
- `walkthroughProjects/{projectId}/transitions/{transitionId}`
- `walkthroughProjects/{projectId}/flows/{flowId}`
- `walkthroughProjects/{projectId}/assets/{assetId}`
- `walkthroughProjects/{projectId}/narrations/{narrationId}`
- `walkthroughProjects/{projectId}/presentations/{presentationId}`

Storage object prefixes:

- `walkthroughs/{projectId}/{buildId}/screens/`
- `walkthroughs/{projectId}/{buildId}/audio/`
- `walkthroughs/{projectId}/{buildId}/clips/`
- `walkthroughs/{projectId}/{buildId}/thumbnails/`

SundryAtlasStudio keeps `output/` authoritative. Firebase is a sync target, not the only source of truth.

Supported modes:

- `local-only`
- `firebase-sync`
- `hybrid`

The sync layer supports:

- incremental uploads
- hash-indexed deduplication
- resume behavior when assets already exist remotely

## Configuration

Copy [`appwalk.config.example.json`](/Users/lisandromartinez/projects/SundryGroup/SundryAtlasStudio/appwalk.config.example.json) to `appwalk.config.json` and update it for your app.

Minimal example:

```json
{
  "projectId": "my-app",
  "mode": "hybrid",
  "targets": {
    "projectRoot": ".",
    "platforms": ["web", "ios", "android"]
  },
  "firebase": {
    "projectId": "my-project",
    "storageBucket": "my-project.appspot.com",
    "region": "us-central1"
  },
  "capture": {
    "desktopViewport": { "width": 1440, "height": 1024 },
    "mobileViewport": { "width": 390, "height": 844 },
    "platforms": ["web", "ios", "android"],
    "baseUrl": "http://localhost:3000",
    "startCommand": "npm run dev",
    "startCommandCwd": ".",
    "syntheticFallback": true
  },
  "narration": {
    "provider": "system-say",
    "voice": "Samantha",
    "audioFormat": "aiff"
  }
}
```

Environment variables are also supported. See [`.env.example`](/Users/lisandromartinez/projects/SundryGroup/SundryAtlasStudio/.env.example).

## Firebase setup

SundryAtlasStudio supports Firebase connection metadata from:

- `appwalk.config.json`
- `.env`
- `firebase.json`
- `.firebaserc`
- `.appwalk/firebase.connection.json`
- service account credentials
- application default credentials
- Firebase CLI login

Recommended setups:

1. Service account
   Set `firebase.serviceAccountPath` or `GOOGLE_APPLICATION_CREDENTIALS`.
2. Application default credentials
   Set `firebase.useApplicationDefaultCredentials` to `true`.
3. CLI login
   Run `appwalk firebase login`, then `appwalk firebase connect`.

CLI commands:

```bash
appwalk firebase init
appwalk firebase login
appwalk firebase connect --project-id my-project --bucket my-project.appspot.com --region us-central1
appwalk firebase status
appwalk firebase upload --build-id build_2026_03_28_120000Z
appwalk firebase pull --build-id build_2026_03_28_120000Z
```

Notes:

- For admin SDK writes, service account or ADC is the strongest path.
- CLI login is also supported by a REST-based backend for metadata and asset sync.
- If Firebase is unavailable, local output still succeeds and sync status remains `local-only` or `failed`.

## CLI

Main commands:

```bash
appwalk scan
appwalk capture
appwalk narrate
appwalk render
appwalk export
appwalk doctor
```

Common options:

- `--target <path>`
- `--config <path>`
- `--build-id <id>`
- `--debug`

Typical workflow:

```bash
appwalk scan --target /path/to/app
appwalk capture --target /path/to/app --build-id build_2026_03_28_120000Z
appwalk narrate --target /path/to/app --build-id build_2026_03_28_120000Z
appwalk export --target /path/to/app --build-id build_2026_03_28_120000Z
appwalk firebase upload --target /path/to/app --build-id build_2026_03_28_120000Z
```

## VS Code extension

Commands:

- `SundryAtlasStudio: Scan Project`
- `SundryAtlasStudio: Capture Screens`
- `SundryAtlasStudio: Generate Narration`
- `SundryAtlasStudio: Upload Walkthrough to Firebase`
- `SundryAtlasStudio: Preview Firebase Sync Status`
- `SundryAtlasStudio: Preview Storyboard`
- `SundryAtlasStudio: Switch Build Version`

Live web capture behavior:

- if `capture.baseUrl` is configured, SundryAtlasStudio targets the running app with Playwright
- if `capture.startCommand` is also configured, the extension can start the dev server before capture
- if no live app URL is configured, the extension warns that it will capture the generated storyboard preview instead

Tree view groups:

- screens
- states
- flows
- assets
- firebase sync

Each node shows one of:

- `synced`
- `pending`
- `failed`
- `local-only`

## Capture and narration

Web capture:

- Playwright against a live `baseUrl` when configured
- optional `startCommand` support so the extension or CLI can launch the dev server first
- automatic synthetic HTML preview capture when no live app is available
- set `syntheticFallback` to `false` if you want capture to fail instead of silently falling back

Native capture:

- command-based adapter hook for Detox-compatible workflows via `capture.nativeAdapterCommand`
- synthetic mobile preview fallback when no native adapter is configured

Clips:

- generated with FFmpeg from ordered screenshot sequences

Narration:

- text is generated from screen, action, validation, and transition context
- `system-say` produces local audio on macOS
- `command` lets you hand off audio generation to an external pipeline

## Verification

Repository checks used during implementation:

```bash
npm install
npm run typecheck
npm run build
npx playwright install chromium
npm run smoke
npm test
```

The included fixture app lives in [`fixtures/demo-app`](/Users/lisandromartinez/projects/SundryGroup/SundryAtlasStudio/fixtures/demo-app) and is used for smoke verification.
