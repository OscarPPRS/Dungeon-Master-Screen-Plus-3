import type { Entity } from "@dmsp/shared";
import { Link } from "react-router-dom";
import { t } from "../../core/i18n.js";
import { Button, Card, CardGrid, EmptyState, entityIcon } from "../../core/ui/index.js";
import { entitiesPath, useRequest, worldUrl } from "./requests.js";

export function RecentEntries({ campaignId, revision, onCreate, table }: { campaignId: string; revision?: number; onCreate?: () => void; table?: boolean }) {
  const overview = useRequest<{ recent: Entity[] }>(entitiesPath(campaignId) + "/overview", revision);
  return <section className="world-stack">
    <EmptyState icon="compass" title={t("world.selectEntity")}
      action={onCreate && <Button icon="plus" onClick={onCreate}>{t("world.newEntity")}</Button>} />
    {!!overview?.data?.recent.length && <>
      <h2>{t("world.recent")}</h2>
      <CardGrid as="ul" min="12rem">{overview.data.recent.map(entry => <Card as="li" key={entry.id}
        interactive entity={entry.type} icon={entityIcon(entry.type)}
        title={<Link className="ui-card-link" to={worldUrl(campaignId, entry.id, table)}>{entry.name}</Link>} />)}
      </CardGrid>
    </>}
  </section>;
}
