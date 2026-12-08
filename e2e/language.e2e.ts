import { expect, test } from "./harness.js";

test.use({ locale: "es-ES" });

test("switches the active page and remembers the language across routes and reloads", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("combobox", { name: "Language" })).toHaveValue("en");
  await page.getByRole("link", { name: /^Prepare/ }).click();
  await page.getByRole("link", { name: "AI prompts" }).click();
  await expect(page.getByRole("heading", { name: "AI prompts" })).toBeVisible();
  await page.getByRole("combobox", { name: "Language" }).selectOption("es");
  await expect(page).toHaveURL(/\/manage\/ai$/);
  await expect(page.locator("html")).toHaveAttribute("lang", "es");
  await expect(page.getByRole("heading", { name: "Prompts de IA" })).toBeVisible();
  await page.getByRole("link", { name: "Dirigir", exact: true }).click();
  await expect(page.getByText("Preparación sin conexión", { exact: false })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("combobox", { name: "Idioma" })).toHaveValue("es");
  await page.getByRole("combobox", { name: "Idioma" }).selectOption("en");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.getByText("Offline preparation", { exact: false })).toBeVisible();
});
