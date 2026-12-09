import type { BookKind } from "@dmsp/shared";

export function normalizeReferenceQuery(value: string) {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim().replace(/\s+/g, " ");
}

type AliasEntry = readonly [spanish: string, english: string, kind: BookKind, heading?: string];
const entries: readonly AliasEntry[] = [
  ["Derribado", "Prone", "condition"],
  ["Asustado", "Frightened", "condition"],
  ["Agarrado", "Grappled", "condition"],
  ["Apresado", "Restrained", "condition"],
  ["Envenenado", "Poisoned", "condition"],
  ["Aturdido", "Stunned", "condition"],
  ["Incapacitado", "Incapacitated", "condition"],
  ["Paralizado", "Paralyzed", "condition"],
  ["Petrificado", "Petrified", "condition"],
  ["Cegado", "Blinded", "condition"],
  ["Ensordecido", "Deafened", "condition"],
  ["Hechizado", "Charmed", "condition"],
  ["Invisible", "Invisible", "condition"],
  ["Inconsciente", "Unconscious", "condition"],
  ["Agotamiento", "Exhaustion", "condition"],
  ["Atacar", "Attack", "action"],
  ["Esquivar", "Dodge", "action"],
  ["Destrabarse", "Disengage", "action"],
  ["Esconderse", "Hide", "action"],
  ["Ayudar", "Help", "action"],
  ["Correr", "Dash", "action"],
  ["Preparar", "Ready", "action"],
  ["Cobertura", "Combat", "section", "Cover"],
  ["Ventaja", "Using Ability Scores", "section", "Advantage and Disadvantage"],
  ["Desventaja", "Using Ability Scores", "section", "Advantage and Disadvantage"],
  ["Descanso corto", "Adventuring", "section", "Short Rest"],
  ["Descanso largo", "Adventuring", "section", "Long Rest"],
  ["Asfixia", "Adventuring", "section", "Suffocating"],
  ["Caída", "Adventuring", "section", "Falling"],
  ["Presa", "Combat", "section", "Grappling"],
  ["Agarrar", "Combat", "section", "Grappling"],
  ["Empujar", "Combat", "section", "Shoving a Creature"],
  ["Visión y luz", "Adventuring", "section", "Vision and Light"],
  ["Concentración", "Spellcasting", "section", "Concentration"],
  ["Bola de fuego", "Fireball", "spell"],
  ["Bendición", "Bless", "spell"],
  ["Proyectil mágico", "Magic Missile", "spell"],
  ["Curar heridas", "Cure Wounds", "spell"],
  ["Palabra de curación", "Healing Word", "spell"],
  ["Escudo", "Shield", "spell"],
  ["Contrahechizo", "Counterspell", "spell"],
  ["Trasgo", "Goblin", "creature"],
  ["Trasgo/goblin", "Goblin", "creature"],
  ["Orco", "Orc", "creature"],
  ["Lobo", "Wolf", "creature"],
  ["Esqueleto", "Skeleton", "creature"],
  ["Zombi", "Zombie", "creature"],
  ["Oso lechuza", "Owlbear", "creature"],
];

const aliases = new Map(entries.map(([spanish, english, kind, heading]) =>
  [normalizeReferenceQuery(spanish), { spanish: spanish === "Trasgo/goblin" ? "Trasgo" : spanish, english, kind, heading }]));

export function referenceAlias(query: string, kinds: readonly BookKind[] = []) {
  const match = aliases.get(normalizeReferenceQuery(query));
  return match && (kinds.length === 0 || kinds.includes(match.kind)) ? match : undefined;
}
