import { useState } from "react";
import { ROUTES, type EntityOf } from "@dmsp/shared";
import { Button, useToast } from "../../core/ui/index.js";
import { getLanguage, t } from "../../core/i18n.js";
import type { SessionSummary } from "../sessions/SessionsPage.js";
import { MutationError, RequestStatus, useMutation } from "./controls.js";
import { coinUnits, priceParts } from "./entityForm.js";
import { entitiesPath, save, sortedByName, useRequest } from "./requests.js";

type Shop = EntityOf<"shop">;
type Coin = keyof typeof coinUnits;

export default function ShopSale({ shop, index, changed, cancel }: {
  shop: Shop; index?: number; changed: (shop: Shop) => void; cancel: () => void;
}) {
  const line = index === undefined ? undefined : shop.data.inventory[index];
  const listed = priceParts(line?.priceCp ?? null);
  const [quantity, setQuantity] = useState("1");
  const [price, setPrice] = useState(listed.amount?.toString() ?? "");
  const [unit, setUnit] = useState(listed.unit);
  const [buyer, setBuyer] = useState("");
  const [sessionId, setSessionId] = useState(() => localStorage.getItem("dmsp.activeSession." + shop.campaignId) ?? "");
  const sessions = useRequest<SessionSummary[]>(line ? ROUTES.sessions.replace(":campaignId", shop.campaignId) : null, 0, true);
  const open = sortedByName(sessions?.data?.filter(session => session.status !== "played") ?? []);
  const selected = open.find(session => session.id === sessionId)?.id ?? "";
  const mutation = useMutation();
  const toast = useToast();
  const entity = entitiesPath(shop.campaignId) + "/" + shop.id;
  const path = entity + "/sales";

  function undo() {
    void mutation.run(async () => {
      changed(await save<Shop>(path + "/undo", { version: shop.version }));
      toast.success(t("shop.saleUndone"));
    });
  }

  return <section className="world-panel world-stack">
    {line ? <form className="world-stack" onSubmit={event => {
      event.preventDefault();
      const rawCopper = Number(price) * coinUnits[unit];
      const unitPriceCp = Math.round(rawCopper);
      if (!price || !Number.isSafeInteger(unitPriceCp) || Math.abs(rawCopper - unitPriceCp) > 0.000001) return;
      void mutation.run(async () => {
        changed(await save<Shop>(path, { version: shop.version, index, quantity: Number(quantity),
          unitPriceCp, buyer, sessionId: selected || undefined, language: getLanguage() }));
        toast.success(t("shop.saleSaved"));
      });
    }}>
      <h3>{t("shop.sell")} · {line.name}</h3>
      <fieldset className="world-plain world-stack" disabled={mutation.busy}>
        <div className="world-fields">
          <label className="world-field">{t("shop.quantity")}
            <input type="number" min={1} max={line.quantity ?? Number.MAX_SAFE_INTEGER} required value={quantity}
              onChange={event => setQuantity(event.target.value)} />
          </label>
          <label className="world-field">{t("shop.price")}
            <input type="number" min={0} max={Number.MAX_SAFE_INTEGER / coinUnits[unit]} step={1 / coinUnits[unit]} required value={price}
              onChange={event => setPrice(event.target.value)} />
          </label>
          <label className="world-field">{t("world.priceUnit")}
            <select value={unit} onChange={event => setUnit(event.target.value as Coin)}>
              {(Object.keys(coinUnits) as Coin[]).map(coin => <option key={coin} value={coin}>{t(`world.priceUnit.${coin}`)}</option>)}
            </select>
          </label>
        </div>
        <RequestStatus result={sessions} />
        <label className="world-field">{t("sessions.pickSession")}
          <select value={selected} onChange={event => setSessionId(event.target.value)}>
            <option value="">{t("shop.noLog")}</option>
            {open.map(session => <option key={session.id} value={session.id}>{session.name}</option>)}
          </select>
        </label>
        {selected && <label className="world-field">{t("shop.buyer")}
          <input value={buyer} maxLength={120} onChange={event => setBuyer(event.target.value)} />
        </label>}
        <div className="world-row">
          <Button type="submit" variant="primary">{t("shop.sell")}</Button>
          <Button onClick={cancel}>{t("world.cancel")}</Button>
        </div>
      </fieldset>
    </form> : <Button disabled={mutation.busy} onClick={undo}>{t("shop.undoSale")}</Button>}
    <MutationError error={mutation.error} reload={() => window.location.reload()} />
  </section>;
}
