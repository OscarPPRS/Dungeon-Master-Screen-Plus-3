import { useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ROUTES, type Campaign, type Entity } from "@dmsp/shared";
import { t } from "../../core/i18n.js";
import { RequestStatus, typeLabel } from "../world/controls.js";
import { campaignKey, entitiesPath, sortedByName, useRequest } from "../world/requests.js";
import { copyPrompt, preparePrompt, promptTemplates, selectedContext, type PromptTemplate } from "./prompts.js";
import "./prompts.css";

const templates = Object.keys(promptTemplates) as PromptTemplate[];

export default function PromptsPage() {
  const [query] = useSearchParams();
  const campaignId = query.get("campaign")?.trim() || localStorage.getItem(campaignKey);
  const campaign = useRequest<Campaign>(campaignId ? ROUTES.campaigns + "/" + encodeURIComponent(campaignId) : null);

  return <section className="prompt-page">
    <header>
      <h1>{t("nav.ai")}</h1>
      <p>{t("ai.intro")}</p>
      {campaign?.data && <strong>{campaign.data.name} </strong>}
      <Link to="/manage/campaigns">{t("campaigns.choose")}</Link>
    </header>
    {campaignId ? <RequestStatus result={campaign} /> : <p>{t("ai.noCampaign")}</p>}
    {campaign?.data && <PromptComposer key={campaign.data.id} campaignId={campaign.data.id} />}
  </section>;
}

function PromptComposer({ campaignId }: { campaignId: string }) {
  const request = useRequest<Entity[]>(entitiesPath(campaignId), 0, true);
  const [template, setTemplate] = useState<PromptTemplate>("npc");
  const [brief, setBrief] = useState("");
  const [search, setSearch] = useState("");
  const [selection, setSelection] = useState(new Map<string, boolean>());
  const [draft, setDraft] = useState<string | null>(null);

  if (draft !== null) {
    return <PromptEditor draft={draft} setDraft={setDraft} close={() => setDraft(null)} />;
  }

  const entries = sortedByName(request?.data ?? []).filter(entry => entry.campaignId === campaignId && !entry.deletedAt);
  const context = selectedContext(entries, selection, campaignId);
  const searchTerm = search.trim().toLowerCase();
  const matching = entries.filter(entry => entry.name.toLowerCase().includes(searchTerm));

  function choose(id: string, includeNotes: boolean | undefined) {
    setSelection(previous => {
      const next = new Map(previous);
      if (includeNotes === undefined) next.delete(id);
      else next.set(id, includeNotes);
      return next;
    });
  }

  return <form className="prompt-panel" onSubmit={event => {
    event.preventDefault();
    setDraft(preparePrompt(template, brief, context));
  }}>
    <label className="prompt-field">{t("ai.template")}
      <select value={template} onChange={event => setTemplate(event.target.value as PromptTemplate)}>
        {templates.map(option => <option key={option} value={option}>{t(`ai.template.${option}`)}</option>)}
      </select>
    </label>
    <label className="prompt-field">{t("ai.brief")}
      <textarea rows={3} value={brief} onChange={event => setBrief(event.target.value)} />
    </label>
    <fieldset className="prompt-panel">
      <legend>{t("ai.context")}</legend>
      <p>{t("ai.contextHelp")}</p>
      <RequestStatus result={request} />
      {request?.data && <>
        <label className="prompt-field">{t("ai.search")}
          <input type="search" value={search} onChange={event => setSearch(event.target.value)} />
        </label>
        {matching.length ? <ul className="prompt-entries">
          {matching.map(entry => <li key={entry.id}><label>
            <input type="checkbox" checked={selection.has(entry.id)} onChange={event => {
              choose(entry.id, event.target.checked ? false : undefined);
            }} />
            {entry.name} ({typeLabel(entry.type)})
          </label></li>)}
        </ul> : <p>{t("ai.noResults")}</p>}
      </>}
      <h2>{t("ai.selected")}</h2>
      {context.length ? <ul className="prompt-selected">{context.map(entry => <li key={entry.id}>
        <strong>{entry.name} ({typeLabel(entry.type)})</strong>
        {entry.summary.trim() && <p>{entry.summary}</p>}
        {entry.hasNotes && <label>
          <input type="checkbox" checked={selection.get(entry.id) === true} onChange={event => choose(entry.id, event.target.checked)} />
          {t("ai.includeNotes")} · {entry.name}
        </label>}
        {entry.notes.trim() && <p>{entry.notes}</p>}
      </li>)}</ul> : <p>{t("ai.noContext")}</p>}
    </fieldset>
    <div><button type="submit">{t("ai.prepare")}</button></div>
  </form>;
}

function PromptEditor({ draft, setDraft, close }: {
  draft: string; setDraft: (draft: string) => void; close: () => void;
}) {
  const editor = useRef<HTMLTextAreaElement>(null);
  const [copyState, setCopyState] = useState<"idle" | "pending" | "copied" | "manual">("idle");
  const pending = copyState === "pending";

  async function copy() {
    setCopyState("pending");
    const result = await copyPrompt(draft, navigator.clipboard);
    setCopyState(result);
    if (result === "manual") {
      editor.current?.focus();
      editor.current?.select();
    }
  }

  return <div className="prompt-panel">
    <p id="prompt-review">{t("ai.review")}</p>
    <label className="prompt-field">{t("ai.editor")}
      <textarea ref={editor} autoFocus rows={16} aria-describedby="prompt-review" readOnly={pending}
        value={draft} onChange={event => { setDraft(event.target.value); setCopyState("idle"); }} />
    </label>
    <div className="prompt-actions">
      <button type="button" disabled={pending || !draft.trim()} onClick={copy}>{t("ai.copy")}</button>
      <button type="button" disabled={pending} onClick={close}>{t("ai.changeContext")}</button>
    </div>
    <div role="status">{copyState === "copied" && t("ai.copied")}{copyState === "manual" && t("ai.manual")}</div>
  </div>;
}
