import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { ROUTES, type Page } from "@dmsp/shared";
import { DiceButton, DiceTray, DiceTrayProvider, useDice } from "../features/reference/dice/index.js";
import { campaignKey, useRequest } from "../features/world/requests.js";
import { CampaignScope, scopedLink, useCampaignScope, type ShellMode } from "./campaign-scope.js";
import { t, type MessageKey } from "./i18n.js";
import { LanguagePicker } from "./LanguagePicker.js";
import {
  Button, EmptyState, Icon, IconButton, PageHeader, ThemeToggle, ToastProvider, readStored, useConfirm, writeStored,
  type IconName,
} from "./ui/index.js";
import "./layouts.css";

const CommonSearch = lazy(() => import("./CommonSearch.js"));
const ShortcutsDialog = lazy(() => import("./ShortcutsDialog.js"));

const railCollapsedKey = "dmsp.railCollapsed";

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

function CampaignShell({ mode, onOffline, actions }: { mode: ShellMode; onOffline?: () => void; actions?: ReactNode }) {
  const scope = useCampaignScope(mode === "table");
  return <CampaignScope.Provider value={scope}>
    <ToastProvider>
      <DiceTrayProvider>
        <CampaignShellInner mode={mode} scope={scope} onOffline={onOffline} actions={actions} />
      </DiceTrayProvider>
    </ToastProvider>
  </CampaignScope.Provider>;
}

