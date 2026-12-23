import type { OpenPlace } from "./openPlaces";
import { foldedSearchName } from "./placeName";
import type { ShadowRow } from "./shadowWrites";

export class CarriedRows {
  private readonly rows = new Map<string, ShadowRow>();
  private readonly byKey = new Map<string, Set<string>>();

  private link(key: string, id: string) {
    const ids = this.byKey.get(key) ?? new Set();
    this.byKey.set(key, ids.add(id));
  }

  private linked(key: string) {
    return this.byKey.get(key) ?? [];
  }

  add(changed: readonly ShadowRow[]): void {
    for (const entry of changed) {
      const { table, row, storedName } = entry;
      if (table === "places" && storedName !== undefined)
        this.link(`name ${storedName}`, row._id);
      this.rows.set(row._id, entry);
      if (table === "places")
        this.link(
          `name ${row.searchName ?? foldedSearchName(String(row.name))}`,
          row._id,
        );
      else if (typeof row.placeId === "string") {
        this.link(`rows ${row.placeId}`, row._id);
        if (table === "placeProviderRefs")
          this.link(`id ${row.ref}`, row.placeId);
      }
      if (table === "placeMatchReviews") this.link(`ref ${row.ref}`, row._id);
    }
  }

  forPlaces(places: readonly OpenPlace[]): ShadowRow[] {
    const ids = new Set<string>();
    for (const { name, ref, foursquareRef } of places) {
      const venues = [
        ...this.linked(`name ${foldedSearchName(name)}`),
        ...this.linked(`id ${ref}`),
        ...this.linked(`id ${foursquareRef}`),
      ];
      for (const venue of venues) {
        ids.add(venue);
        for (const id of this.linked(`rows ${venue}`)) ids.add(id);
      }
      for (const key of [ref, foursquareRef])
        for (const id of this.linked(`ref ${key}`)) ids.add(id);
    }
    return [...ids].flatMap((id) => this.rows.get(id) ?? []);
  }
}
