export function sortObject<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => sortObject(item)) as T;
  }

  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(([left], [right]) =>
      left.localeCompare(right)
    );
    return Object.fromEntries(entries.map(([key, entry]) => [key, sortObject(entry)])) as T;
  }

  return value;
}

export function stableJsonStringify(value: unknown): string {
  return JSON.stringify(sortObject(value), null, 2);
}