function CampaignShellInner({ mode, scope, onOffline, actions }: {
  mode: ShellMode; scope: ReturnType<typeof useCampaignScope>; onOffline?: () => void; actions?: ReactNode;
}) {
  const table = mode === "table";
  const { campaigns, campaignId, loading, failed } = scope;
  const navigate = useNavigate();
  const { toggle: toggleDice } = useDice();
  const searchButton = useRef<HTMLButtonElement>(null);
  const home = table ? "/table/home" : "/manage";
  const [searchOpen, setSearchOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [railCollapsed, setRailCollapsed] = useState(() => !table && readStored(railCollapsedKey) === "1");
  const wakeLock = useWakeLock(table);
  const gPending = useRef(false);
  const gTimer = useRef<number>();

  function toggleRail() {
    setRailCollapsed(previous => {
      const next = !previous;
      writeStored(railCollapsedKey, next ? "1" : "0");
      return next;
    });
  }

  useEffect(() => {
    function clearChord() {
      gPending.current = false;
      if (gTimer.current) {
        window.clearTimeout(gTimer.current);
        gTimer.current = undefined;
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented) return;
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "k") {
        if (document.querySelector("dialog[open]") && !searchOpen) return;
        event.preventDefault();
        clearChord();
        setSearchOpen(previous => !previous);
        return;
      }
      if (event.altKey || event.ctrlKey || event.metaKey || document.querySelector("dialog[open]") ||
        (event.target instanceof HTMLElement &&
          event.target.closest("input, textarea, select, [contenteditable]"))) {
        clearChord();
        return;
      }
      if (gPending.current) {
        const key = event.key.toLowerCase();
        clearChord();
        const destinations: Record<string, string> = {
          h: home,
          m: "/" + mode + "/map",
          s: table ? "/table/notes" : "/manage/sessions",
          c: "/" + mode + "/combat",
          t: "/" + mode + "/tree",
          w: "/" + mode + "/world",
          r: "/" + mode + "/reference",
        };
        const target = destinations[key];
        if (target) {
          event.preventDefault();
          navigate(scopedLink(target, scope));
          return;
        }
      }
      if (event.key === "/") {
        event.preventDefault();
        searchButton.current?.focus();
        setSearchOpen(true);
      } else if (event.key === "d" && !event.shiftKey) {
        event.preventDefault();
        toggleDice();
      } else if (event.key === "?") {
        event.preventDefault();
        setShortcutsOpen(true);
      } else if (event.key === "g" && !event.shiftKey) {
        gPending.current = true;
        gTimer.current = window.setTimeout(clearChord, 1000);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      clearChord();
    };
  }, [home, mode, navigate, scope, searchOpen, table, toggleDice]);

  const shellClass = `campaign-shell ${table ? "table" : "manage"}${!table && railCollapsed ? " rail-collapsed" : ""}`;

  return <div className={shellClass}>
    <header className="shell-header">
      <div className="shell-header-start">
        <Link to={scopedLink(home, scope)} className="shell-brand">
          <span className="shell-seal" aria-hidden="true"><Icon name="dice" /></span>
          <span>{t("app.title")}</span>
        </Link>
        {campaignId && <LiveStatusStrip mode={mode} scope={scope} />}
      </div>
      <div className="shell-controls">
        <label className="shell-picker shell-campaign">
          <Icon name="campaigns" />
          <select aria-label={t("campaigns.current")} value={campaignId ?? ""} onChange={event => {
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
          <Icon name="search" /><span>{t("shell.search")}</span><kbd aria-hidden="true">Ctrl K</kbd>
        </button>
        {actions}
        <DiceButton />
        {table && wakeLock.active && <span className="shell-wake-badge" title={t("shell.wakeLockOn")}>
          <Icon name="zap" label={t("shell.wakeLockOn")} />
        </span>}
        <ThemeToggle />
        <LanguagePicker />
        {table && <TableMenu wakeLock={wakeLock} onOffline={onOffline} onPrepare={() => navigate(scopedLink("/manage", scope))} />}
      </div>
    </header>
    <div className="shell-rail">
      {/* Table mode keeps the switch in the header menu so a stray tap on the bottom bar can't leave the game. */}
      {!table && <nav className="shell-modes" aria-label={t("mode.choose")}>
        {(["manage", "table"] as const).map(target => {
          const label = t(target === "manage" ? "mode.manage" : "mode.table");
          return <Link key={target} title={railCollapsed ? label : undefined}
            aria-current={target === mode ? "true" : undefined} to={scopedLink(target === "table" ? "/table/home" : "/manage", scope)}>
            <Icon name={target === "manage" ? "prepare" : "run"} />
            <span>{label}</span>
          </Link>;
        })}
      </nav>}
      <nav className={table ? "tabbar shell-nav" : "shell-nav"} aria-label={t(table ? "mode.table" : "mode.manage")}>
        {navigation[mode].map(([path, label, icon]) => {
          const text = t(label);
          return <NavLink key={path} end={!path || path === "home"} title={!table && railCollapsed ? text : undefined}
            to={scopedLink("/" + mode + (path ? "/" + path : ""), scope)}>
            <Icon name={icon} /><span>{text}</span>
          </NavLink>;
        })}
      </nav>
      {!table && failed && <span className="shell-status" role="status">
        <Icon name="warning" /> <span>{t("shell.campaignListUnavailable")}</span>
      </span>}
      {!table && <div className="shell-rail-footer">
        <IconButton className="shell-rail-toggle" icon={railCollapsed ? "chevron-right" : "chevron-left"}
          label={t(railCollapsed ? "shell.railExpand" : "shell.railCollapse")}
          title={t(railCollapsed ? "shell.railExpand" : "shell.railCollapse")}
          aria-expanded={!railCollapsed} onClick={toggleRail} />
      </div>}
    </div>
    <main className="shell-main"><Outlet /><DiceTray /></main>
    {searchOpen && <Suspense fallback={<span className="shell-search-loading" role="status">{t("world.loading")}</span>}>
      <CommonSearch mode={mode}
        onOpenShortcuts={() => { setSearchOpen(false); setShortcutsOpen(true); }}
        onClose={() => { setSearchOpen(false); requestAnimationFrame(() => searchButton.current?.focus()); }} />
    </Suspense>}
    {shortcutsOpen && <Suspense fallback={null}>
      <ShortcutsDialog onClose={() => setShortcutsOpen(false)} />
    </Suspense>}
  </div>;
}

type ActiveCombatSummary = { id: string; name: string; round: number; finished?: boolean; updatedAt: string };

/** World date and fight in progress, each hidden on the pages that already show it. */
function LiveStatusStrip({ mode, scope }: { mode: ShellMode; scope: ReturnType<typeof useCampaignScope> }) {
  const { pathname } = useLocation();
  const campaignId = scope.campaignId;
  const isHome = pathname === "/manage" || pathname === "/manage/" || pathname === "/table/home" || pathname === "/table/home/";
  const hideDate = isHome || pathname.includes("/world");
  const hideCombat = isHome || pathname.includes("/combat");
  const calendar = useRequest<{ currentDate: string | null }>(
    campaignId && !hideDate ? ROUTES.world.replace(":campaignId", encodeURIComponent(campaignId)) + "/calendar" : null,
  );
  const combats = useRequest<Page<ActiveCombatSummary>>(
    campaignId && !hideCombat ? ROUTES.combats.replace(":campaignId", encodeURIComponent(campaignId)) + "?limit=20&summary=1" : null,
  );
  const date = !hideDate ? calendar?.data?.currentDate : null;
  const activeCombat = !hideCombat
    ? combats?.data?.items
      ?.filter(row => row.round > 0 && !row.finished)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]
    : undefined;
  if (!date && !activeCombat) return null;
  return <div className="shell-live-strip">
    {date && <Link className="shell-live-pill" to={scopedLink("/" + mode + "/world", scope)} title={t("clock.calendar")}>
      <Icon name="calendar" /><span>{date}</span>
    </Link>}
    {activeCombat && <Link className="shell-live-pill is-combat"
      to={scopedLink("/" + mode + "/combat", scope, { encounter: activeCombat.id })}
      title={t("shell.activeCombat")}>
      <Icon name="combat" /><span>{activeCombat.name}</span>
    </Link>}
  </div>;
}

type WakeLockSentinelLike = { release: () => Promise<void>; addEventListener: (type: "release", fn: () => void) => void };
type NavigatorWithWakeLock = Navigator & { wakeLock?: { request: (type: "screen") => Promise<WakeLockSentinelLike> } };

function useWakeLock(activeMode: boolean) {
  const supported = activeMode && typeof navigator !== "undefined" && Boolean((navigator as NavigatorWithWakeLock).wakeLock);
  const [enabled, setEnabled] = useState(false);
  const [active, setActive] = useState(false);
  const sentinel = useRef<WakeLockSentinelLike | null>(null);

  const acquire = useCallback(async () => {
    const api = (navigator as NavigatorWithWakeLock).wakeLock;
    if (!api || sentinel.current) return;
    try {
      const lock = await api.request("screen");
      sentinel.current = lock;
      setActive(true);
      lock.addEventListener("release", () => {
        if (sentinel.current === lock) sentinel.current = null;
        setActive(false);
      });
    } catch {
      setActive(false);
    }
  }, []);

  const release = useCallback(() => {
    const current = sentinel.current;
    sentinel.current = null;
    setActive(false);
    if (current) void current.release().catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!supported || !enabled) {
      release();
      return;
    }
    void acquire();
    function onVisibility() {
      if (document.visibilityState === "visible") void acquire();
    }
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      release();
    };
  }, [acquire, enabled, release, supported]);

  const toggle = useCallback(() => setEnabled(previous => !previous), []);
  return { supported, enabled, active, toggle };
}

/** Header overflow menu in Table mode: leaving the table asks first; Screen Wake Lock toggle when supported. */
function TableMenu({ onPrepare, onOffline, wakeLock }: { onPrepare: () => void; onOffline?: () => void; wakeLock: ReturnType<typeof useWakeLock> }) {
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
      {wakeLock.supported && <Button variant="ghost" icon="zap" aria-pressed={wakeLock.enabled}
        onClick={() => { wakeLock.toggle(); setOpen(false); }}>
        {t(wakeLock.enabled ? "shell.wakeLockOn" : "shell.wakeLockOff")}
      </Button>}
      {onOffline && <Button variant="ghost" icon="save" onClick={() => { setOpen(false); onOffline(); }}>
        {t("tableOffline.title")}
      </Button>}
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

/** `onOffline` opens the panel that saves the campaign on this device; `actions` go in the header. */
export function TableLayout({ onOffline, actions }: { onOffline?: () => void; actions?: ReactNode }) {
  return <CampaignShell mode="table" onOffline={onOffline} actions={actions} />;
}

export function Placeholder({ title }: { title: MessageKey }) {
  return <section className="placeholder">
    <PageHeader title={t(title)} />
    <EmptyState icon="compass" title={t("placeholder.soon")} />
  </section>;
}
