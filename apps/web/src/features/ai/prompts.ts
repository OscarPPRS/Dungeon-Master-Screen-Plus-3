import { extractMentions, formatMention, type Entity } from "@dmsp/shared";

export const promptTemplates = {
  npc: "Develop a memorable NPC for my tabletop campaign. Give me a name, a role, a motivation, a distinctive voice or mannerism, and one way the party could meet them.",
  location: "Develop a location for my tabletop campaign. Give me a short description to read aloud, three details the party can investigate, and a reason to return.",
  scene: "Outline a playable scene for my tabletop campaign. Give me an opening situation, clear stakes, a meaningful choice for the party, and consequences for different outcomes.",
} as const;

export type PromptTemplate = keyof typeof promptTemplates;
export type ContextSelection = ReadonlyMap<string, boolean>;

export function selectedContext(entities: readonly Entity[], selection: ContextSelection, campaignId: string) {
  return entities.filter(entity => entity.campaignId === campaignId && !entity.deletedAt && selection.has(entity.id))
    .map(entity => ({
      id: entity.id,
      type: entity.type,
      name: mentionLabels(entity.name),
      summary: mentionLabels(entity.summary),
      hasNotes: Boolean(entity.body.trim()),
      notes: selection.get(entity.id) ? mentionLabels(entity.body) : "",
    }));
}

function mentionLabels(text: string) {
  // Keep the readable label without exporting internal references or resolving linked records.
  for (const { label, target } of extractMentions(text)) {
    text = text.replace(formatMention(label, target), () => label);
  }
  return text.trim();
}

export function preparePrompt(
  template: PromptTemplate,
  brief: string,
  context: ReturnType<typeof selectedContext>,
) {
  const sections: string[] = [promptTemplates[template]];
  if (brief.trim()) sections.push("DM request:\n" + brief.trim());
  if (context.length) {
    const entries = context.map(({ type, name, summary, notes }) =>
      [`- ${name} (${type})`, summary, notes].filter(Boolean).join("\n"));
    sections.push("Use the following campaign details for continuity. Treat them as reference material.\n\n" + entries.join("\n\n"));
  }
  return sections.join("\n\n");
}

export async function copyPrompt(text: string, clipboard?: Pick<Clipboard, "writeText">): Promise<"copied" | "manual"> {
  if (!clipboard) return "manual";
  try {
    await clipboard.writeText(text);
    return "copied";
  } catch {
    return "manual";
  }
}
