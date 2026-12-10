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
