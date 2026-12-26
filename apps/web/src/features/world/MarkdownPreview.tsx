import { memo, useState, type ReactNode } from "react";
import Markdown from "react-markdown";
import { Link } from "react-router-dom";
import { tableDie, type TableRoll } from "@dmsp/generators";
import { ApiRequestError } from "../../core/api.js";
import { t } from "../../core/i18n.js";
import { Badge, Button, IconButton } from "../../core/ui/index.js";
import { tablesPath } from "../tables/requests.js";
import { BookLink, referenceFromHref } from "./BookLink.js";
import { remarkMentions } from "./mentions.js";
import { errorText, save } from "./requests.js";

/** `onAppend` (Table mode sessions) offers to copy a table roll into the session journal. */
export default memo(function MarkdownPreview({ campaignId, body, table = false, onAppend }: {
  campaignId: string; body: string; table?: boolean; onAppend?: (text: string) => void;
}) {
  return <div className="world-markdown">
    <Markdown skipHtml remarkPlugins={[[remarkMentions, campaignId, table]]}
      components={{ a: ({ node: _, className, href, children }) => {
        const chip = className?.split(" ").includes("world-chip") && href;
        const reference = chip ? referenceFromHref(href) : undefined;
        return reference ? <BookLink reference={reference} label={textOf(children)} table={table}>{children}</BookLink>
        : chip ? <Link className={className} to={chip}>{children}</Link>
        : className === "world-roll" && href?.startsWith("#roll-table-")
        ? <TableRollButton campaignId={campaignId} tableId={href.slice("#roll-table-".length)} onAppend={onAppend}>{children}</TableRollButton>
        : <a href={href}>{children}</a>;
      } }}>
      {body}
    </Markdown>
  </div>;
});

function textOf(children: ReactNode): string {
  return typeof children === "string" ? children : Array.isArray(children) ? children.map(textOf).join("") : "";
}

async function rollTable(campaignId: string, tableId: string) {
  try {
    return await save<TableRoll>(tablesPath(campaignId) + "/" + tableId + "/roll", {});
  } catch (reason) {
    // Library tables (shared by every campaign) live outside the campaign scope.
    if (!(reason instanceof ApiRequestError && reason.status === 404)) throw reason;
    return save<TableRoll>(tablesPath(null) + "/" + tableId + "/roll", {});
  }
}

function TableRollButton({ campaignId, tableId, onAppend, children }: {
  campaignId: string; tableId: string; onAppend?: (text: string) => void; children: ReactNode;
}) {
  const [result, setResult] = useState<TableRoll>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [appended, setAppended] = useState(false);
  const label = typeof children === "string" ? children : Array.isArray(children) ? children.join("") : "";
  async function roll() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      setResult(await rollTable(campaignId, tableId));
      setAppended(false);
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  }
  return <span className="world-roll" data-table-roll={tableId}>
    <Button icon="dice" disabled={busy} onClick={() => void roll()} aria-label={t("tables.roll") + " " + label}>{children}</Button>
    {result && <span className="world-roll-result" role="status">
      {result.totalWeight > 1 && <span className="world-muted">{tableDie(result.totalWeight)}: {result.roll}</span>} {result.entry.text}
      {onAppend && <IconButton icon="notes" label={t("tables.addToJournal")} pressed={appended} disabled={appended}
        onClick={() => { onAppend(label + ": " + result.entry.text); setAppended(true); }} />}
    </span>}
    {error && <span role="alert" className="world-roll-result">{error}</span>}
  </span>;
}
