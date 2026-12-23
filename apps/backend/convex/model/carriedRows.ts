import { isElsewhere, LATITUDE_REACH } from "./matchDistance";
import type { OpenPlace } from "./openPlaces";
import { foldedSearchName } from "./placeName";
import type { ShadowRow } from "./shadowWrites";

const MATCHED_FIELDS = [
  "_id",
  "name",
  "searchName",
  "lat",
  "lng",
  "city",
  "cityId",
  "kind",
  "overtureId",
  "status",
];

type Point = { lat: number; lng: number };

const pointOf = ({ row }: ShadowRow) => row as unknown as Point;

const outline = ({ table, row }: ShadowRow): ShadowRow => ({
  table,
  row: {
    ...Object.fromEntries(
      MATCHED_FIELDS.flatMap((key) =>
        row[key] === undefined ? [] : [[key, row[key]]],
      ),
    ),
    _id: row._id,
  },
});

const hasOutline = ({ row }: ShadowRow) =>
  row.searchName !== undefined &&
  row.appleId === undefined &&
  row.mergedInto === undefined;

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
      const { table, row, otherNames = [] } = entry;
      this.rows.set(row._id, entry);
      for (const name of otherNames) this.link(`other ${name}`, row._id);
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
      if (table === "placeMatchReviews" && row.ref !== undefined)
        this.link(`ref ${row.ref}`, row._id);
    }
  }

  forPlaces(places: readonly OpenPlace[]): ShadowRow[] {
    const whole = new Set<string>();
    const outlined = new Set<string>();
    for (const place of places) {
      const refs = [place.ref, place.foursquareRef].filter(
        (ref) => ref !== undefined,
      );
      const name = foldedSearchName(place.name);
      for (const id of this.linked(`other ${name}`)) whole.add(id);
      for (const ref of refs) {
        for (const id of this.linked(`id ${ref}`)) whole.add(id);
        for (const id of this.linked(`ref ${ref}`)) whole.add(id);
      }
      for (const id of this.linked(`name ${name}`)) {
        const venue = this.rows.get(id);
        if (venue === undefined) continue;
        if (!hasOutline(venue) || !isElsewhere(pointOf(venue), place))
          whole.add(id);
        else if (Math.abs(pointOf(venue).lat - place.lat) <= LATITUDE_REACH)
          outlined.add(id);
      }
    }
    const sent = new Map<string, ShadowRow>();
    for (const id of whole)
      for (const key of [id, ...this.linked(`rows ${id}`)]) {
        const entry = this.rows.get(key);
        if (entry) sent.set(key, entry);
      }
    for (const id of outlined) {
      if (whole.has(id)) continue;
      const venue = this.rows.get(id);
      if (venue) sent.set(id, outline(venue));
      for (const key of this.linked(`rows ${id}`)) {
        const entry = this.rows.get(key);
        if (entry?.table === "placeProviderRefs") sent.set(key, entry);
      }
    }
    return [...sent.values()];
  }
}
