import type { Db } from "../../apps/server/src/db/db.js";
import { worldRepository } from "../../apps/server/src/features/world/repository.js";
import type { ImportPlan } from "./plan.js";

/** Insert-only. Replaying a plan preserves any edits made after the initial import. */
export function applyImport(db: Db, plan: ImportPlan) {
  const repo = worldRepository(db);
  return db.transaction(() => {
    const campaign = repo.campaigns.get(plan.campaign.id);
    if (campaign?.deletedAt || repo.campaigns.list(["id <> ?"], [plan.campaign.id], 1).length) {
      throw new Error("The staging database belongs to another import or its campaign was deleted.");
    }
    if (!campaign) repo.campaigns.save(plan.campaign, true);

    let inserted = 0;
    for (const entity of plan.entities) {
      const current = repo.entities.get(entity.id);
      if (current) {
        if (current.deletedAt || current.campaignId !== plan.campaign.id) {
          throw new Error("An imported ID conflicts with a deleted page or another campaign.");
        }
        continue;
      }
      if (entity.parentId) {
        const parent = repo.entities.get(entity.parentId);
        if (parent?.type !== "location" || parent.deletedAt || parent.campaignId !== entity.campaignId) {
          throw new Error("A mapped parent is no longer an active location in this campaign.");
        }
      }
      const saved = repo.entities.save(entity, true);
      repo.rewriteMentions(saved);
      inserted++;
    }
    return { campaignCreated: !campaign, inserted, skipped: plan.entities.length - inserted };
  }).immediate();
}
