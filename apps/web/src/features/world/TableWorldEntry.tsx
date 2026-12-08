import type { Entity, EntityOf } from "@dmsp/shared";
import { Link } from "react-router-dom";
import { t } from "../../core/i18n.js";
import MarkdownPreview from "./MarkdownPreview.js";
import { RequestStatus, fieldLabel, optionLabel, typeLabel } from "./controls.js";
import { ClocksPanel } from "../world-clock/ClocksPanel.js";
import { entitiesPath, entityImageUrl, sortedByName, useRequest, worldUrl } from "./requests.js";
import "./world.css";

export function TableWorldEntry({ campaignId, entityId }: { campaignId: string; entityId: string }) {
  const path = entitiesPath(campaignId) + "/" + encodeURIComponent(entityId);
  const request = useRequest<Entity>(path);
  const entity = request?.data;
  const children = useRequest<Entity[]>(entity?.type === "location" ? path + "/children" : null);
  if (!entity) return <RequestStatus result={request} />;

  return <article className="world-feature world-panel world-stack">
    <header>
      <h2>{entity.name}</h2>
      <p className="world-muted">{typeLabel(entity.type)}</p>
    </header>
    {entity.imageAssetId && <img className="world-image" src={entityImageUrl(campaignId, entity.imageAssetId)} alt={entity.name} />}
    {entity.summary && <p>{entity.summary}</p>}
    <EntryDetails entity={entity} />
    {(entity.type === "faction" || entity.type === "threat") &&
      <ClocksPanel key={entity.id} campaignId={campaignId} entityId={entity.id} />}
    {entity.body && <MarkdownPreview campaignId={campaignId} body={entity.body} table />}
    {entity.type === "location" && <section>
      <h3>{t("world.contains")}</h3>
      <RequestStatus result={children} empty={!children?.data?.length} />
      <ul className="world-links">{sortedByName(children?.data ?? []).map(child => <li key={child.id}>
        <Link to={worldUrl(campaignId, child.id, true)}>{child.name}<small>{typeLabel(child.type)}</small></Link>
      </li>)}</ul>
    </section>}
  </article>;
}

function EntryDetails({ entity }: { entity: Entity }) {
  switch (entity.type) {
    case "shop":
      return <>
        <Facts values={{ businessType: entity.data.businessType, wealth: entity.data.wealth && optionLabel(entity.data.wealth) }} />
        <Stock title={fieldLabel("inventory")} items={entity.data.inventory} />
        {!!entity.data.menu.length && <Stock title={fieldLabel("menu")} items={entity.data.menu} />}
      </>;
    case "npc": {
      const { race, profession, motivation, quirk, voice, statsRef } = entity.data;
      return <>
        <Facts values={{ race, profession, motivation, quirk, voice }} />
        <Reference campaignId={entity.campaignId} reference={statsRef} label={fieldLabel("statsRef")} />
      </>;
    }
    case "location":
      return <Facts values={{ kind: optionLabel(entity.data.kind), status: entity.data.status }} />;
    case "faction":
      return <Facts values={{ motivation: entity.data.motivation, attitudeToParty: optionLabel(entity.data.attitudeToParty) }} />;
    case "pc": {
      const { player, race, className, level, background, goals } = entity.data;
      return <Facts values={{ player, race, className, level, background, goals }} />;
    }
    case "threat":
      return <>
        <Facts values={{ goal: entity.data.goal, ifUnchecked: entity.data.ifUnchecked }} />
        {!!entity.data.steps.length && <ol>{entity.data.steps.map(({ text, done }, index) =>
          <li key={index}>{done ? <s>{text}</s> : text}</li>)}</ol>}
      </>;
    case "item":
      return <Reference campaignId={entity.campaignId} reference={entity.data.ref} label={t("nav.reference")} />;
    case "monster":
      return <Reference campaignId={entity.campaignId} reference={entity.data.baseRef} label={t("nav.reference")} />;
    case "document":
      return null;
  }
}

function Facts({ values }: { values: Record<string, string | number | null> }) {
  const fields = Object.entries(values).filter(([, value]) => value != null && value !== "");
  if (!fields.length) return null;
  return <dl className="world-fields">{fields.map(([name, value]) => <div key={name}>
    <dt className="world-muted">{fieldLabel(name)}</dt><dd>{value}</dd>
  </div>)}</dl>;
}

function Reference({ campaignId, reference, label }: { campaignId: string; reference: string | null; label: string }) {
  if (!reference) return null;
  const href = reference.startsWith("entity:")
    ? worldUrl(campaignId, reference.slice("entity:".length), true)
    : "/table/reference?" + new URLSearchParams({ ref: reference });
  return <Link to={href}>{label}</Link>;
}

function Stock({ title, items }: { title: string; items: EntityOf<"shop">["data"]["inventory"] }) {
  return <section className="world-stock">
    <h3>{title}</h3>
    {items.length ? <table>
      <thead><tr>
        <th scope="col">{fieldLabel("name")}</th>
        <th scope="col">{t("world.stockPrice")}</th>
        <th scope="col">{t("world.stockQuantity")}</th>
      </tr></thead>
      <tbody>{items.map((item, index) => <tr key={index}>
        <td>
          {item.ref ? <Link to={"/table/reference?" + new URLSearchParams({ ref: item.ref })}>{item.name}</Link> : item.name}
          {item.notes && <div>{item.notes}</div>}
          {item.hiddenDc != null && <small>{t("world.stockHidden")} {item.hiddenDc}</small>}
        </td>
        <td>{item.priceCp == null ? "—" : `${item.priceCp} ${t("generate.world.coin")}`}</td>
        <td>{item.quantity ?? t("world.stockUnlimited")}</td>
      </tr>)}</tbody>
    </table> : <p>{t("world.stockEmpty")}</p>}
  </section>;
}
