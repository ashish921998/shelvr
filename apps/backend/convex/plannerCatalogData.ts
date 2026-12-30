import { v } from "convex/values";
import { internalQuery } from "./_generated/server";
import {
  catalogDateStops,
  catalogDateStopsValidator,
  dateWhenValidator,
} from "./model/dateCatalog";
import { dateKindValidator } from "./model/datePlan";
import {
  dateCatalogOpen,
  orNoCatalog,
  readCatalogCity,
  tripCatalogOpen,
} from "./model/plannerCatalog";
import { catalogTripPlaces, catalogTripValidator } from "./model/tripCatalog";
import { tripInterestValidator } from "./model/tripPlan";

const centreValidator = v.object({ lat: v.number(), lng: v.number() });

export const dateStops = internalQuery({
  args: {
    city: v.string(),
    kinds: v.array(dateKindValidator),
    when: v.optional(dateWhenValidator),
  },
  returns: v.union(
    v.null(),
    v.object({
      centre: centreValidator,
      kinds: v.array(catalogDateStopsValidator),
    }),
  ),
  handler: async (ctx, { city, kinds, when }) => {
    if (!dateCatalogOpen()) return null;
    return await orNoCatalog(async () => {
      const catalog = await readCatalogCity(ctx, city);
      if (catalog === null) return null;
      return {
        centre: { lat: catalog.city.lat, lng: catalog.city.lng },
        kinds: kinds.map((kind) => ({
          kind,
          stops: catalogDateStops(catalog, kind, when),
        })),
      };
    });
  },
});

export const tripPlaces = internalQuery({
  args: {
    city: v.string(),
    interests: v.array(tripInterestValidator),
    startDate: v.optional(v.string()),
  },
  returns: v.union(
    v.null(),
    v.object({ centre: centreValidator, places: catalogTripValidator }),
  ),
  handler: async (ctx, { city, interests, startDate }) => {
    if (!tripCatalogOpen() || interests.length === 0) return null;
    return await orNoCatalog(async () => {
      const catalog = await readCatalogCity(ctx, city);
      if (catalog === null) return null;
      return {
        centre: { lat: catalog.city.lat, lng: catalog.city.lng },
        places: catalogTripPlaces(catalog, interests, startDate),
      };
    });
  },
});
