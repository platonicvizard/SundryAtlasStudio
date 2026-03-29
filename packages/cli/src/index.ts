#!/usr/bin/env node
import { Command } from "commander";
import {
  captureWalkthrough,
  doctorWalkthrough,
  exportWalkthrough,
  firebaseConnect,
  firebaseInit,
  firebaseLoginCommand,
  firebasePull,
  firebaseStatus,
  firebaseUpload,
  narrateWalkthrough,
  renderWalkthrough,
  scanWalkthrough
} from "@appwalk/core";

interface CommonCommandOptions {
  target?: string;
  config?: string;
  buildId?: string;
  debug?: boolean;
}

function commonOptions(command: Command): Command {
  return command
    .option("--target <path>", "target project root")
    .option("--config <path>", "path to appwalk config")
    .option("--build-id <id>", "use an existing or explicit build id")
    .option("--debug", "enable debug logging", false);
}

async function runBundleCommand(
  handler: (options: CommonCommandOptions) => Promise<unknown>,
  options: CommonCommandOptions
): Promise<void> {
  const result = await handler({
    target: options.target,
    config: options.config,
    buildId: options.buildId,
    debug: options.debug
  });
  console.log(JSON.stringify(result, null, 2));
}

const program = new Command();

program.name("appwalk").description("Walkthrough capture and Firebase sync pipeline");

commonOptions(program.command("scan").description("Scan source files and generate a walkthrough graph")).action(
  async (options: CommonCommandOptions) => {
    await runBundleCommand(
      (commandOptions) =>
        scanWalkthrough({
          targetRoot: commandOptions.target,
          configPath: commandOptions.config,
          buildId: commandOptions.buildId,
          debug: commandOptions.debug
        }),
      options
    );
  }
);

commonOptions(program.command("capture").description("Capture screenshots, thumbnails, and clips")).action(
  async (options: CommonCommandOptions) => {
    await runBundleCommand(
      (commandOptions) =>
        captureWalkthrough({
          targetRoot: commandOptions.target,
          configPath: commandOptions.config,
          buildId: commandOptions.buildId,
          debug: commandOptions.debug
        }),
      options
    );
  }
);

commonOptions(program.command("narrate").description("Generate narration metadata and audio")).action(
  async (options: CommonCommandOptions) => {
    await runBundleCommand(
      (commandOptions) =>
        narrateWalkthrough({
          targetRoot: commandOptions.target,
          configPath: commandOptions.config,
          buildId: commandOptions.buildId,
          debug: commandOptions.debug
        }),
      options
    );
  }
);

commonOptions(program.command("render").description("Render storyboard previews and presentations")).action(
  async (options: CommonCommandOptions) => {
    await runBundleCommand(
      (commandOptions) =>
        renderWalkthrough({
          targetRoot: commandOptions.target,
          configPath: commandOptions.config,
          buildId: commandOptions.buildId,
          debug: commandOptions.debug
        }),
      options
    );
  }
);

commonOptions(program.command("export").description("Export normalized JSON manifests")).action(
  async (options: CommonCommandOptions) => {
    await runBundleCommand(
      (commandOptions) =>
        exportWalkthrough({
          targetRoot: commandOptions.target,
          configPath: commandOptions.config,
          buildId: commandOptions.buildId,
          debug: commandOptions.debug
        }),
      options
    );
  }
);

commonOptions(program.command("doctor").description("Validate environment, config, and Firebase state")).action(
  async (options: CommonCommandOptions) => {
    const result = await doctorWalkthrough({
      targetRoot: options.target,
      configPath: options.config,
      buildId: options.buildId,
      debug: options.debug
    });
    console.log(JSON.stringify(result, null, 2));
  }
);

const firebaseCommand = program.command("firebase").description("Firebase project and sync commands");

commonOptions(firebaseCommand.command("init").description("Initialize SundryAtlasStudio Firebase connection metadata")).action(
  async (options: CommonCommandOptions) => {
    const savedPath = await firebaseInit({
      targetRoot: options.target,
      configPath: options.config,
      buildId: options.buildId,
      debug: options.debug
    });
    console.log(savedPath);
  }
);

firebaseCommand.command("login").description("Authenticate with the Firebase CLI").action(async () => {
  const code = await firebaseLoginCommand();
  process.exitCode = code;
});

commonOptions(firebaseCommand.command("connect").description("Write Firebase connection settings")).option(
  "--project-id <id>",
  "Firebase project id"
).option("--bucket <bucket>", "Firebase Storage bucket").option("--region <region>", "Firebase region", "us-central1").option(
  "--service-account <path>",
  "service account JSON path"
).option("--adc", "use application default credentials", false).action(
  async (
    options: CommonCommandOptions & {
      projectId: string;
      bucket: string;
      region: string;
      serviceAccount?: string;
      adc?: boolean;
    }
  ) => {
    const savedPath = await firebaseConnect(
      {
        enabled: true,
        projectId: options.projectId,
        storageBucket: options.bucket,
        region: options.region,
        serviceAccountPath: options.serviceAccount,
        useApplicationDefaultCredentials: Boolean(options.adc),
        metadataCollections: {
          projects: "walkthroughProjects",
          screens: "screens",
          flows: "flows",
          assets: "assets",
          presentations: "presentations"
        }
      },
      {
        targetRoot: options.target,
        configPath: options.config
      }
    );
    console.log(savedPath);
  }
);

commonOptions(firebaseCommand.command("upload").description("Upload manifests and assets to Firebase")).action(
  async (options: CommonCommandOptions) => {
    await runBundleCommand(
      (commandOptions) =>
        firebaseUpload({
          targetRoot: commandOptions.target,
          configPath: commandOptions.config,
          buildId: commandOptions.buildId,
          debug: commandOptions.debug
        }),
      options
    );
  }
);

commonOptions(firebaseCommand.command("pull").description("Pull manifests and assets from Firebase")).action(
  async (options: CommonCommandOptions) => {
    await runBundleCommand(
      (commandOptions) =>
        firebasePull({
          targetRoot: commandOptions.target,
          configPath: commandOptions.config,
          buildId: commandOptions.buildId,
          debug: commandOptions.debug
        }),
      options
    );
  }
);

commonOptions(firebaseCommand.command("status").description("Inspect Firebase connection status")).action(
  async (options: CommonCommandOptions) => {
    const result = await firebaseStatus({
      targetRoot: options.target,
      configPath: options.config,
      buildId: options.buildId,
      debug: options.debug
    });
    console.log(JSON.stringify(result, null, 2));
  }
);

program.parseAsync(process.argv).catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
