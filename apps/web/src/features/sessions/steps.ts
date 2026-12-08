export const steps = ["characters", "opening", "scenes", "discoveries", "locations", "npcs", "opposition", "rewards"] as const;
export type Step = typeof steps[number];
