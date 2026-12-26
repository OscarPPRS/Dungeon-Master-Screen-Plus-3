import { useRef, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { DocumentData, LocationData, NpcData, ROUTES, newUuid, type Campaign, type Entity } from "@dmsp/shared";
import { getLanguage, t } from "../../core/i18n.js";
import { Button, Card, Chip, EmptyState, PageHeader, entityIcon, useConfirm, useToast } from "../../core/ui/index.js";
import { RequestStatus, fieldLabel, typeLabel } from "../world/controls.js";
import { EntityPicker } from "../world/EntityPicker.js";
import { campaignKey, entitiesPath, errorText, save, sortedByName, useRequest, worldUrl } from "../world/requests.js";
import { answerFields, copyPrompt, parseAnswer, preparePrompt, promptTemplates, selectedContext, type Answer, type PromptTemplate } from "./prompts.js";
import "../world/world.css";
import "../generate/world-generator.css";
import "./prompts.css";

const templates = Object.keys(promptTemplates) as PromptTemplate[];
const steps = ["context", "prompt", "answer"] as const;
type Step = typeof steps[number];
type Draft = { id: string; template: PromptTemplate; answer: Answer; parentId: string | null; edited: boolean };
const kindFor = { npc: "npc", location: "location", scene: "document" } as const;

function readDrafts(key: string): Draft[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    if (!Array.isArray(stored)) return [];
    return stored.filter(row => row && templates.includes(row.template) && typeof row.id === "string"
      && typeof row.answer?.name === "string" && (row.parentId === null || typeof row.parentId === "string"));
  } catch {
    return [];
  }
}

export default function PromptsPage() {
  const [query] = useSearchParams();
  const table = useLocation().pathname.startsWith("/table/");
  const campaignId = query.get("campaign")?.trim() || localStorage.getItem(campaignKey);
  const campaign = useRequest<Campaign>(campaignId ? ROUTES.campaigns + "/" + encodeURIComponent(campaignId) : null);

  return <section className="world-stack">
    {!campaign?.data && <PageHeader title={t("nav.ai")} />}
    {campaignId ? <RequestStatus result={campaign} /> : <EmptyState icon="ai" title={t("ai.noCampaign")} />}
    {campaign?.data && <PromptComposer key={campaign.data.id + (query.get("entity") ?? "")}
      campaignId={campaign.data.id} initialEntity={query.get("entity")} table={table} />}
  </section>;
}

