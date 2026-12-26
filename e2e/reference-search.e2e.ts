import { expect, test } from "./harness.js";

for (const mode of ["manage", "table"]) {
  test(`Reference keeps focus and caret while searching in ${mode}`, async ({ page }) => {
    await page.goto(`/${mode}/reference?ref=item%2Flongsword%7Cphb`);
    await expect(page.getByText("Longsword", { exact: true }).last()).toBeVisible();
    const search = page.locator("#reference-query");
    await search.click();
    let value = "";
    for (const letter of "gobln") {
      await page.keyboard.type(letter);
      value += letter;
      await expect(search).toHaveValue(value);
      await expect(search).toBeFocused();
    }
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.type("i");
    await expect(search).toHaveValue("goblin");
    await expect(search).toBeFocused();
    await expect(page.getByRole("button", { name: /goblin/i })).toBeVisible();
  });
}

test("a long chapter shows reading progress and returns to the top", async ({ page }) => {
  const entries = ["Dawn", "Noon", "Dusk"].map(name => ({
    type: "entries", name, entries: Array.from({ length: 60 }, (_, index) => `${name} paragraph ${index}`),
  }));
  await page.route(/\/book\/record\?/, route => route.fulfill({ json: {
    ref: "section/long-day|test", kind: "section", name: "Long day", source: "TEST", page: 1, srd: true, facets: {},
    raw: { type: "section", name: "Long day", entries },
  } }));
  await page.goto("/manage/reference?ref=section%2Flong-day%7Ctest");
  const panel = page.getByRole("region", { name: "Book record" });
  const progress = panel.getByRole("progressbar");
  await expect(progress).toHaveJSProperty("value", 0);
  await expect(panel.getByRole("button", { name: "Back to top" })).toHaveCount(0);
  await panel.evaluate(element => { element.scrollTop = element.scrollHeight; });
  await expect.poll(() => progress.evaluate(element => (element as HTMLProgressElement).value)).toBeGreaterThan(0.95);
  await panel.getByRole("button", { name: "Back to top" }).click();
  await expect(progress).toHaveJSProperty("value", 0);
  await panel.getByRole("combobox").selectOption("Dusk");
  await expect(page).toHaveURL(/heading=Dusk/);
  await expect(panel.getByText("Dusk paragraph 0", { exact: true })).toBeVisible();
  await expect(panel.getByText("Dawn paragraph 0", { exact: true })).toHaveCount(0);
});
