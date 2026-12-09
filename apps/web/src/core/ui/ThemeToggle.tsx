/**
 * Dark ⇄ parchment switch for the shell header. The choice is stored in localStorage ("dmsp.theme").
 *
 *   <ThemeToggle />
 */
import { t } from "../i18n.js";
import { IconButton } from "./Button.js";
import { useTheme } from "./theme.js";

export function ThemeToggle({ className }: { className?: string }) {
  const [theme, setTheme] = useTheme();
  const parchment = theme === "parchment";
  return <IconButton className={className} icon={parchment ? "moon" : "sun"} pressed={parchment}
    label={t("ui.theme.parchment")} title={t(parchment ? "ui.theme.toDark" : "ui.theme.toParchment")}
    onClick={() => setTheme(parchment ? "dark" : "parchment")} />;
}
