import { t } from "../../core/i18n.js";

const difficulties = [["veryEasy", 5], ["easy", 10], ["medium", 15], ["hard", 20], ["veryHard", 25], ["impossible", 30]] as const;
const covers = ["half", "threeQuarters", "total"] as const;
const paces = [["fast", 30, 4], ["normal", 24, 3], ["slow", 18, 2]] as const;

/** The numbers looked up most at the table (5e 2014). */
export function CheatSheet() {
  return <div className="reference-cheats">
    <table>
      <caption>{t("cheat.dc")}</caption>
      <tbody>{difficulties.map(([key, dc]) => <tr key={key}><th scope="row">{t(`cheat.dc.${key}`)}</th><td>{dc}</td></tr>)}</tbody>
    </table>
    <table>
      <caption>{t("cheat.cover")}</caption>
      <tbody>{covers.map(key => <tr key={key}><th scope="row">{t(`cheat.cover.${key}`)}</th>
        <td>{t(`cheat.cover.${key}.effect`)}</td></tr>)}</tbody>
    </table>
    <table>
      <caption>{t("cheat.travel")}</caption>
      <tbody>{paces.map(([key, day, hour]) => <tr key={key}><th scope="row">{t(`cheat.travel.${key}`)}</th>
        <td>{t("cheat.travel.speed").replace("{day}", String(day)).replace("{hour}", String(hour))}
          {key !== "normal" && <>. {t(`cheat.travel.${key}.effect`)}</>}</td></tr>)}</tbody>
    </table>
  </div>;
}
