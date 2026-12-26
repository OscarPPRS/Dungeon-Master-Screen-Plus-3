/**
 * Menus and popovers built on <details class="is-menu"> close on an outside press or Escape, and after one of the
 * buttons directly in an action menu (class "is-actions") is chosen. Installed once, with the UI primitives.
 */
const openMenus = "details.is-menu[open]";
if (typeof document !== "undefined") {
  document.addEventListener("pointerdown", event => {
    for (const element of document.querySelectorAll<HTMLDetailsElement>(openMenus)) {
      if (!element.contains(event.target as Node)) element.open = false;
    }
  });
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape") return;
    const element = (event.target as Element | null)?.closest?.<HTMLDetailsElement>(openMenus);
    if (!element) return;
    event.preventDefault();
    element.open = false;
    element.querySelector("summary")?.focus();
  });
  document.addEventListener("click", event => {
    const button = (event.target as Element | null)?.closest?.("button");
    const menu = button?.closest<HTMLDetailsElement>("details.is-actions[open]");
    if (menu) menu.open = false;
  });
}
export {};