function PromptComposer({ campaignId, initialEntity, table }: { campaignId: string; initialEntity: string | null; table: boolean }) {
  const request = useRequest<Entity[]>(entitiesPath(campaignId), 0, true);
  const [template, setTemplate] = useState<PromptTemplate>("npc");
  const [brief, setBrief] = useState("");
  const [search, setSearch] = useState("");
  const [selection, setSelection] = useState(new Map<string, boolean>(initialEntity ? [[initialEntity, false]] : []));
  const [step, setStep] = useState<Step>("context");
  const [prompt, setPrompt] = useState("");
  const [promptTemplate, setPromptTemplate] = useState<PromptTemplate>("npc");
  const [generated, setGenerated] = useState("");
  const [answerText, setAnswerText] = useState("");
  const [parseError, setParseError] = useState<"invalid" | "name">();
  const storageKey = "dmsp.ai.drafts." + campaignId;
  const [drafts, setDrafts] = useState(() => readDrafts(storageKey));
  const [draftId, setDraftId] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [dialog, confirm] = useConfirm();
  const toast = useToast();
  const navigate = useNavigate();

  const entries = sortedByName(request?.data ?? []).filter(entry => entry.campaignId === campaignId && !entry.deletedAt);
  const context = selectedContext(entries, selection, campaignId);
  const matching = entries.filter(entry => entry.name.toLowerCase().includes(search.trim().toLowerCase()));
  const mentioned = entries.filter(entry => !selection.has(entry.id) && brief.toLowerCase().includes(entry.name.toLowerCase()));
  const draft = drafts.find(row => row.id === draftId);

  function choose(id: string, includeNotes: boolean | undefined) {
    setSelection(previous => {
      const next = new Map(previous);
      if (includeNotes === undefined) next.delete(id);
      else next.set(id, includeNotes);
      return next;
    });
  }

  function store(next: Draft[]) {
    setDrafts(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      toast.error(t("ai.storageFailed"));
    }
  }

  async function prepare() {
    const next = preparePrompt(template, brief, context, getLanguage());
    if (next !== generated) {
      if (prompt && prompt !== generated && !await confirm({ title: t("ai.replacePrompt"), message: t("ai.replacePromptHint") })) return;
      setGenerated(next);
      setPromptTemplate(template);
      setPrompt(next);
    }
    setStep("prompt");
  }

  function importAnswer() {
    const parsed = parseAnswer(answerText, promptTemplate);
    if ("error" in parsed) {
      setParseError(parsed.error);
      return;
    }
    const selected = entries.find(entry => entry.id === initialEntity);
    const next: Draft = { id: newUuid(), template: promptTemplate, answer: parsed.answer,
      parentId: selected?.type === "location" ? selected.id : selected?.parentId ?? null, edited: false };
    store([next, ...drafts]);
    setDraftId(next.id);
    setAnswerText("");
  }

  function editDraft(patch: Partial<Draft>) {
    store(drafts.map(row => row.id === draftId ? { ...row, ...patch, edited: true } : row));
  }

  async function discard() {
    if (!draft || (draft.edited && !await confirm({ title: t("ai.discard"), message: t("ai.discardHint"), tone: "danger" }))) return;
    store(drafts.filter(row => row.id !== draft.id));
    setDraftId(undefined);
  }

  async function accept() {
    if (!draft || busy) return;
    setBusy(true);
    setError("");
    try {
      const { name, summary = "", body = "", profession, motivation, quirk, voice } = draft.answer;
      const supplemental = answerFields[draft.template].filter(field =>
        field !== "name" && field !== "summary" && field !== "body" && draft.template !== "npc")
        .map(field => draft.answer[field]?.trim() ? "## " + t(`ai.answer.${field}`) + "\n\n" + draft.answer[field] : "");
      const common = { name: name.trim(), summary, body: [body, ...supplemental].filter(Boolean).join("\n\n"), parentId: draft.parentId };
      const content = draft.template === "npc"
        ? { ...common, type: "npc", data: NpcData.parse({ profession, motivation, quirk, voice, homeLocationId: draft.parentId }) }
        : draft.template === "location" ? { ...common, type: "location", data: LocationData.parse({ kind: "other" }) }
        : { ...common, type: "document", data: DocumentData.parse({}) };
      const path = ROUTES.generate.replace(":campaignId", campaignId) + "/world/save";
      const entity = await save<Entity>(path, { id: draft.id, cultureName: null, draft: content });
      store(drafts.filter(row => row.id !== draft.id));
      setDraftId(undefined);
      toast.success(t("ai.saved"), { action: { label: t("ai.open"), onClick: () => navigate(worldUrl(campaignId, entity.id, table)) } });
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  }

  return <>
    {dialog}
    <PageHeader title={t("nav.ai")} tabs={<nav className="ui-segmented" aria-label={t("nav.ai")}>
      {steps.map((value, index) => <Button key={value} variant="ghost" aria-current={step === value ? "step" : undefined}
        disabled={busy || (value !== "context" && !prompt)} onClick={() => setStep(value)}>{index + 1} {t(`ai.step.${value}`)}</Button>)}
    </nav>} />
    {drafts.length > 0 && <details>
      <summary>{t("ai.drafts")} ({drafts.length})</summary>
      <div className="world-row">{drafts.map(row => <Button key={row.id} disabled={busy}
        onClick={() => { setDraftId(row.id); setStep("answer"); }}>{row.answer.name}</Button>)}</div>
    </details>}
    {step === "context" && <form className="prompt-context" onSubmit={event => { event.preventDefault(); void prepare(); }}>
      <div className="world-stack">
        <label className="ui-field"><span>{t("ai.template")}</span>
          <select value={template} onChange={event => setTemplate(event.target.value as PromptTemplate)}>
            {templates.map(option => <option key={option} value={option}>{t(`ai.template.${option}`)}</option>)}
          </select>
        </label>
        <label className="ui-field"><span>{t("ai.brief")}</span>
          <textarea rows={5} value={brief} onChange={event => setBrief(event.target.value)} />
        </label>
        {mentioned.length > 0 && <div className="ui-field">
          <span>{t("ai.mentioned")}</span>
          <div className="world-row">{mentioned.map(entry =>
            <Chip key={entry.id} entity={entry.type} onClick={() => choose(entry.id, false)}>{entry.name}</Chip>)}</div>
        </div>}
        {context.length > 0 && <section>
          <h2>{t("ai.selected")}</h2>
          <ul className="prompt-selected">{context.map(entry => <li key={entry.id}>
            <Chip entity={entry.type} onRemove={() => choose(entry.id, undefined)}>{entry.name}</Chip>
            {entry.summary.trim() && <p>{entry.summary}</p>}
            {entry.hasNotes && <label className="world-check">
              <input type="checkbox" checked={selection.get(entry.id) === true} onChange={event => choose(entry.id, event.target.checked)} />
              {t("ai.includeNotes")}
            </label>}
            {entry.notes.trim() && <p>{entry.notes}</p>}
          </li>)}</ul>
        </section>}
        <div><Button type="submit" variant="primary">{t("ai.prepare")}</Button></div>
      </div>
      <fieldset className="world-panel world-stack">
        <h2>{t("ai.context")}</h2>
        <RequestStatus result={request} />
        {request?.data && <>
          <input type="search" aria-label={t("ai.search")} placeholder={t("ai.search")} value={search} onChange={event => setSearch(event.target.value)} />
          {matching.length ? <ul className="prompt-entries">
            {matching.map(entry => <li key={entry.id}><label>
              <input type="checkbox" checked={selection.has(entry.id)} onChange={event => choose(entry.id, event.target.checked ? false : undefined)} />
              <span>{entry.name}</span><small>{typeLabel(entry.type)}</small>
            </label></li>)}
          </ul> : <p>{t("ai.noResults")}</p>}
        </>}
      </fieldset>
    </form>}
    {step === "prompt" && <PromptEditor prompt={prompt} setPrompt={setPrompt} back={() => setStep("context")} next={() => setStep("answer")} />}
    {step === "answer" && <>
      <div className="world-panel world-stack">
        <label className="ui-field"><span>{t("ai.pasteAnswer")}</span>
          <textarea rows={8} maxLength={100000} value={answerText} onChange={event => { setAnswerText(event.target.value); setParseError(undefined); }} />
        </label>
        {parseError && <p role="alert">{t(`ai.parse.${parseError}`)}</p>}
        <div><Button variant={draft ? "secondary" : "primary"} disabled={busy || !answerText.trim()} onClick={importAnswer}>{t("ai.import")}</Button></div>
      </div>
      {draft && <Card className="generator-result" title={draft.answer.name || t("ai.drafts")} entity={kindFor[draft.template]} icon={entityIcon(kindFor[draft.template])}>
        <form className="world-stack" onSubmit={event => { event.preventDefault(); void accept(); }}>
          <fieldset className="world-stack" disabled={busy}>
            {answerFields[draft.template].map(field => <label className="ui-field" key={field}><span>{t(`ai.answer.${field}`)}</span>
              {field === "name" ? <input required value={draft.answer.name} onChange={event =>
                editDraft({ answer: { ...draft.answer, name: event.target.value } })} />
                : <textarea rows={field === "body" ? 5 : 2} value={draft.answer[field] ?? ""} onChange={event =>
                  editDraft({ answer: { ...draft.answer, [field]: event.target.value } })} />}
            </label>)}
            <div className="ui-field">
              <span aria-hidden="true">{fieldLabel("parentId")}</span>
              <EntityPicker campaignId={campaignId} types={["location"]} value={draft.parentId}
                label={fieldLabel("parentId")} onChange={parentId => editDraft({ parentId })} />
            </div>
          </fieldset>
          {error && <p role="alert">{error}</p>}
          <div className="world-row">
            <Button type="submit" variant="primary" icon="save" disabled={busy || !draft.answer.name.trim()}>{t("ai.accept")}</Button>
            <Button disabled={busy} onClick={() => void discard()}>{t("ai.discard")}</Button>
          </div>
        </form>
      </Card>}
    </>}
  </>;
}

function PromptEditor({ prompt, setPrompt, back, next }: {
  prompt: string; setPrompt: (value: string) => void; back: () => void; next: () => void;
}) {
  const editor = useRef<HTMLTextAreaElement>(null);
  const [copyState, setCopyState] = useState<"idle" | "pending" | "copied" | "manual">("idle");
  const toast = useToast();
  const pending = copyState === "pending";

  async function copy() {
    setCopyState("pending");
    const result = await copyPrompt(prompt, navigator.clipboard);
    setCopyState(result);
    if (result === "copied") toast.success(t("ai.copied"));
    else {
      editor.current?.focus();
      editor.current?.select();
    }
  }

  return <div className="world-stack">
    <textarea ref={editor} rows={18} aria-label={t("ai.editor")} readOnly={pending}
      value={prompt} onChange={event => { setPrompt(event.target.value); setCopyState("idle"); }} />
    <div className="world-row">
      <Button variant="primary" icon={copyState === "copied" ? "check" : "copy"} disabled={pending || !prompt.trim()}
        onClick={() => void copy()}>{t("ai.copy")}</Button>
      <Button icon="back" onClick={back}>{t("ai.backToContext")}</Button>
      <Button iconEnd="forward" onClick={next}>{t("ai.step.answer")}</Button>
    </div>
    {copyState === "manual" && <p role="status">{t("ai.manual")}</p>}
  </div>;
}
