/**
 * OLED → Ink & Leather → Parchment theme cycler for the shell header. Stored in localStorage ("dmsp.theme").
 *
 *   <ThemeToggle />
 */
import { t, type MessageKey } from "../i18n.js";
import { IconButton } from "./Button.js";
import type { IconName } from "./Icon.js";
import { cycleTheme, useTheme, type Theme } from "./theme.js";

const themeMeta: Record<Theme, { icon: IconName; nextTitle: MessageKey }> = {
  oled: { icon: "moon", nextTitle: "ui.theme.toLeather" },
  leather: { icon: "palette", nextTitle: "ui.theme.toParchment" },
  parchment: { icon: "sun", nextTitle: "ui.theme.toOled" },
};

export function ThemeToggle({ className }: { className?: string }) {
  const [theme] = useTheme();
  const meta = themeMeta[theme];
  return <IconButton className={className} icon={meta.icon} pressed={theme !== "oled"}
    label={t("ui.theme.cycle")} title={t(meta.nextTitle)}
    onClick={() => { cycleTheme(); }} />;
}
