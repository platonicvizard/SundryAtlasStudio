export function slugify(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ".")
    .replace(/^\.+|\.+$/g, "")
    .replace(/\.{2,}/g, ".");
}

export function stableId(prefix: string, ...parts: Array<string | undefined>): string {
  const value = parts
    .filter((part): part is string => Boolean(part))
    .map((part) => slugify(part))
    .filter(Boolean)
    .join(".");

  return value ? `${prefix}.${value}` : prefix;
}

export function buildIdFromDate(date = new Date()): string {
  const timestamp = date
    .toISOString()
    .replace(/[-:]/g, "_")
    .replace(/\.\d{3}Z$/, "Z")
    .replace("T", "_");

  return `build_${timestamp}`;
}
