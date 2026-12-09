import { createContext, useContext } from "react";
import { getLanguage, t, type Language } from "./i18n.js";
import { Icon } from "./ui/Icon.js";
import "./layouts.css";

export const LanguageChange = createContext<(language: Language) => void>(() => {});

export function LanguagePicker() {
  const changeLanguage = useContext(LanguageChange);
  return <label className="shell-picker shell-language">
    <Icon name="language" />
    <span className="shell-picker-label">{t("shell.language")}</span>
    <select value={getLanguage()} onChange={event => changeLanguage(event.target.value === "es" ? "es" : "en")}>
      <option value="en" lang="en">English</option>
      <option value="es" lang="es">Castellano</option>
    </select>
  </label>;
}
