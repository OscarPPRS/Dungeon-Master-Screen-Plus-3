import { useState } from "react";
import type { CampaignMap, MapVersion } from "@dmsp/shared";
import { Button } from "../../core/ui/index.js";
import { getLanguage, t } from "../../core/i18n.js";
import { paces, routeLength, travelTime, type Point } from "./measure.js";

/** Distance and marching time of the route drawn on the map. Without a scale, the same line sets it. */
export function RulerPanel({ map, version, route, busy, undo, clear, setScale }: {
  map: CampaignMap; version: MapVersion; route: Point[]; busy: boolean;
  undo: () => void; clear: () => void; setScale: (width: number, unit: CampaignMap["scaleUnit"]) => void;
}) {
  const [scaling, setScaling] = useState(false);
  const [distance, setDistance] = useState("");
  const [unit, setUnit] = useState(map.scaleUnit);
  const length = routeLength(route, version.width, version.height);
  const known = Number(distance.replace(",", "."));
  const number = (value: number, style?: Intl.NumberFormatOptions) =>
    new Intl.NumberFormat(getLanguage(), { maximumFractionDigits: 1, ...style }).format(value);
  if (!length) return <p role="status">{t(map.scaleWidth ? "map.ruler.start" : "map.ruler.startScale")}</p>;
  const controls = <>
    <Button icon="undo" onClick={undo}>{t("map.ruler.undo")}</Button>
    <Button onClick={clear}>{t("map.ruler.clear")}</Button>
  </>;
  if (!map.scaleWidth || scaling) return <form className="atlas-ruler" onSubmit={event => {
    event.preventDefault();
    if (!(known > 0)) return;
    setScale(known / length, unit);
    setScaling(false);
  }}>
    <label>{t("map.ruler.known")}
      <input inputMode="decimal" autoFocus required value={distance} onChange={event => setDistance(event.target.value)} />
    </label>
    <label>{t("map.ruler.unit")}
      <select value={unit} onChange={event => setUnit(event.target.value as CampaignMap["scaleUnit"])}>
        <option value="mi">{t("map.ruler.mi")}</option>
        <option value="km">{t("map.ruler.km")}</option>
      </select>
    </label>
    <Button type="submit" variant="primary" disabled={busy || !(known > 0)}>{t("map.ruler.save")}</Button>
    {controls}
  </form>;
  const total = length * map.scaleWidth;
  return <div className="atlas-ruler">
    <strong role="status">{number(total)} {map.scaleUnit}</strong>
    <dl title={t("map.ruler.paceHint")}>{paces.map(pace => {
      const time = travelTime(total, map.scaleUnit, pace);
      return <div key={pace}><dt>{t(`map.ruler.${pace}`)}</dt>
        <dd>{number(time.amount, { style: "unit", unit: time.unit, unitDisplay: "long" })}</dd></div>;
    })}</dl>
    {controls}
    <Button variant="ghost" onClick={() => { setDistance(""); setScaling(true); }}>{t("map.ruler.change")}</Button>
  </div>;
}
