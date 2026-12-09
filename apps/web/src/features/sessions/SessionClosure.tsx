import { lazy, Suspense, useState } from "react";
import { Button, Chip } from "../../core/ui/index.js";
import { t } from "../../core/i18n.js";
import { BodyEditor } from "../world/BodyEditor.js";
import { MutationError, useMutation } from "../world/controls.js";
import { save } from "../world/requests.js";
import type { Outcome, Session } from "./SessionsPage.js";
import { steps, type Step } from "./steps.js";

const MarkdownPreview = lazy(() => import("../world/MarkdownPreview.js"));
const empty: Outcome = { summary: "", xp: 0, xpNote: "", treasure: "", consequences: "" };

export default function SessionClosure({ session, path, disabled, changed, reload }: {
  session: Session; path: string; disabled: boolean; changed: (session: Session) => void; reload: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [outcome, setOutcome] = useState(session.outcome ?? empty);
  const [step, setStep] = useState<Step>(steps[0]);
  const mutation = useMutation();
  const closed = session.status === "played";
  const update = (patch: Partial<Outcome>) => setOutcome(previous => ({ ...previous, ...patch }));
  const preview = (body: string) => <MarkdownPreview campaignId={session.campaignId} body={body} />;

  function submit(action: "close" | "reopen") {
    void mutation.run(async () => {
      changed(await save<Session>(path + "/" + action, {
        version: session.version, outcome, nextName: t("sessions.nextDraft"),
      }));
      setOpen(false);
    });
  }

  return <section className="world-panel world-stack">
    {closed ? <>
      <h3>{t("sessions.played")}</h3>
      <Suspense fallback={null}>
        {session.outcome && <>
          <h4>{t("sessions.outcome")}</h4>{preview(session.outcome.summary)}
          <p>{t("sessions.partyXp")} · {session.outcome.xp} {session.outcome.xpNote}</p>
          {session.outcome.treasure && <><h4>{t("sessions.treasure")}</h4>{preview(session.outcome.treasure)}</>}
          {session.outcome.consequences && <><h4>{t("sessions.consequences")}</h4>{preview(session.outcome.consequences)}</>}
        </>}
        <nav className="session-live-tabs" aria-label={t("sessions.step")}>
          {steps.map(key => <Chip key={key} selected={key === step} onClick={() => setStep(key)}>{t(`sessions.${key}`)}</Chip>)}
        </nav>
        {preview(session.prep[step])}
      </Suspense>
      <Button disabled={mutation.busy} onClick={() => submit("reopen")}>{t("sessions.reopen")}</Button>
    </> : open ? <form className="world-stack" onSubmit={event => { event.preventDefault(); submit("close"); }}>
      <fieldset className="world-plain world-stack" disabled={disabled || mutation.busy}>
        <BodyEditor label={t("sessions.outcome")} campaignId={session.campaignId} body={outcome.summary} onChange={summary => update({ summary })} />
        <label className="world-field">{t("sessions.partyXp")}
          <input type="number" min={0} required value={outcome.xp} onChange={event => update({ xp: Number(event.target.value) })} />
        </label>
        <label className="world-field">{t("sessions.xpNote")}
          <input maxLength={20000} value={outcome.xpNote} onChange={event => update({ xpNote: event.target.value })} />
        </label>
        <p>{t("sessions.treasureHint")}</p>
        <BodyEditor label={t("sessions.treasure")} campaignId={session.campaignId} body={outcome.treasure} onChange={treasure => update({ treasure })} />
        <label className="world-field">{t("sessions.consequences")}
          <textarea maxLength={20000} value={outcome.consequences} onChange={event => update({ consequences: event.target.value })} />
        </label>
        <div className="world-row">
          <Button type="submit" variant="primary" disabled={!outcome.summary.trim() || outcome.summary.length > 20000 || outcome.treasure.length > 20000}>
            {t("sessions.close")}
          </Button>
          <Button onClick={() => setOpen(false)}>{t("world.cancel")}</Button>
        </div>
      </fieldset>
    </form> : <Button disabled={disabled} onClick={() => { setOutcome(session.outcome ?? empty); setOpen(true); }}>{t("sessions.close")}</Button>}
    <MutationError error={mutation.error} reload={reload} />
  </section>;
}
