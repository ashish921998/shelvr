import { CITY_CONFIRM_KM } from "./cityResolution";
import { distanceKm, SAME_PLACE_KM } from "./trip";

type Point = { lat: number; lng: number };

export const MATCH_KM = 0.05;
export const LATITUDE_REACH = CITY_CONFIRM_KM / 110;

export const isNear = (a: Point, b: Point) => distanceKm(a, b) <= MATCH_KM;

export const isElsewhere = (a: Point, b: Point) =>
  distanceKm(a, b) > SAME_PLACE_KM;
