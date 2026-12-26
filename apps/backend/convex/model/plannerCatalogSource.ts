import { rankCatalogCandidates } from "./catalogRanking";
import { readEditorialCandidates } from "./editorialCandidates";
import type { PlannerCatalogSource } from "./plannerCatalog";
import { resolvePlannerCity } from "./plannerCity";

export const plannerCatalogSource: PlannerCatalogSource | null = {
  rankCatalogCandidates,
  readEditorialCandidates,
  resolvePlannerCity,
};
