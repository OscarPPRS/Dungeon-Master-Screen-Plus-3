export type JsonObject = Record<string, unknown>;

export function object(value: unknown): JsonObject | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as JsonObject : undefined;
}

export function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function objects(value: unknown): JsonObject[] {
  return array(value).map(object).filter((entry) => entry !== undefined);
}

export function strings(value: unknown): string[] {
  return array(value).filter((entry): entry is string => typeof entry === "string");
}
