import { useDeferredValue, useMemo } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ROUTES } from "@dmsp/shared";
import { useCurrentCampaign } from "../../core/campaign-scope.js";
import { getLanguage, t, type MessageKey } from "../../core/i18n.js";
import { Badge, Chip, EmptyState, PageHeader, Skeleton } from "../../core/ui/index.js";
import type { LootEntry } from "../../sync/index.js";
import { formatLogTime } from "./TableSession.js";
import { sessionQuery, type Session } from "./SessionsPage.js";
import { filterLoot, formatCp, lootLedger, recipients, searchJournal, totalCp, type JournalField } from "./journal.js";
import { Highlight, MentionText, useCampaignList } from "./journal-ui.js";
import { sourceHref } from "./LootForm.js";
import "../world/world.css";
import "./sessions.css";

const fieldLabel: Record<JournalField, MessageKey> = {
  name: "sessions.name", characters: "sessions.characters", opening: "sessions.opening", scenes: "sessions.scenes",
  discoveries: "sessions.discoveries", locations: "sessions.locations", npcs: "sessions.npcs",
  opposition: "sessions.opposition", rewards: "sessions.rewards", log: "session.log", outcome: "sessions.outcome",
  treasure: "sessions.treasure", consequences: "sessions.consequences", loot: "loot.title", improvised: "npc.improvised",
};
const sources: LootEntry["source"][] = ["encounter", "location", "shop", "other"];

function JournalPage({ table }: { table: boolean }) {
  const { campaignId, campaign } = useCurrentCampaign();
  const [query, setQuery] = useSearchParams();
  const view = query.get("view") === "loot" ? "loot" : "search";
  const set = (changes: Record<string, string>) => setQuery(previous => {
    const next = new URLSearchParams(previous);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    return next;
  }, { replace: true });
  return <section className={"world-feature sessions journal" + (table ? " is-table" : "")}>
    <PageHeader icon="search" title={t("journal.title")} eyebrow={campaign?.name}
      back={campaignId ? <Link to={(table ? "/table/notes?" : "/manage/sessions?") + new URLSearchParams({ campaign: campaignId })}>
        {t("nav.sessions")}</Link> : undefined} />
    <nav className="session-live-tabs" aria-label={t("journal.title")}>
      <Chip icon="search" selected={view === "search"} onClick={() => set({ view: "" })}>{t("journal.search")}</Chip>
      <Chip icon="gem" selected={view === "loot"} onClick={() => set({ view: "loot" })}>{t("loot.ledger")}</Chip>
    </nav>
    {!campaignId ? <EmptyState icon="campaigns" title={t("campaigns.choose")} />
      : <Journal key={campaignId} campaignId={campaignId} table={table} view={view} query={query} set={set} />}
  </section>;
}

function Journal({ campaignId, table, view, query, set }: {
  campaignId: string; table: boolean; view: "search" | "loot"; query: URLSearchParams; set: (changes: Record<string, string>) => void;
}) {
  const result = useCampaignList<Session>(campaignId, "sessions", ROUTES.sessions.replace(":campaignId", campaignId) + "/journal", false);
  if (result.error) return <p role="alert">{result.error}</p>;
  if (!result.data) return <Skeleton />;
  return <>
    {result.offline && <Badge tone="info" icon="info">{t("journal.offline")}</Badge>}
    {view === "search" ? <Search sessions={result.data} table={table} text={query.get("q") ?? ""} set={set} />
      : <Ledger campaignId={campaignId} sessions={result.data} table={table} query={query} set={set} />}
  </>;
}

function sessionLink(session: Pick<Session, "id" | "campaignId">, table: boolean) {
  return (table ? "/table/notes?" : "/manage/sessions?") + sessionQuery(session.campaignId, session.id);
}

function Search({ sessions, table, text, set }: {
  sessions: Session[]; table: boolean; text: string; set: (changes: Record<string, string>) => void;
}) {
  const deferred = useDeferredValue(text);
  const results = useMemo(() => searchJournal(sessions, deferred), [sessions, deferred]);
  const count = results.reduce((sum, result) => sum + result.hits.length, 0);
  return <div className="world-stack">
    <label className="world-field">{t("journal.search")}
      <input type="search" autoFocus={!table} value={text} placeholder={t("journal.placeholder")}
        onChange={event => set({ q: event.target.value })} />
    </label>
    {deferred.trim() && <p role="status">{t("journal.results").replace("{count}", String(count)).replace("{sessions}", String(results.length))}</p>}
    {deferred.trim() && !results.length && <EmptyState compact icon="search" title={t("journal.noResults")} />}
    <ol className="journal-results">{results.map(({ session, hits }) => <li key={session.id}>
      <h3><Link to={sessionLink(session, table)}>{session.name}</Link> <Badge>{t(`sessions.${session.status}`)}</Badge></h3>
      <ul>{hits.map((hit, index) => <li key={index}>
        <span className="journal-field">{t(fieldLabel[hit.field])}{hit.at && <> · <time dateTime={hit.at}>{formatLogTime(hit.at)}</time></>}</span>
        <span><Highlight text={hit.text} ranges={hit.ranges} /></span>
      </li>)}</ul>
    </li>)}</ol>
  </div>;
}

