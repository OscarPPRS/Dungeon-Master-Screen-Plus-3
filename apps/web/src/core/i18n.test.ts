import { afterEach, expect, it, vi } from "vitest";

vi.mock("./i18n.es.js", async importOriginal => {
  const { es } = await importOriginal<typeof import("./i18n.es.js")>();
  const messages = { ...es };
  delete messages["map.loading"];
  return { es: messages };
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

it("defaults to English, persists a selection, and falls back for missing translations", async () => {
  const entries = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => entries.set(key, value),
  });
  const { getLanguage, loadLanguage, setLanguage, t } = await import("./i18n.js");
  expect(getLanguage()).toBe("en");
  const englishLoading = t("map.loading");
  await loadLanguage("es");
  setLanguage("es");
  expect(t("world.currentLocation")).toBe("Ubicación actual");
  expect(t("map.noCampaign")).toContain("?campaign=<campaign ID>");
  expect(t("map.loading")).toBe(englishLoading);

  vi.resetModules();
  expect((await import("./i18n.js")).getLanguage()).toBe("es");
  entries.set("dmsp.language", "unexpected");
  vi.resetModules();
  expect((await import("./i18n.js")).getLanguage()).toBe("en");
});

it("allows switching for the visit when storage is blocked", async () => {
  const blocked = () => { throw new Error("Storage is blocked"); };
  vi.stubGlobal("localStorage", { getItem: blocked, setItem: blocked });
  const { getLanguage, loadLanguage, setLanguage, t } = await import("./i18n.js");
  expect(getLanguage()).toBe("en");
  await loadLanguage("es");
  setLanguage("es");
  expect(t("nav.world")).toBe("Mundo");
});
