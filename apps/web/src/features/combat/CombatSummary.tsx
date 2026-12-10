import { useMemo, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { ROUTES } from "@dmsp/shared";
import { api } from "../../core/api.js";
import { getLanguage, t } from "../../core/i18n.js";
import { Button, Card, useToast } from "../../core/ui/index.js";
import { combatSummary, type Encounter } from "./model.js";
import { newSessionId } from "../../sync/index.js";
import { openLiveStore } from "../../sync/live.js";
import { useSavedCampaign } from "../../table-mode/campaign-data.js";
import type { Session } from "../sessions/SessionsPage.js";
import { useRequest } from "../world/requests.js";

export function formatLogTime(at: string) {
  return new Intl.DateTimeFormat(getLanguage(), { hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(at));
}

export function summaryText({ xp, perPc, rounds }: ReturnType<typeof combatSummary>) {
  const count = t(rounds === 1 ? "combat.summaryRound.one" : "combat.summaryRound.other").replace("{rounds}", String(rounds));
  const award = t("combat.summaryXp").replace("{xp}", String(xp));
  const split = perPc === undefined ? t("combat.summaryNoActivePcs")
    : t("combat.summaryPerPc").replace("{each}", String(perPc));
  return [count, award, split].join(" · ");
}

export function CombatSummary({ encounter, activePcCount, difficulty }: { encounter: Encounter; activePcCount: number; difficulty?: ReactNode }) {
  const summary = combatSummary(encounter, activePcCount);
  const { defeated } = summary;
  const [query] = useSearchParams();
  const path = ROUTES.sessions.replace(":campaignId", encounter.campaignId);
  const online = useRequest<Session[]>(path, 0, true);
  const cached = useSavedCampaign(encounter.campaignId);
  const [selected, setSelected] = useState(query.get("session") ?? "");
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const sessions = useMemo(() => online?.data ?? Object.values(cached?.records ?? {}).filter(item =>
    item.table === "sessions" && item.record.deletedAt === null).map(item => item.record as unknown as Session), [online, cached]);
  const sessionId = selected || sessions.find(row => row.status === "ready")?.id || sessions[0]?.id || "";
  const totals = summaryText(summary);

  async function logToSession() {
    setBusy(true);
    let store: Awaited<ReturnType<typeof openLiveStore>> | undefined;
    try {
      store = await openLiveStore(encounter.campaignId);
      const state = await store.read();
      const key = "sessions/" + sessionId;
      const session = (state.live?.[key]?.record ?? state.records[key]?.record) as Session | undefined ??
        await api<Session>(path + "/" + sessionId);
      const id = encounter.id;
      if (!session.log?.some(entry => entry.id === id)) {
        const at = new Date().toISOString();
        await store.queue("sessions", {
          ...session, updatedAt: at, log: [...(session.log ?? []), {
            id: id || newSessionId(), at, text: encounter.name + " · " + totals,
          }],
        } as Session);
      }
      try {
        await store.flush();
        toast.success(t("sessions.saved"));
      } catch {
        toast.info(t("sync.localSaved"));
      }
    } catch {
      toast.error(t("sync.localError"));
    } finally {
      store?.close();
      setBusy(false);
    }
  }

  return <Card>
    <h2>{t("combat.summary")}</h2>
    <ul>{defeated.map(row => <li key={row.id}>{row.name} · {row.xp ?? 0} {t("combat.xp")}</li>)}</ul>
    <p>{totals}</p>
    {difficulty}
    {!!sessions.length && <div className="combat-row">
      <label>{t("sessions.pickSession")}
        <select value={sessionId} onChange={event => setSelected(event.target.value)}>
          {sessions.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
        </select>
      </label>
      <Button disabled={busy || !sessionId} onClick={() => void logToSession()}>{t("combat.logToSession")}</Button>
    </div>}
  </Card>;
}
