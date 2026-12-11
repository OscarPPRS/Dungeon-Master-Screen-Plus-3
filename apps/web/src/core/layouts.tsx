import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useNavigate } from "react-router-dom";
import { DiceTray, DiceTrayProvider } from "../features/reference/dice/index.js";
import { campaignKey } from "../features/world/requests.js";
import { CampaignScope, scopedLink, useCampaignScope, type ShellMode } from "./campaign-scope.js";
import { t, type MessageKey } from "./i18n.js";
import { LanguagePicker } from "./LanguagePicker.js";
import { Button, EmptyState, Icon, IconButton, PageHeader, ThemeToggle, ToastProvider, useConfirm, type IconName } from "./ui/index.js";
import "./layouts.css";

const CommonSearch = lazy(() => import("./CommonSearch.js"));

const navigation: Record<ShellMode, Array<[string, MessageKey, IconName]>> = {
  manage: [
    ["", "nav.home", "home"], ["campaigns", "nav.campaigns", "campaigns"], ["world", "nav.world", "world"],
    ["tree", "nav.tree", "outline"], ["map", "nav.map", "map"], ["sessions", "nav.sessions", "sessions"], ["party", "nav.party", "users"], ["generators", "nav.generators", "generators"],
    ["reference", "nav.reference", "reference"], ["ai", "nav.ai", "ai"],
  ],
  table: [
    ["home", "nav.home", "home"], ["map", "nav.map", "map"], ["combat", "nav.combat", "combat"],
    ["notes", "nav.notes", "notes"], ["party", "nav.party", "users"], ["world", "nav.world", "world"], ["reference", "nav.reference", "reference"],
    ["generators", "nav.generators", "generators"],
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
      <ToastProvider>
        <header className="shell-header">
          <Link to={scopedLink(home, scope)} className="shell-brand">
            <span className="shell-seal" aria-hidden="true"><Icon name="dice" /></span>
            <span>{t("app.title")}</span>
          </Link>
          <div className="shell-controls">
            <label className="shell-picker shell-campaign">
              <Icon name="campaigns" />
              <span className="shell-picker-label">{t("campaigns.current")}</span>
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
            <button ref={searchButton} type="button" className="ui-button ui-secondary shell-search-button"
              aria-haspopup="dialog" onClick={() => setSearchOpen(true)}>
              <Icon name="search" /><span>{t("shell.search")}</span><kbd aria-hidden="true">/</kbd>
            </button>
            <ThemeToggle />
            <LanguagePicker />
            {table && <TableMenu onPrepare={() => navigate(scopedLink("/manage", scope))} />}
          </div>
        </header>
        <div className="shell-rail">
          {/* Table mode keeps the switch in the header menu so a stray tap on the bottom bar can't leave the game. */}
          {!table && <nav className="shell-modes" aria-label={t("mode.choose")}>
            {(["manage", "table"] as const).map(target => <Link key={target}
              aria-current={target === mode ? "true" : undefined} to={scopedLink(target === "table" ? "/table/home" : "/manage", scope)}>
              <Icon name={target === "manage" ? "prepare" : "run"} />
              <span>{t(target === "manage" ? "mode.manage" : "mode.table")}</span>
            </Link>)}
          </nav>}
          <nav className={table ? "tabbar shell-nav" : "shell-nav"} aria-label={t(table ? "mode.table" : "mode.manage")}>
            {navigation[mode].map(([path, label, icon]) => <NavLink key={path} end={!path || path === "home"}
              to={scopedLink("/" + mode + (path ? "/" + path : ""), scope)}>
              <Icon name={icon} /><span>{t(label)}</span>
            </NavLink>)}
          </nav>
          {!table && failed && <span className="shell-status" role="status">
            <Icon name="warning" /> {t("shell.campaignListUnavailable")}
          </span>}
        </div>
        <main className="shell-main"><DiceTrayProvider><Outlet /><DiceTray /></DiceTrayProvider></main>
        {searchOpen && <Suspense fallback={<span className="shell-search-loading" role="status">{t("world.loading")}</span>}>
          <CommonSearch mode={mode} onClose={() => { setSearchOpen(false); requestAnimationFrame(() => searchButton.current?.focus()); }} />
        </Suspense>}
      </ToastProvider>
    </div>
  </CampaignScope.Provider>;
}

/** Header overflow menu in Table mode: leaving the table asks first. */
function TableMenu({ onPrepare }: { onPrepare: () => void }) {
  const [open, setOpen] = useState(false);
  const [dialog, confirm] = useConfirm();
  const root = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    function outside(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      setOpen(false);
      toggle.current?.focus();
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  return <div className="shell-menu" ref={root}>
    {dialog}
    <IconButton ref={toggle} icon="more" label={t("shell.more")} aria-haspopup="true" aria-expanded={open}
      aria-controls="shell-menu-panel" onClick={() => setOpen(!open)} />
    {open && <div id="shell-menu-panel" className="shell-menu-panel anim-pop">
      <Button variant="ghost" icon="prepare" onClick={async () => {
        setOpen(false);
        if (await confirm({ title: t("shell.leaveTable"), message: t("shell.leaveTableMessage"), confirmLabel: t("shell.leave") })) onPrepare();
        else toggle.current?.focus();
      }}>{t("mode.manage")}</Button>
    </div>}
  </div>;
}

export function ManageLayout() {
  return <CampaignShell mode="manage" />;
}

export function TableLayout() {
  return <CampaignShell mode="table" />;
}

export function Placeholder({ title }: { title: MessageKey }) {
  return <section className="placeholder">
    <PageHeader title={t(title)} />
    <EmptyState icon="compass" title={t("placeholder.soon")} />
  </section>;
}
