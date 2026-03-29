import path from "node:path";

export function toPosixPath(value: string): string {
  return value.split(path.sep).join(path.posix.sep);
}

export function relativePosixPath(from: string, to: string): string {
  return toPosixPath(path.relative(from, to));
}
