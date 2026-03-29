import { runCommand } from "./process";

export async function resolveGitCommit(repoPath: string): Promise<string | undefined> {
  const result = await runCommand("git", ["rev-parse", "HEAD"], { cwd: repoPath });
  if (result.code !== 0) {
    return undefined;
  }

  return result.stdout.trim() || undefined;
}
