export function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
}

export function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : value == null ? [] : [value];
}

export function text(value: unknown): string {
  return typeof value === "string" || typeof value === "number" ? String(value) : "";
}

export function join(values: string[], separator = ", "): string {
  return values.filter(Boolean).join(separator);
}

export function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

export function signed(value: number): string {
  return value >= 0 ? "+" + value : String(value);
}

export const abilities = {
  str: "Strength", dex: "Dexterity", con: "Constitution",
  int: "Intelligence", wis: "Wisdom", cha: "Charisma",
};

export function abilityName(key: string): string {
  return Object.hasOwn(abilities, key) ? abilities[key as keyof typeof abilities] : key;
}
