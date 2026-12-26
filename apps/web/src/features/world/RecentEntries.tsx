import type { EntityIndexEntry } from "@dmsp/shared";
import { Link } from "react-router-dom";
import { t } from "../../core/i18n.js";
import { Card, CardGrid } from "../../core/ui/index.js";
import { entityMark, entityMeta } from "./EntityRow.js";
import { entitiesPath, useRequest, worldUrl } from "./requests.js";

export function RecentEntries({ campaignId, revision, table }: { campaignId: string; revision?: number; table?: boolean }) {
  const recent = useRequest<{ recent: EntityIndexEntry[] }>(entitiesPath(campaignId) + "/overview", revision)?.data?.recent;
  if (!recent?.length) return null;
  return <section className="world-stack">
    <h2>{t("world.recent")}</h2>
    <CardGrid as="ul" min="16rem">{recent.map(entry => <Card as="li" key={entry.id}
      interactive {...entityMark(entry)} meta={entityMeta(entry.type)}
      title={<Link className="ui-card-link" to={worldUrl(campaignId, entry.id, table)}>{entry.name}</Link>} />)}
    </CardGrid>
  </section>;
}
