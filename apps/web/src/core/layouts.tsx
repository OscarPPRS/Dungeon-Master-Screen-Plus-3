import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useNavigate } from "react-router-dom";
import { campaignKey } from "../features/world/requests.js";
import { CampaignScope, scopedLink, useCampaignScope, type ShellMode } from "./campaign-scope.js";
import { t, type MessageKey } from "./i18n.js";
import { LanguagePicker } from "./LanguagePicker.js";
import "./layouts.css";

const CommonSearch = lazy(() => import("./CommonSearch.js"));

const navigation: Record<ShellMode, Array<[string, MessageKey]>> = {
  manage: [
    ["", "nav.home"], ["campaigns", "nav.campaigns"], ["world", "nav.world"], ["map", "nav.map"],
    ["sessions", "nav.sessions"], ["generators", "nav.generators"], ["reference", "nav.reference"], ["ai", "nav.ai"],
  ],
  table: [
    ["home", "nav.home"], ["map", "nav.map"], ["combat", "nav.combat"], ["notes", "nav.notes"],
    ["world", "nav.world"], ["reference", "nav.reference"], ["generators", "nav.generators"],
  ],
};

function CampaignShell({ mode }: { mode: ShellMode }) {
  const table = mode === "table";
  const scope = useCampaignScope(table);
  const { campaigns, campaignId, loading, failed } = scope;
  const navigate = useNavigate();
  const searchButton = useRef<HTMLButtonElement>(null);
  const home = table ? "/table/home" : "/manage";
  const [searchOpen, setSearchOpen] = useState(false);
  useEffect(() => {
    function openSearch(event: KeyboardEvent) {
      if (event.defaultPrevented || event.key !== "/" || event.altKey || event.ctrlKey || event.metaKey ||
        document.querySelector("dialog[open]") ||
        (event.target instanceof HTMLElement &&
          event.target.closest("input, textarea, select, [contenteditable]"))) return;
      event.preventDefault();
      searchButton.current?.focus();
      setSearchOpen(true);
    }
    window.addEventListener("keydown", openSearch);
    return () => window.removeEventListener("keydown", openSearch);
  }, []);

  return <CampaignScope.Provider value={scope}>
    <div className={`campaign-shell ${table ? "table" : "manage"}`}>
      <header className="shell-header">
        <Link to={scopedLink(home, scope)} className="shell-brand">{t("app.title")}</Link>
        <div className="shell-controls">
          <label className="shell-picker">
            <span>{t("campaigns.current")}</span>
            <select value={campaignId ?? ""} onChange={event => {
              const id = event.target.value;
              localStorage.setItem(campaignKey, id);
              navigate(scopedLink(home, { campaignId: id, sessionId: null }));
            }}>
              {!campaignId && <option value="" disabled>{t(loading ? "world.loading" : "campaigns.choose")}</option>}
              {campaignId && !scope.campaign && <option value={campaignId} disabled>
                {t(loading ? "world.loading" : "shell.campaignUnavailable")}
              </option>}
              {campaigns.map(entry => <option value={entry.id} key={entry.id}>{entry.name}</option>)}
            </select>
          </label>
          <button ref={searchButton} type="button" aria-haspopup="dialog" onClick={() => setSearchOpen(true)}>{t("shell.search")}</button>
          <LanguagePicker />
        </div>
      </header>
      <div className="shell-rail">
        <nav className="shell-modes" aria-label={t("mode.choose")}>
          {(["manage", "table"] as const).map(target => <Link key={target}
            aria-current={target === mode ? "true" : undefined} to={scopedLink(target === "table" ? "/table/home" : "/manage", scope)}>
            {t(target === "manage" ? "mode.manage" : "mode.table")}
          </Link>)}
        </nav>
        <nav className={table ? "tabbar shell-nav" : "shell-nav"} aria-label={t(table ? "mode.table" : "mode.manage")}>
          {navigation[mode].map(([path, label]) => <NavLink key={path} end={!path || path === "home"}
            to={scopedLink("/" + mode + (path ? "/" + path : ""), scope)}>{t(label)}</NavLink>)}
        </nav>
        {!table && failed && <span className="shell-status" role="status">
          {t("shell.campaignListUnavailable")}
        </span>}
      </div>
      <main className="shell-main"><Outlet /></main>
      {searchOpen && <Suspense fallback={<span className="shell-search-loading" role="status">{t("world.loading")}</span>}>
        <CommonSearch mode={mode} onClose={() => { setSearchOpen(false); requestAnimationFrame(() => searchButton.current?.focus()); }} />
      </Suspense>}
    </div>
  </CampaignScope.Provider>;
}

export function ManageLayout() {
  return <CampaignShell mode="manage" />;
}

export function TableLayout() {
  return <CampaignShell mode="table" />;
}

export function Placeholder({ title }: { title: MessageKey }) {
  return <section className="placeholder"><h1>{t(title)}</h1><p>{t("placeholder.soon")}</p></section>;
}
