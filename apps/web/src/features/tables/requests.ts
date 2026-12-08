import type { RandomTable } from "@dmsp/generators";
import { ROUTES } from "@dmsp/shared";
import { useRequest } from "../world/requests.js";

export const tablesPath = (campaignId: string | null) =>
  campaignId ? "/campaigns/" + encodeURIComponent(campaignId) + ROUTES.tables : ROUTES.tables;

export function useAvailableTables(campaignId: string) {
  const global = useRequest<RandomTable[]>(tablesPath(null), 0, true);
  const local = useRequest<RandomTable[]>(tablesPath(campaignId), 0, true);
  return {
    items: [...(local?.data ?? []), ...(global?.data ?? [])],
    error: local?.error ?? global?.error,
    loading: !local || !global,
  };
}
