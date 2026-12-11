/**
 * Content of the demo campaign ("Campaña de ejemplo"). Pure data: every record is built from stable keys, and
 * `seed.ts` turns the keys into fresh UUIDs and sends the records through the HTTP API.
 * Book content is referenced by BookRef only (names/slugs); stat numbers are generic SRD values.
 */
import { formatCombatLink, formatMention, formatTableEmbed, type DatedEvent } from "@dmsp/shared";

export const DEMO_CAMPAIGN_NAME = "Campaña de ejemplo";

/** Lazily assigned UUIDs per stable key (`npc.villano` → uuid). */
export function keyring(newId: () => string = () => crypto.randomUUID()) {
  const ids = new Map<string, string>();
  return (key: string) => {
    let id = ids.get(key);
    if (!id) ids.set(key, id = newId());
    return id;
  };
}
export type Id = ReturnType<typeof keyring>;

const date = (year: number, month: number, day: number) => ({ year, month, day });

export const MONTHS = [
  "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
  "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre",
].map(name => ({ name, days: 30 }));
/** World date when the campaign starts (session 1). */
export const START_DATE = date(1000, 3, 10);

/** Combat numbers for the book creatures used in the demo (SRD values), so combats work without book data. */
export const CREATURES = {
  wolf: { ref: "creature/wolf|mm", name: "Lobo", hp: 11, ac: 13, dexMod: 2, xp: 50 },
  bandit: { ref: "creature/bandit|mm", name: "Bandido", hp: 11, ac: 12, dexMod: 1, xp: 25 },
  banditCaptain: { ref: "creature/bandit-captain|mm", name: "Capitán bandido", hp: 65, ac: 15, dexMod: 3, xp: 450 },
  cultist: { ref: "creature/cultist|mm", name: "Sectario", hp: 9, ac: 12, dexMod: 1, xp: 25 },
  cultFanatic: { ref: "creature/cult-fanatic|mm", name: "PNJ Villano", hp: 33, ac: 13, dexMod: 2, xp: 450 },
} as const;

/** Every BookRef the demo uses; `seed.ts` warns about any the live book data lacks. */
export const BOOK_REFS = [
  ...Object.values(CREATURES).map(creature => creature.ref),
  "creature/guard|mm", "creature/veteran|mm", "creature/mage|mm", "creature/commoner|mm", "creature/acolyte|mm",
  "spell/fireball|phb", "spell/magic-missile|phb", "spell/shield|phb", "spell/misty-step|phb", "spell/counterspell|phb",
  "spell/command|phb", "spell/hold-person|phb", "spell/inflict-wounds|phb", "spell/shield-of-faith|phb",
  "spell/cure-wounds|phb", "spell/bless|phb", "spell/sacred-flame|phb",
  "item/longsword|phb", "item/shield|phb", "item/chain-mail|phb", "item/potion-of-healing|dmg",
  "condition/frightened|phb",
];

export interface MapSpec {
  key: string;
  name: string;
  file: string;
  locationKey: string | null;
  markers: {
    key: string;
    kind: "entity" | "party" | "note";
    entityKey?: string;
    label?: string;
    x: number;
    y: number;
    childMapKey?: string;
    hidden?: boolean;
  }[];
}

