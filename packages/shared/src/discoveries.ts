/** The clues of a session's prep, one per line, with the id used to mark them revealed. Stored ids depend on this hash: never change it. */
export function discoveries(body: string) {
  const discoveryOccurrences = new Map<number, number>();
  return body.split("\n")
    .map(line => line.trim().replace(/^[-*+]\s+(?:\[[ xX]\]\s*)?/, ""))
    .filter(Boolean)
    .map(text => {
      let hash = 2166136261;
      for (let index = 0; index < text.length; index++) hash = Math.imul(hash ^ text.charCodeAt(index), 16777619);
      const occurrence = (discoveryOccurrences.get(hash) ?? 0) + 1;
      discoveryOccurrences.set(hash, occurrence);
      return { text, id: "discovery-" + (hash >>> 0).toString(16) + "-" + occurrence };
    });
}
