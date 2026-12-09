import { useRef, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { DocumentData, LocationData, NpcData, ROUTES, type Campaign, type Entity } from "@dmsp/shared";
import { getLanguage, t } from "../../core/i18n.js";
import { Badge, Button, Card, Chip, EmptyState, PageHeader, useConfirm, useToast } from "../../core/ui/index.js";
import { RequestStatus, fieldLabel, typeLabel } from "../world/controls.js";
import { EntityPicker } from "../world/EntityPicker.js";
import { campaignKey, entitiesPath, errorText, save, sortedByName, useRequest, worldUrl } from "../world/requests.js";
import { answerFields, copyPrompt, parseAnswer, preparePrompt, promptTemplates, selectedContext, type Answer, type PromptTemplate } from "./prompts.js";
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

  return <section className="prompt-page">
    <PageHeader title={t("nav.ai")} />
    <p>{t("ai.intro")}</p>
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
    const next: Draft = { id: crypto.randomUUID(), template: promptTemplate, answer: parsed.answer,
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
    <nav className="prompt-actions" aria-label={t("nav.ai")}>
      {steps.map((value, index) => <Button key={value} aria-current={step === value ? "step" : undefined}
        variant={step === value ? "primary" : "secondary"} disabled={busy || (value !== "context" && !prompt)}
        onClick={() => setStep(value)}>{index + 1} {t(`ai.step.${value}`)}</Button>)}
    </nav>
    {drafts.length > 0 && <details>
      <summary>{t("ai.drafts")} ({drafts.length})</summary>
      <div className="prompt-actions">{drafts.map(row => <Button key={row.id} disabled={busy}
        onClick={() => { setDraftId(row.id); setStep("answer"); }}>{row.answer.name}</Button>)}</div>
    </details>}
    {step === "context" && <form className="prompt-panel" onSubmit={event => { event.preventDefault(); void prepare(); }}>
      <label className="prompt-field">{t("ai.template")}
        <select value={template} onChange={event => setTemplate(event.target.value as PromptTemplate)}>
          {templates.map(option => <option key={option} value={option}>{t(`ai.template.${option}`)}</option>)}
        </select>
      </label>
      <label className="prompt-field">{t("ai.brief")}
        <textarea rows={3} value={brief} onChange={event => setBrief(event.target.value)} />
      </label>
      {mentioned.length > 0 && <div>
        <p>{t("ai.mentioned")}</p>
        <div className="prompt-actions">{mentioned.map(entry =>
          <Chip key={entry.id} entity={entry.type} onClick={() => choose(entry.id, false)}>{entry.name}</Chip>)}</div>
      </div>}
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
              <input type="checkbox" checked={selection.has(entry.id)} onChange={event => choose(entry.id, event.target.checked ? false : undefined)} />
              {entry.name} ({typeLabel(entry.type)})
            </label></li>)}
          </ul> : <p>{t("ai.noResults")}</p>}
        </>}
        <h2>{t("ai.selected")}</h2>
        {context.length ? <ul className="prompt-selected">{context.map(entry => <li key={entry.id}>
          <Chip entity={entry.type} onRemove={() => choose(entry.id, undefined)}>{entry.name}</Chip>
          {entry.summary.trim() && <p>{entry.summary}</p>}
          {entry.hasNotes && <label>
            <input type="checkbox" checked={selection.get(entry.id) === true} onChange={event => choose(entry.id, event.target.checked)} />
            {t("ai.includeNotes")}
          </label>}
          {entry.notes.trim() && <p>{entry.notes}</p>}
        </li>)}</ul> : <p>{t("ai.noContext")}</p>}
      </fieldset>
      <div><Button type="submit" variant="primary">{t("ai.prepare")}</Button></div>
    </form>}
    {step === "prompt" && <PromptEditor prompt={prompt} setPrompt={setPrompt} back={() => setStep("context")} next={() => setStep("answer")} />}
    {step === "answer" && <>
      <Card title={t("ai.step.answer")} icon="ai">
        <label className="prompt-field">{t("ai.pasteAnswer")}
          <textarea rows={8} maxLength={100000} value={answerText} onChange={event => { setAnswerText(event.target.value); setParseError(undefined); }} />
        </label>
        {parseError && <p role="alert">{t(`ai.parse.${parseError}`)}</p>}
        <Button icon="forward" disabled={busy || !answerText.trim()} onClick={importAnswer}>{t("ai.import")}</Button>
      </Card>
      {draft && <Card title={draft.answer.name || t("ai.drafts")} entity={kindFor[draft.template]} icon={
        draft.template === "npc" ? "user" : draft.template === "location" ? "castle" : "scroll"}>
        <form className="prompt-panel" onSubmit={event => { event.preventDefault(); void accept(); }}>
          <fieldset className="prompt-panel" disabled={busy}>
            {answerFields[draft.template].map(field => <label className="prompt-field" key={field}>{t(`ai.answer.${field}`)}
              {field === "name" ? <input required value={draft.answer.name} onChange={event =>
                editDraft({ answer: { ...draft.answer, name: event.target.value } })} />
                : <textarea rows={field === "body" ? 5 : 2} value={draft.answer[field] ?? ""} onChange={event =>
                  editDraft({ answer: { ...draft.answer, [field]: event.target.value } })} />}
            </label>)}
            <EntityPicker campaignId={campaignId} types={["location"]} value={draft.parentId}
              label={fieldLabel("parentId")} onChange={parentId => editDraft({ parentId })} />
          </fieldset>
          {error && <p role="alert">{error}</p>}
          <div className="prompt-actions">
            <Button type="submit" variant="primary" icon="save" disabled={busy || !draft.answer.name.trim()}>{t("ai.accept")}</Button>
            <Button variant="danger" disabled={busy} onClick={() => void discard()}>{t("ai.discard")}</Button>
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

  return <div className="prompt-panel">
    <p id="prompt-review">{t("ai.review")}</p>
    <label className="prompt-field">{t("ai.editor")}
      <textarea ref={editor} rows={16} aria-describedby="prompt-review" readOnly={pending}
        value={prompt} onChange={event => { setPrompt(event.target.value); setCopyState("idle"); }} />
    </label>
    <Badge>{prompt.length} {t("ai.characters")}</Badge>
    <div className="prompt-actions">
      <Button variant="primary" icon={copyState === "copied" ? "check" : "scroll"} disabled={pending || !prompt.trim()}
        onClick={() => void copy()}>{t("ai.copy")}</Button>
      <Button icon="back" onClick={back}>{t("ai.backToContext")}</Button>
      <Button iconEnd="forward" onClick={next}>{t("ai.step.answer")}</Button>
    </div>
    {copyState === "manual" && <p role="status">{t("ai.manual")}</p>}
  </div>;
}