export function demoContent(id: Id) {
  const e = (label: string, key: string) => formatMention(label, { kind: "entity", id: id(key) });
  const book = (label: string, ref: string) => formatMention(label, { kind: "book", ref });
  const dated = (key: string, kind: DatedEvent["kind"], label: string, when: ReturnType<typeof date>): DatedEvent =>
    ({ id: id("date." + key), kind, label, date: when });

  const campaign = {
    id: id("campaign"),
    name: DEMO_CAMPAIGN_NAME,
    description: "Campaña de demostración: un ejemplo pequeño de cómo se ve una campaña terminada en DM Screen Plus. " +
      "Cada tipo de ficha aparece al menos una vez y todo está enlazado.",
  };

  const nameCulture = {
    id: id("culture.region"),
    name: "Nombres de Región 1",
    lists: {
      Hombres: ["Aldo", "Bruno", "Ciro", "Darío", "Elías", "Fausto", "Gael"],
      Mujeres: ["Alba", "Berta", "Celia", "Dora", "Elena", "Flora", "Gala"],
      Apellidos: ["del Río", "de la Peña", "Molinero", "Herrador", "Costa", "Vado"],
    },
    used: ["Aldo", "Berta"],
  };

  const tables = [
    {
      id: id("table.tesoros"),
      name: "Tesoros menores",
      entries: [
        { text: "Una bolsa con 2d6 monedas de plata.", weight: 3 },
        { text: "Un anillo de cobre con una llama grabada.", weight: 1 },
        { text: "Una carta a medio quemar con el sello de la Facción 3.", weight: 1 },
        { text: "Una poción de curación en un frasco agrietado.", weight: 1 },
      ],
    },
    {
      id: id("table.encuentros"),
      name: "Encuentros en Bosque 1",
      entries: [
        { text: "1d4 lobos hambrientos siguen al grupo.", weight: 3 },
        { text: "Dos bandidos piden un \"peaje\" en el camino.", weight: 2 },
        { text: "Un sectario herido huye hacia Mazmorra 1.", weight: 1 },
        { text: "Un carro volcado. Entre la carga: [[Tesoros menores]]", weight: 1 },
        { text: "Niebla espesa: el grupo se desvía media jornada.", weight: 1 },
      ],
    },
    {
      id: id("table.rumores"),
      name: "Rumores de Taberna 1",
      entries: [
        { text: "\"De noche se ven luces en Ruinas 1.\" (cierto)", weight: 1 },
        { text: "\"La capitana de la guardia busca mercenarios.\" (cierto)", weight: 1 },
        { text: "\"El herrero fue soldado y no le gusta hablar de ello.\" (cierto)", weight: 1 },
        { text: "\"Los lobos del bosque son espíritus de los muertos.\" (falso)", weight: 1 },
        { text: "\"El alcalde de Pueblo 1 esconde oro en el pozo.\" (falso)", weight: 1 },
        { text: "\"Alguien compra todo el azufre de la ciudad.\" (cierto: es el culto)", weight: 1 },
      ],
    },
  ];

  const location = (key: string, name: string, parentKey: string | null, data: Record<string, unknown>,
    summary: string, body: string, tags: string[] = []) => ({
    key, type: "location" as const, name, summary, body, tags, parentId: parentKey && id(parentKey),
    data: { status: "", discovered: true, dates: [], zone: {}, ...data },
  });
  const npc = (key: string, name: string, parentKey: string | null, data: Record<string, unknown>,
    summary: string, body: string, tags: string[] = []) => ({
    key, type: "npc" as const, name, summary, body, tags, parentId: parentKey && id(parentKey),
    data: { factionId: null, homeLocationId: parentKey && id(parentKey), spells: [], alive: true, dates: [], ...data },
  });

  const factions = [
    {
      key: "fac.1", type: "faction" as const, name: "Facción 1", parentId: null, tags: ["gremio"],
      summary: "Gremio de artesanos de Ciudad 1. Aliados naturales del grupo.",
      body: [
        "El gremio reúne a herreros, carpinteros y tejedores de " + e("Ciudad 1", "loc.ciudad") + ".",
        "Su maestre en la práctica es " + e("PNJ Herrero", "npc.herrero") + ", aunque él lo niega.",
        "",
        "Están preocupados: alguien compra todo el azufre y el aceite de la ciudad (es la " + e("Facción 3", "fac.3") + ").",
      ].join("\n"),
      data: {
        motivation: "Mantener los precios justos y los caminos seguros para el comercio.",
        structure: [
          { rank: "Maestre", description: "Representa al gremio ante el consejo de la ciudad." },
          { rank: "Oficial", description: "Artesano con taller propio." },
          { rank: "Aprendiz", description: "Trabaja a cambio de techo y comida." },
        ],
        nameCultureId: id("culture.region"),
        relations: [{ factionId: id("fac.2"), stance: "ally" }, { factionId: id("fac.3"), stance: "rival" }],
        attitudeToParty: "friendly",
        dates: [dated("fac1.founding", "founding", "Fundación del gremio", date(850, 1, 1))],
      },
    },
    {
      key: "fac.2", type: "faction" as const, name: "Facción 2", parentId: null, tags: ["guardia"],
      summary: "La guardia de Ciudad 1. Pocos, cansados y honrados.",
      body: [
        "Dirigida por " + e("PNJ Capitana", "npc.capitana") + " desde el " + e("Cuartel 1", "loc.cuartel") + ".",
        "No tienen gente para patrullar " + e("Bosque 1", "loc.bosque") + ", así que contratan aventureros.",
      ].join("\n"),
      data: {
        motivation: "Proteger Ciudad 1 y los caminos de Región 1.",
        structure: [
          { rank: "Capitana", description: "Mando único de la guardia." },
          { rank: "Sargento", description: "Uno por puerta de la muralla." },
          { rank: "Guardia", description: "Usa el perfil de " + book("Guard", "creature/guard|mm") + "." },
        ],
        relations: [{ factionId: id("fac.1"), stance: "ally" }, { factionId: id("fac.3"), stance: "enemy" }],
        attitudeToParty: "neutral",
      },
    },
    {
      key: "fac.3", type: "faction" as const, name: "Facción 3", parentId: null, tags: ["culto", "villanos"],
      summary: "El Culto de la Llama: quieren despertar algo bajo Mazmorra 1.",
      body: [
        "Liderados por " + e("PNJ Villano", "npc.villano") + ". Se reúnen en " + e("Mazmorra 1", "loc.mazmorra") + ".",
        "Sus miembros de base usan el perfil de " + book("Cultist", "creature/cultist|mm") + ".",
        "Su plan está en " + e("Amenaza 1", "threat.ritual") + ".",
      ].join("\n"),
      data: {
        motivation: "Encender la Llama dormida y gobernar Región 1 desde las cenizas.",
        structure: [
          { rank: "Voz de la Llama", description: "El líder. Solo hay uno." },
          { rank: "Brasa", description: "Fanáticos de confianza." },
          { rank: "Ceniza", description: "Sectarios reclutados en los muelles." },
        ],
        relations: [{ factionId: id("fac.1"), stance: "rival" }, { factionId: id("fac.2"), stance: "enemy" }],
        attitudeToParty: "hostile",
        dates: [dated("fac3.founding", "founding", "Primera reunión del culto", date(990, 10, 30))],
      },
    },
  ];

  const locations = [
    location("loc.region", "Región 1", null, {
      kind: "region", status: "En paz, por ahora",
      zone: { biome: "grassland", danger: "frontier", wealth: "modest", civilization: "wilderness",
        nameCultureId: id("culture.region"), tone: ["aventura clásica", "misterio"] },
      dates: [],
    }, "Una región costera de praderas, con un río, un bosque y montañas al noreste.", [
      "Región tranquila entre el " + "mar y las montañas. Su capital es " + e("Ciudad 1", "loc.ciudad") + ".",
      "",
      "## Lugares",
      "- " + e("Ciudad 1", "loc.ciudad") + ": puerto y mercado.",
      "- " + e("Pueblo 1", "loc.pueblo") + ": granjas junto al puente.",
      "- " + e("Bosque 1", "loc.bosque") + ": lobos y bandidos.",
      "- " + e("Mazmorra 1", "loc.mazmorra") + ": la guarida del culto.",
      "- " + e("Ruinas 1", "loc.ruinas") + ": una torre caída.",
    ].join("\n"), ["región"]),
    location("loc.ciudad", "Ciudad 1", "loc.region", {
      kind: "settlement", status: "Próspera",
      zone: { biome: "coastal", danger: "safe", wealth: "wealthy", civilization: "city",
        dominantFactionId: id("fac.2"), tableIds: [id("table.rumores")] },
      dates: [dated("ciudad.founding", "founding", "Fundación de Ciudad 1", date(612, 4, 1))],
    }, "Ciudad portuaria amurallada en la desembocadura del río.", [
      "Unas cinco mil almas viven tras la muralla. La guardia (" + e("Facción 2", "fac.2") + ") manda en las calles; " +
        "el gremio (" + e("Facción 1", "fac.1") + ") manda en el mercado.",
      "",
      "Para ver los edificios importantes abre el mapa de la ciudad desde el mapa de la región.",
    ].join("\n"), ["ciudad", "puerto"]),
    location("loc.templo", "Templo 1", "loc.ciudad", { kind: "building", status: "Abierto" },
      "Templo de la Luz. Curan heridas a cambio de donativos.", [
      "Lo atiende " + e("PNJ Sacerdotisa", "npc.sacerdotisa") + ".",
      "Precio orientativo: " + book("Cure Wounds", "spell/cure-wounds|phb") + " por 10 po.",
    ].join("\n")),
    location("loc.cuartel", "Cuartel 1", "loc.ciudad", { kind: "building", status: "Falto de personal" },
      "Sede de la guardia de Ciudad 1.", "Aquí trabaja " + e("PNJ Capitana", "npc.capitana") + ". " +
      "En el tablón hay un aviso: se buscan voluntarios para " + e("Misión 2", "doc.mision2") + "."),
    location("loc.pueblo", "Pueblo 1", "loc.region", {
      kind: "settlement", status: "Asustado por los lobos",
      zone: { wealth: "poor", civilization: "village" },
      dates: [dated("pueblo.feria", "custom", "Feria de Pueblo 1", date(1000, 3, 11))],
    }, "Aldea de granjeros junto al puente del río.", [
      "Cuarenta casas y un molino. El alcalde es " + e("PNJ Alcalde", "npc.alcalde") + ", que heredó el cargo de " +
        e("PNJ Antiguo alcalde", "npc.antiguoAlcalde") + ".",
      "Los lobos de " + e("Bosque 1", "loc.bosque") + " se han llevado ovejas: ver " + e("Misión 1", "doc.mision1") + ".",
    ].join("\n"), ["pueblo"]),
    location("loc.bosque", "Bosque 1", "loc.region", {
      kind: "landmark", status: "Peligroso",
      zone: { biome: "forest", danger: "wild", civilization: "wilderness", tableIds: [id("table.encuentros")] },
    }, "Bosque espeso entre Pueblo 1 y Mazmorra 1.", [
      "Lo cruza el camino a " + e("Mazmorra 1", "loc.mazmorra") + ". Hay manadas de " + book("Wolf", "creature/wolf|mm") +
        " y un " + e("Lobo de la niebla", "mon.lobo") + " que las guía.",
      "",
      "Tira en la tabla al cruzarlo: " + formatTableEmbed("Encuentros en Bosque 1", id("table.encuentros")),
    ].join("\n"), ["bosque"]),
    location("loc.mazmorra", "Mazmorra 1", "loc.region", {
      kind: "dungeon", status: "Ocupada por el culto", discovered: false,
      zone: { biome: "underdark", danger: "deadly", dominantFactionId: id("fac.3") },
    }, "Antigua cripta excavada en las colinas. Guarida de la Facción 3.", [
      "Tres salas y una cámara oculta. Abre el mapa de la mazmorra desde el mapa de la región.",
      "",
      "- " + e("Sala 1", "loc.sala1") + ": guardia de sectarios.",
      "- " + e("Sala 2", "loc.sala2") + ": el altar de la Llama.",
      "- " + e("Cámara oculta", "loc.camara") + ": detrás de una puerta secreta.",
    ].join("\n"), ["mazmorra"]),
    location("loc.sala1", "Sala 1", "loc.mazmorra", { kind: "room", discovered: false },
      "Sala de columnas con cuatro sectarios de guardia.",
      "Cuatro " + book("Cultist", "creature/cultist|mm") + " juegan a los dados. Si oyen ruido avisan a " +
      e("PNJ Villano", "npc.villano") + "."),
    location("loc.sala2", "Sala 2", "loc.mazmorra", { kind: "room", discovered: false },
      "El altar de la Llama.", [
      "Aquí se hará el ritual de " + e("Amenaza 1", "threat.ritual") + ". Combate preparado: " +
        formatCombatLink("Combate en Sala 2", id("combat.sala2")) + ".",
      "Bajo el altar hay una " + e("Poción de curación", "item.pocion") + ".",
    ].join("\n")),
    location("loc.camara", "Cámara oculta", "loc.mazmorra", { kind: "room", discovered: false, status: "Secreta" },
      "Detrás de una puerta secreta (Investigación CD 15).",
      "Contiene el diario del culto: explica qué es la Llama y cuándo será el ritual."),
    location("loc.ruinas", "Ruinas 1", "loc.region", {
      kind: "landmark", status: "En ruinas",
      zone: { biome: "hill", danger: "wild" },
      dates: [dated("ruinas.caida", "custom", "Cae la torre", date(801, 9, 9))],
    }, "Una torre de magos derrumbada hace dos siglos.", [
      "De noche se ven luces: " + e("PNJ Maga", "npc.maga") + " estudia aquí lo que queda de la biblioteca.",
    ].join("\n"), ["ruinas"]),
  ];

  const shops = [
    {
      key: "shop.taberna", type: "shop" as const, name: "Taberna 1", parentId: id("loc.ciudad"), tags: ["taberna"],
      summary: "La taberna del puerto. Buena cerveza y mejores rumores.",
      body: [
        "La lleva " + e("PNJ Tabernera", "npc.tabernera") + ". Es el mejor sitio para enterarse de todo.",
        "",
        "Rumores: " + formatTableEmbed("Rumores de Taberna 1", id("table.rumores")),
      ].join("\n"),
      data: {
        businessType: "Taberna", ownerId: id("npc.tabernera"), wealth: "modest",
        menu: [
          { ref: null, name: "Jarra de cerveza", priceCp: 4, quantity: null, notes: "", hiddenDc: null },
          { ref: null, name: "Vino de la costa", priceCp: 20, quantity: null, notes: "", hiddenDc: null },
          { ref: null, name: "Estofado de pescado", priceCp: 30, quantity: null, notes: "Plato del día", hiddenDc: null },
          { ref: null, name: "Habitación (una noche)", priceCp: 50, quantity: 4, notes: "", hiddenDc: null },
        ],
        inventory: [
          { ref: "item/potion-of-healing|dmg", name: "Poción de curación", priceCp: 5000, quantity: 3,
            notes: "Las prepara la sacerdotisa del Templo 1.", hiddenDc: null },
          { ref: null, name: "Mapa de Ruinas 1", priceCp: 1000, quantity: 1,
            notes: "Solo si alguien pregunta por las luces de las ruinas.", hiddenDc: 15 },
        ],
      },
    },
    {
      key: "shop.herreria", type: "shop" as const, name: "Herrería 1", parentId: id("loc.ciudad"), tags: ["armería"],
      summary: "Armas y armaduras de calidad. El dueño fue soldado.",
      body: "Taller de " + e("PNJ Herrero", "npc.herrero") + ". Hace descuento a los miembros de la " +
        e("Facción 1", "fac.1") + ".",
      data: {
        businessType: "Herrería y armería", ownerId: id("npc.herrero"), wealth: "modest", menu: [],
        inventory: [
          { ref: "item/longsword|phb", name: "Espada larga", priceCp: 1500, quantity: 3, notes: "", hiddenDc: null },
          { ref: "item/shield|phb", name: "Escudo", priceCp: 1000, quantity: 2, notes: "", hiddenDc: null },
          { ref: "item/chain-mail|phb", name: "Cota de malla", priceCp: 7500, quantity: 1, notes: "Por encargo: 3 días.", hiddenDc: null },
          { ref: null, name: "Herradura de la suerte", priceCp: 50, quantity: null, notes: "Recuerdo para viajeros.", hiddenDc: null },
        ],
      },
    },
  ];

  const npcs = [
    npc("npc.herrero", "PNJ Herrero", "loc.ciudad", {
      race: "Humano", profession: "Herrero", factionId: id("fac.1"),
      motivation: "Que su hija no tenga que ir nunca a la guerra.",
      quirk: "Golpea el yunque una vez antes de responder a una pregunta.",
      voice: "Grave y lenta. Frases cortas.",
      statsRef: "creature/guard|mm",
      dates: [dated("herrero.birth", "birth", "", date(958, 5, 2))],
    }, "Herrero de Ciudad 1 y antiguo soldado.", [
      "Dueño de " + e("Herrería 1", "shop.herreria") + ". Sirvió diez años en la guardia con " +
        e("PNJ Capitana", "npc.capitana") + ".",
      "Guarda el " + e("Martillo del herrero", "item.martillo") + " de su padre.",
    ].join("\n")),
    npc("npc.tabernera", "PNJ Tabernera", "loc.ciudad", {
      race: "Mediana", profession: "Tabernera",
      motivation: "Saber todo lo que pasa en Ciudad 1 antes que nadie.",
      quirk: "Llama \"cielo\" a todo el mundo.",
      voice: "Rápida y alegre.",
      statsRef: "creature/commoner|mm",
    }, "Dueña de Taberna 1. Sabe todos los rumores.",
    "Dueña de " + e("Taberna 1", "shop.taberna") + ". Vende información a cambio de propinas generosas."),
    npc("npc.capitana", "PNJ Capitana", "loc.cuartel", {
      race: "Semielfa", profession: "Capitana de la guardia", factionId: id("fac.2"),
      homeLocationId: id("loc.ciudad"),
      motivation: "Acabar con el culto antes del ritual.",
      quirk: "Siempre lleva la armadura puesta, incluso en la taberna.",
      voice: "Seca y militar.",
      statsRef: "creature/veteran|mm",
    }, "Capitana de la guardia de Ciudad 1. Da la Misión 2.", [
      "Manda la " + e("Facción 2", "fac.2") + ". Lleva la " + e("Espada de la capitana", "item.espada") + ".",
      "Ofrece " + e("Misión 2", "doc.mision2") + " al grupo.",
    ].join("\n")),
    npc("npc.sacerdotisa", "PNJ Sacerdotisa", "loc.templo", {
      race: "Enana", profession: "Sacerdotisa", homeLocationId: id("loc.ciudad"),
      motivation: "Curar a todos los que lleguen al templo.",
      quirk: "Tararea himnos mientras trabaja.",
      voice: "Suave, con acento de las montañas.",
      statsRef: "creature/acolyte|mm",
      spells: ["spell/sacred-flame|phb", "spell/bless|phb", "spell/cure-wounds|phb"],
    }, "Sacerdotisa del Templo 1.", "Atiende el " + e("Templo 1", "loc.templo") + ". Prepara las pociones que vende " +
      e("Taberna 1", "shop.taberna") + "."),
    npc("npc.maga", "PNJ Maga", "loc.ruinas", {
      race: "Elfa", profession: "Maga erudita",
      motivation: "Recuperar los libros de la torre antes que el culto.",
      quirk: "Habla con su lechuza como si fuera una colega.",
      voice: "Pausada, usa palabras difíciles.",
      statsRef: "creature/mage|mm",
      spells: ["spell/magic-missile|phb", "spell/shield|phb", "spell/misty-step|phb", "spell/fireball|phb", "spell/counterspell|phb"],
      dates: [dated("maga.birth", "birth", "", date(820, 7, 7))],
    }, "Maga elfa que estudia en Ruinas 1. Posible aliada.", [
      "Sabe lo que es la Llama. Si el grupo la convence, lanzará " + book("Fireball", "spell/fireball|phb") +
        " contra el culto en " + e("Sala 2", "loc.sala2") + ".",
      "Si la amenazan, usa " + book("Misty Step", "spell/misty-step|phb") + " y desaparece.",
    ].join("\n")),
    npc("npc.villano", "PNJ Villano", "loc.sala2", {
      race: "Humano", profession: "Sumo sacerdote del culto", factionId: id("fac.3"),
      homeLocationId: id("loc.mazmorra"),
      motivation: "Despertar la Llama y ser su único profeta.",
      quirk: "Nunca parpadea. Huele a azufre.",
      voice: "Susurra; obliga a los demás a acercarse.",
      statsRef: CREATURES.cultFanatic.ref,
      spells: ["spell/command|phb", "spell/hold-person|phb", "spell/inflict-wounds|phb", "spell/shield-of-faith|phb"],
      dates: [dated("villano.arrival", "custom", "Llega a Región 1", date(998, 6, 1))],
    }, "Líder de la Facción 3. Quiere completar el ritual.", [
      "Lidera la " + e("Facción 3", "fac.3") + " desde " + e("Mazmorra 1", "loc.mazmorra") + ". Lleva el " +
        e("Amuleto de la Llama", "item.amuleto") + ".",
      "Escribió la " + e("Carta del villano", "doc.carta") + ".",
      "En combate abre con " + book("Hold Person", "spell/hold-person|phb") + " sobre el guerrero más fuerte.",
    ].join("\n"), ["villano"]),
    npc("npc.alcalde", "PNJ Alcalde", "loc.pueblo", {
      race: "Humano", profession: "Alcalde y molinero",
      motivation: "Que nadie más pierda ovejas (ni hijos) en el bosque.",
      quirk: "Se seca el sudor de la frente con la gorra.",
      voice: "Nervioso, repite las cosas dos veces.",
      statsRef: "creature/commoner|mm",
    }, "Alcalde de Pueblo 1. Da la Misión 1.", "Ofrece " + e("Misión 1", "doc.mision1") + ". Paga poco pero invita a cenar."),
    npc("npc.antiguoAlcalde", "PNJ Antiguo alcalde", "loc.pueblo", {
      race: "Humano", profession: "Antiguo alcalde", alive: false,
      motivation: "(Fallecido) Proteger el pueblo.",
      quirk: "Su fantasma, dicen, aún da vueltas al molino.",
      statsRef: "creature/commoner|mm",
      dates: [
        dated("antiguo.birth", "birth", "", date(930, 2, 14)),
        dated("antiguo.death", "death", "Muere de fiebres", date(999, 11, 20)),
      ],
    }, "Murió el invierno pasado. Ejemplo de PNJ fallecido.",
    "Padre de " + e("PNJ Alcalde", "npc.alcalde") + ". Antes de morir habló de \"luces en la colina\" (" +
      e("Ruinas 1", "loc.ruinas") + ")."),
  ];

  const items = [
    { key: "item.espada", type: "item" as const, name: "Espada de la capitana", parentId: null, tags: [],
      summary: "Espada larga con la empuñadura gastada.", body: "Una " + book("Longsword", "item/longsword|phb") +
        " normal, pero " + e("PNJ Capitana", "npc.capitana") + " no la cambiaría por nada.",
      data: { ref: "item/longsword|phb", holderId: id("npc.capitana") } },
    { key: "item.amuleto", type: "item" as const, name: "Amuleto de la Llama", parentId: null, tags: ["mágico", "homebrew"],
      summary: "Objeto propio (homebrew): un amuleto de hierro caliente al tacto.", body: [
        "Requiere sintonización. Mientras lo llevas eres resistente al daño de fuego.",
        "Una vez al día puedes lanzar " + book("Command", "spell/command|phb") + " (CD 13).",
        "Lo lleva " + e("PNJ Villano", "npc.villano") + ".",
      ].join("\n"), data: { ref: null, holderId: id("npc.villano") } },
    { key: "item.pocion", type: "item" as const, name: "Poción de curación", parentId: id("loc.sala2"), tags: ["tesoro"],
      summary: "Escondida bajo el altar de Sala 2.", body: "Una " +
        book("Potion of Healing", "item/potion-of-healing|dmg") + " corriente.",
      data: { ref: "item/potion-of-healing|dmg", holderId: id("loc.sala2") } },
    { key: "item.martillo", type: "item" as const, name: "Martillo del herrero", parentId: null, tags: ["homebrew"],
      summary: "Martillo de forja heredado.", body: "Lo hizo el padre de " + e("PNJ Herrero", "npc.herrero") +
        ". No es mágico, pero el herrero dice que \"trae suerte\".", data: { ref: null, holderId: id("npc.herrero") } },
  ];

  const monsters = [
    { key: "mon.lobo", type: "monster" as const, name: "Lobo de la niebla", parentId: id("loc.bosque"), tags: ["jefe"],
      summary: "Un lobo enorme que guía a la manada. Basado en el lobo del manual.",
      body: "Variante del " + book("Wolf", CREATURES.wolf.ref) + " con más vida y el rasgo Niebla. Vive en " +
        e("Bosque 1", "loc.bosque") + ".",
      data: { baseRef: CREATURES.wolf.ref, statblock: {}, spells: [] } },
  ];

  const threats = [
    { key: "threat.ritual", type: "threat" as const, name: "Amenaza 1", parentId: id("loc.mazmorra"), tags: ["culto"],
      summary: "El ritual de la Llama: el plan de la Facción 3.",
      body: [
        e("PNJ Villano", "npc.villano") + " necesita azufre, un mapa de la torre y una noche sin luna.",
        "El progreso se mide con el reloj \"Ritual de la Llama\".",
      ].join("\n"),
      data: {
        goal: "Despertar la Llama bajo Mazmorra 1.",
        steps: [
          { text: "Reunir sectarios en los muelles de Ciudad 1", done: true },
          { text: "Comprar todo el azufre de la ciudad", done: true },
          { text: "Robar el mapa de Ruinas 1", done: false },
          { text: "Celebrar el ritual en Sala 2", done: false },
        ],
        ifUnchecked: "Una columna de fuego sale de las colinas; " + "Bosque 1 arde y Pueblo 1 queda en ruinas.",
        dates: [dated("ritual.deadline", "deadline", "Noche sin luna: el ritual", date(1000, 3, 30))],
      } },
  ];

  const documents = [
    { key: "doc.mision1", type: "document" as const, name: "Misión 1", parentId: id("loc.pueblo"), tags: ["misión"],
      summary: "Lobos en Bosque 1. La da el PNJ Alcalde.", body: [
        "**Quién la da:** " + e("PNJ Alcalde", "npc.alcalde") + " (" + e("Pueblo 1", "loc.pueblo") + ").",
        "**Objetivo:** acabar con la manada que guía el " + e("Lobo de la niebla", "mon.lobo") + ".",
        "**Recompensa:** 50 po y cena gratis en la feria.",
        "",
        "- [x] Hablar con el alcalde",
        "- [x] Seguir el rastro hasta " + e("Bosque 1", "loc.bosque"),
        "- [ ] Acabar con el Lobo de la niebla",
      ].join("\n"), data: { handout: false } },
    { key: "doc.mision2", type: "document" as const, name: "Misión 2", parentId: id("loc.cuartel"), tags: ["misión"],
      summary: "Detener el ritual de la Facción 3. La da la PNJ Capitana.", body: [
        "**Quién la da:** " + e("PNJ Capitana", "npc.capitana") + ".",
        "**Objetivo:** entrar en " + e("Mazmorra 1", "loc.mazmorra") + " y detener " + e("Amenaza 1", "threat.ritual") + ".",
        "**Recompensa:** 200 po y el favor de la " + e("Facción 2", "fac.2") + ".",
        "",
        "Pista: " + e("PNJ Maga", "npc.maga") + " sabe cómo romper el ritual.",
      ].join("\n"), data: { handout: false } },
    { key: "doc.carta", type: "document" as const, name: "Carta del villano", parentId: null, tags: ["handout"],
      summary: "Documento para dar a los jugadores (handout).", body: [
        "> *Hermanos de la Llama:*",
        "> *Cuando la luna desaparezca, nos veremos ante el altar. Traed el azufre y el mapa de la torre.*",
        "> *Quien falte, arderá igual.*",
        "",
        "(La encuentran en el carro volcado de " + e("Bosque 1", "loc.bosque") + ". La escribió " +
          e("PNJ Villano", "npc.villano") + ".)",
      ].join("\n"), data: { handout: true } },
  ];

  const pc = (key: string, name: string, data: Record<string, unknown>, summary: string) => ({
    key, type: "pc" as const, name, parentId: null, tags: ["grupo"], summary, body: "", data: { active: true, level: 3, ...data },
  });
  const pcs = [
    pc("pc.guerrera", "PJ Guerrera", {
      player: "Jugadora 1", race: "Humana", className: "Guerrera", background: "Soldado",
      ac: 18, maxHp: 28, initiativeBonus: 1, speed: "30 pies", saves: { str: 5, con: 4 },
      passives: { perception: 13, investigation: 10, insight: 11 }, skills: ["Atletismo", "Intimidación"],
      languages: ["Común", "Enano"], goals: "Encontrar al sargento que abandonó a su unidad.",
      combatNotes: "Estilo Defensa. Tomar aliento (1d10+3).",
    }, "Escudo del grupo. Jugadora 1."),
    pc("pc.mago", "PJ Mago", {
      player: "Jugador 2", race: "Elfo", className: "Mago", background: "Sabio",
      ac: 12, maxHp: 16, initiativeBonus: 3, speed: "30 pies", spellSaveDc: 13, saves: { int: 5, wis: 3 },
      passives: { perception: 13, investigation: 15, insight: 11 }, skills: ["Arcanos", "Historia"],
      languages: ["Común", "Élfico", "Dracónico"], goals: "Leer los libros de Ruinas 1.",
    }, "Experto en arcanos. Jugador 2."),
    pc("pc.clerigo", "PJ Clériga", {
      player: "Jugadora 3", race: "Enana", className: "Clériga (Vida)", background: "Acólita",
      ac: 18, maxHp: 24, initiativeBonus: 0, speed: "25 pies", spellSaveDc: 13, saves: { wis: 5, cha: 3 },
      passives: { perception: 15, investigation: 10, insight: 15 }, skills: ["Medicina", "Religión"],
      languages: ["Común", "Enano"], goals: "Llevar la luz del templo a Pueblo 1.",
    }, "Sanadora del grupo. Jugadora 3."),
    pc("pc.picaro", "PJ Pícaro", {
      player: "Jugador 4", race: "Mediano", className: "Pícaro", background: "Criminal",
      ac: 14, maxHp: 21, initiativeBonus: 4, speed: "25 pies", saves: { dex: 6, int: 3 },
      passives: { perception: 14, investigation: 13, insight: 12 }, skills: ["Sigilo", "Juego de manos", "Percepción"],
      languages: ["Común", "Mediano", "Jerga de ladrones"], goals: "Pagar una deuda con alguien de los muelles.",
      combatNotes: "Ataque furtivo 2d6.",
    }, "Explorador y ladrón. Jugador 4."),
  ];

  /** Creation order matters only for parents (locations before what they contain). */
  const entities = [...factions, ...locations, ...shops, ...npcs, ...items, ...monsters, ...threats, ...documents, ...pcs];

  const maps: MapSpec[] = [
    {
      key: "map.region", name: "Mapa de Región 1", file: "mapa-region.png", locationKey: "loc.region",
      markers: [
        { key: "mk.ciudad", kind: "entity", entityKey: "loc.ciudad", x: 0.2125, y: 0.54, childMapKey: "map.ciudad" },
        { key: "mk.pueblo", kind: "entity", entityKey: "loc.pueblo", x: 0.5375, y: 0.43 },
        { key: "mk.bosque", kind: "entity", entityKey: "loc.bosque", x: 0.5625, y: 0.71 },
        { key: "mk.mazmorra", kind: "entity", entityKey: "loc.mazmorra", x: 0.7875, y: 0.755, childMapKey: "map.mazmorra" },
        { key: "mk.ruinas", kind: "entity", entityKey: "loc.ruinas", x: 0.74, y: 0.245 },
        { key: "mk.grupo", kind: "party", label: "Grupo", x: 0.6, y: 0.64 },
        { key: "mk.naufragio", kind: "note", label: "Naufragio (sin explorar)", x: 0.09, y: 0.3 },
      ],
    },
    {
      key: "map.ciudad", name: "Mapa de Ciudad 1", file: "mapa-ciudad.png", locationKey: "loc.ciudad",
      markers: [
        { key: "mk.taberna", kind: "entity", entityKey: "shop.taberna", x: 0.35, y: 0.42 },
        { key: "mk.herreria", kind: "entity", entityKey: "shop.herreria", x: 0.583, y: 0.29 },
        { key: "mk.templo", kind: "entity", entityKey: "loc.templo", x: 0.633, y: 0.66 },
        { key: "mk.cuartel", kind: "entity", entityKey: "loc.cuartel", x: 0.79, y: 0.467 },
        { key: "mk.capitana", kind: "entity", entityKey: "npc.capitana", x: 0.84, y: 0.4 },
        { key: "mk.puerto", kind: "note", label: "Puerto: aquí reclutan los sectarios", x: 0.11, y: 0.66 },
      ],
    },
    {
      key: "map.mazmorra", name: "Mapa de Mazmorra 1", file: "mapa-mazmorra.png", locationKey: "loc.mazmorra",
      markers: [
        { key: "mk.sala1", kind: "entity", entityKey: "loc.sala1", x: 0.56, y: 0.45 },
        { key: "mk.sala2", kind: "entity", entityKey: "loc.sala2", x: 0.88, y: 0.62 },
        { key: "mk.villano", kind: "entity", entityKey: "npc.villano", x: 0.88, y: 0.42 },
        { key: "mk.camara", kind: "entity", entityKey: "loc.camara", x: 0.54, y: 0.86, hidden: true },
        { key: "mk.entrada", kind: "note", label: "Entrada: escaleras desde las colinas", x: 0.16, y: 0.5 },
      ],
    },
  ];

  const clocks = [
    { key: "clock.ritual", entityKey: "threat.ritual", name: "Ritual de la Llama", segments: 6, filled: 2 },
    { key: "clock.influencia", entityKey: "fac.3", name: "Influencia en Ciudad 1", segments: 4, filled: 1 },
  ];

  return { campaign, nameCulture, tables, entities, maps, clocks, sessions: sessionContent(id, e, book) };
}

