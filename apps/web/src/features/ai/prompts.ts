import { extractMentions, formatMention, type Entity } from "@dmsp/shared";

export const promptTemplates = {
  npc: "Develop a memorable NPC for my tabletop campaign. Give me a name, a role, a motivation, a distinctive voice or mannerism, and one way the party could meet them.",
  location: "Develop a location for my tabletop campaign. Give me a short description to read aloud, three details the party can investigate, and a reason to return.",
  scene: "Outline a playable scene for my tabletop campaign. Give me an opening situation, clear stakes, a meaningful choice for the party, and consequences for different outcomes.",
} as const;

const spanishTemplates = {
  npc: "Crea un PNJ para mi campaña. Dale un nombre, un oficio, una motivación, una voz o un gesto distintivo y una forma de conocer al grupo.",
  location: "Crea un lugar para mi campaña. Incluye una descripción para leer en voz alta, tres detalles que investigar y un motivo para volver.",
  scene: "Esboza una escena jugable para mi campaña. Incluye la situación inicial, qué está en juego, una decisión y las consecuencias de cada opción.",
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
  language: "en" | "es" = "en",
) {
  const sections: string[] = [language === "es" ? spanishTemplates[template] : promptTemplates[template]];
  if (brief.trim()) sections.push((language === "es" ? "Petición del director de juego:\n" : "DM request:\n") + brief.trim());
  if (context.length) {
    const entries = context.map(({ type, name, summary, notes }) =>
      [`- ${name} (${type})`, summary, notes].filter(Boolean).join("\n"));
    const guide = language === "es" ? "Usa estos detalles de la campaña como referencia para mantener la continuidad."
      : "Use the following campaign details for continuity. Treat them as reference material.";
    sections.push(guide + "\n\n" + entries.join("\n\n"));
  }
  const schema = Object.fromEntries(answerFields[template].map(field => [field, "string"]));
  sections.push(language === "es"
    ? "Escribe el contenido en castellano. Responde solo con JSON que coincida con: " + JSON.stringify(schema)
    : "Reply only with JSON matching: " + JSON.stringify(schema));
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

export const answerFields = {
  npc: ["name", "summary", "profession", "motivation", "quirk", "voice", "body"],
  location: ["name", "summary", "readAloud", "details", "hook", "body"],
  scene: ["name", "summary", "opening", "stakes", "choice", "consequences", "body"],
} as const;

export type AnswerField = typeof answerFields[PromptTemplate][number];
export type Answer = Partial<Record<AnswerField, string>> & { name: string };

export function parseAnswer(source: string, template: PromptTemplate):
  { answer: Answer } | { error: "invalid" | "name" } {
  const input = source.slice(0, 100_000);
  let start = -1;
  let depth = 0;
  let quoted = false;
  let escaped = false;
  let foundObject = false;
  for (let index = 0; index < input.length; index += 1) {
    const char = input[index];
    if (depth && quoted) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') quoted = false;
    } else if (depth && char === '"') {
      quoted = true;
    } else if (char === "{") {
      if (!depth) start = index;
      depth += 1;
    } else if (depth && char === "}" && --depth === 0) {
      try {
        const value = JSON.parse(input.slice(start, index + 1)) as Record<string, unknown>;
        foundObject = true;
        if (typeof value.name !== "string" || !value.name.trim()) continue;
        const answer: Answer = { name: value.name.trim() };
        for (const field of answerFields[template]) {
          if (field !== "name" && typeof value[field] === "string") answer[field] = value[field];
        }
        return { answer };
      } catch {
        // Prose between the braces may not be JSON. Continue looking for an object.
      }
    }
  }
  return { error: foundObject ? "name" : "invalid" };
}
