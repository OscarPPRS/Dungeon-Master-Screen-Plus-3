import { useEffect, useState } from "react";
import { NavLink, Outlet } from "react-router-dom";
import { ROUTES, type HealthResponse } from "@dmsp/shared";
import { api } from "./api.js";
import { t, type MessageKey } from "./i18n.js";
import "./layouts.css";

function ServerStatus() {
  const [online, setOnline] = useState<boolean | null>(null);
  useEffect(() => {
    api<HealthResponse>(ROUTES.health).then(() => setOnline(true), () => setOnline(false));
  }, []);
  return (
    <span className={`status ${online ? "ok" : "off"}`}>
      {t("status.server")}: {online === null ? "…" : t(online ? "status.online" : "status.offline")}
    </span>
  );
}

/** Manage mode (PC): wide layout with a sidebar. Features add their routes under /manage. */
const MANAGE_NAV: Array<[string, MessageKey]> = [
  ["campaigns", "nav.campaigns"], ["world", "nav.world"], ["map", "nav.map"],
  ["sessions", "nav.sessions"], ["generators", "nav.generators"], ["reference", "nav.reference"],
  ["ai", "nav.ai"],
];

export function ManageLayout() {
  return (
    <div className="manage">
      <aside>
        <NavLink to="/" className="brand">{t("app.title")}</NavLink>
        <nav>{MANAGE_NAV.map(([to, key]) => <NavLink key={to} to={to}>{t(key)}</NavLink>)}</nav>
        <ServerStatus />
      </aside>
      <main><Outlet /></main>
    </div>
  );
}

/** Table mode (tablet, landscape 11"): bottom tab bar with large touch targets. */
const TABLE_NAV: Array<[string, MessageKey]> = [
  ["map", "nav.map"], ["world", "nav.world"], ["combat", "nav.combat"], ["generators", "nav.generators"],
  ["reference", "nav.reference"], ["notes", "nav.notes"],
];

export function TableLayout() {
  return (
    <div className="table">
      <main><Outlet /></main>
      <nav className="tabbar">{TABLE_NAV.map(([to, key]) => <NavLink key={to} to={to}>{t(key)}</NavLink>)}</nav>
    </div>
  );
}

export function Placeholder({ title }: { title: MessageKey }) {
  return <section className="placeholder"><h1>{t(title)}</h1><p>{t("placeholder.soon")}</p></section>;
}