type Link = (label: string, key: string) => string;

function sessionContent(id: Id, e: Link, book: Link) {
  const carried = "El culto necesita el mapa de " + "Ruinas 1 para completar el ritual.";
  const session1 = {
    name: "Sesión 1: Lobos en el camino",
    prep: {
      characters: "Los cuatro PJ se conocen en " + e("Taberna 1", "shop.taberna") + ". " +
        e("PJ Pícaro", "pc.picaro") + " debe dinero a alguien del puerto; " + e("PJ Mago", "pc.mago") +
        " quiere ver " + e("Ruinas 1", "loc.ruinas") + ".",
      opening: "Bandidos asaltan el carro en el que viaja el grupo camino de " + e("Pueblo 1", "loc.pueblo") + ".",
      scenes: [
        "- Emboscada de bandidos en el camino.",
        "- " + e("PNJ Alcalde", "npc.alcalde") + " les pide ayuda con los lobos.",
        "- Rastro hasta " + e("Bosque 1", "loc.bosque") + ".",
      ].join("\n"),
      discoveries: [
        "- Los bandidos llevaban monedas con una llama grabada.",
        "- Los lobos huyen de algo que hay en Mazmorra 1.",
        "- El antiguo alcalde vio luces en Ruinas 1 antes de morir.",
        "- " + carried,
      ].join("\n"),
      locations: e("Pueblo 1", "loc.pueblo") + ", el camino y " + e("Bosque 1", "loc.bosque") + ".",
      npcs: e("PNJ Alcalde", "npc.alcalde") + ", " + e("PNJ Tabernera", "npc.tabernera") + ".",
      opposition: "4 " + book("Bandit", CREATURES.bandit.ref) + " y su " + book("Bandit Captain", CREATURES.banditCaptain.ref) + ".",
      rewards: "25 po en monedas marcadas, 1 poción de curación.",
    },
    revealed: [0, 1, 2],
    log: [
      "Empezamos en Taberna 1. Los PJ se presentan.",
      "Emboscada en el camino: el capitán bandido huye herido.",
      "PJ Pícaro encuentra monedas con una llama grabada.",
      "PNJ Alcalde ofrece la Misión 1 (lobos).",
    ],
    loot: [
      { item: "Monedas de oro con una llama grabada", quantity: 25, valueCp: 100, source: "encounter" as const,
        sourceKey: "combat.bandidos", sourceLabel: "Bandidos en el camino", recipient: "PJ Pícaro" },
      { item: "Daga de bandido", quantity: 2, valueCp: 200, source: "encounter" as const,
        sourceKey: "combat.bandidos", sourceLabel: "Bandidos en el camino", recipient: "PJ Guerrera" },
    ],
    improvised: [{ name: "PNJ Pastor", line: "\"Mis ovejas desaparecen cerca del bosque, señor.\"", locationKey: "loc.pueblo" }],
    cast: ["npc.alcalde", "npc.tabernera", "loc.pueblo", "loc.bosque", "doc.mision1"],
    combats: ["combat.bandidos"],
    sale: { shopKey: "shop.taberna", index: 0, quantity: 1, unitPriceCp: 5000, buyer: "PJ Clériga" },
    outcome: {
      summary: "El grupo sobrevivió a una emboscada de bandidos, aceptó la Misión 1 y siguió el rastro de los lobos " +
        "hasta Bosque 1, donde acampó.",
      xp: 600,
      xpNote: "Bandidos (450) + encontrar el rastro (150), a repartir entre 4.",
      treasure: "25 monedas marcadas, 2 dagas, 1 poción comprada en Taberna 1.",
      consequences: "El capitán bandido escapó y avisará al culto. El reloj del ritual avanza.",
    },
  };

  const session2 = {
    name: "Sesión 2: El lobo de la niebla",
    draftPrep: { opening: "Por la mañana, la niebla cubre Bosque 1." },
    prep: {
      characters: "Nivel 3. " + e("PJ Clériga", "pc.clerigo") + " compró una poción; " + e("PJ Guerrera", "pc.guerrera") +
        " quiere vengarse del capitán bandido.",
      opening: "Amanece en " + e("Bosque 1", "loc.bosque") + " y la niebla no deja ver a tres pasos. Se oyen aullidos.",
      scenes: [
        "- Emboscada de lobos en la niebla: " + formatCombatLink("Emboscada en Bosque 1", id("combat.emboscada")),
        "- Encuentran un carro volcado con la " + e("Carta del villano", "doc.carta") + ".",
        "- Si van a " + e("Mazmorra 1", "loc.mazmorra") + ": " + formatCombatLink("Combate en Sala 2", id("combat.sala2")),
        "- Encuentro aleatorio si se pierden: " + formatTableEmbed("Encuentros en Bosque 1", id("table.encuentros")),
      ].join("\n"),
      discoveries: [
        "- " + carried,
        "- El Lobo de la niebla lleva un collar de hierro del culto.",
        "- La carta fija el ritual para la noche sin luna (30 de Marzo).",
      ].join("\n"),
      locations: e("Bosque 1", "loc.bosque") + " (niebla, árboles caídos) y la entrada de " +
        e("Mazmorra 1", "loc.mazmorra") + ".",
      npcs: e("PNJ Maga", "npc.maga") + " puede aparecer si lanzan magia cerca de " + e("Ruinas 1", "loc.ruinas") + ".",
      opposition: e("Lobo de la niebla", "mon.lobo") + " con 3 " + book("Wolf", CREATURES.wolf.ref) + "; en la mazmorra, " +
        e("PNJ Villano", "npc.villano") + " y sus sectarios. Ojo con " + book("Frightened", "condition/frightened|phb") + ".",
      rewards: "Collar de hierro (pista), 50 po de la Misión 1, " + e("Poción de curación", "item.pocion") + " en Sala 2.",
    },
    cast: ["mon.lobo", "loc.bosque", "doc.carta", "npc.maga", "npc.villano", "loc.mazmorra", "threat.ritual"],
    combats: ["combat.emboscada", "combat.sala2"],
  };

  const session3 = {
    name: "Sesión 3: La noche sin luna",
    prep: { opening: "Borrador: la noche del ritual en " + e("Mazmorra 1", "loc.mazmorra") + "." },
  };

  return { carried, session1, session2, session3 };
}