function Ledger({ campaignId, sessions, table, query, set }: {
  campaignId: string; sessions: Session[]; table: boolean; query: URLSearchParams; set: (changes: Record<string, string>) => void;
}) {
  const rows = useMemo(() => lootLedger(sessions), [sessions]);
  const source: LootEntry["source"] | "" = sources.find(kind => kind === query.get("source")) ?? "";
  const filter = { query: query.get("find") ?? "", source, sessionId: query.get("from") ?? "", recipient: query.get("to") ?? "" };
  const shown = filterLoot(rows, filter);
  const names = recipients(rows);
  const language = getLanguage();
  const date = new Intl.DateTimeFormat(language, { dateStyle: "medium" });
  if (!rows.length) return <EmptyState icon="gem" title={t("loot.noneCampaign")}>{t("loot.hint")}</EmptyState>;
  return <div className="world-stack">
    <div className="world-fields journal-filters">
      <label className="world-field">{t("journal.search")}
        <input type="search" value={filter.query} onChange={event => set({ find: event.target.value })} />
      </label>
      <label className="world-field">{t("loot.source")}
        <select value={source} onChange={event => set({ source: event.target.value })}>
          <option value="">{t("loot.all")}</option>
          {sources.map(kind => <option key={kind} value={kind}>{t(`loot.source.${kind}`)}</option>)}
        </select>
      </label>
      <label className="world-field">{t("sessions.pickSession")}
        <select value={filter.sessionId} onChange={event => set({ from: event.target.value })}>
          <option value="">{t("loot.all")}</option>
          {sessions.filter(session => session.loot?.length).map(session => <option key={session.id} value={session.id}>{session.name}</option>)}
        </select>
      </label>
      <label className="world-field">{t("loot.recipient")}
        <select value={filter.recipient} onChange={event => set({ to: event.target.value })}>
          <option value="">{t("loot.all")}</option>
          {names.map(name => <option key={name} value={name}>{name}</option>)}
        </select>
      </label>
    </div>
    <p role="status">{t("loot.total").replace("{count}", String(shown.length)).replace("{value}", formatCp(totalCp(shown), language))}</p>
    <div className="journal-table-wrap">
      <table className="journal-table">
        <thead><tr>
          <th scope="col">{t("loot.item")}</th><th scope="col">{t("loot.value")}</th><th scope="col">{t("loot.from")}</th>
          <th scope="col">{t("loot.recipient")}</th><th scope="col">{t("sessions.pickSession")}</th>
        </tr></thead>
        <tbody>{shown.map(({ entry, session }) => {
          const href = sourceHref(entry, campaignId, table);
          return <tr key={entry.id}>
            <td><MentionText text={entry.item} campaignId={campaignId} table={table} />{entry.quantity > 1 && <> × {entry.quantity}</>}</td>
            <td className="journal-number">{entry.valueCp === null ? "—" : formatCp(entry.valueCp, language)}</td>
            <td>{t(`loot.source.${entry.source}`)}{entry.sourceLabel && <> · {href ? <Link to={href}>{entry.sourceLabel}</Link> : entry.sourceLabel}</>}</td>
            <td>{entry.recipient ? <MentionText text={entry.recipient} campaignId={campaignId} table={table} /> : t("loot.party")}</td>
            <td><Link to={sessionLink({ id: session.id, campaignId }, table)}>{session.name}</Link>
              {" · "}<time dateTime={entry.at}>{date.format(new Date(entry.at))}</time></td>
          </tr>;
        })}</tbody>
      </table>
    </div>
    {!shown.length && <EmptyState compact icon="filter" title={t("loot.noMatch")} />}
  </div>;
}

export function ManageJournal() { return <JournalPage table={false} />; }
export function TableJournal() { return <JournalPage table />; }
