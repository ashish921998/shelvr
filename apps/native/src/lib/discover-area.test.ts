import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { appleZoom } from "./city-pins";
import {
  type CameraView,
  sameBox,
  visibleBox,
  withReach,
  WORLD_BOX,
} from "./discover-area";
import { NEARBY_KM } from "./map-filters";
import { fitCamera } from "./trip";

const WIDTH = 400;
const HEIGHT = 860;
const view = {
  width: WIDTH,
  height: HEIGHT,
  top: 120,
  bottom: 90,
  worldWidth: 256,
  centerY: HEIGHT / 2,
};

const LISBON = { latitude: 38.72, longitude: -9.14 };

const contains = (
  box: NonNullable<ReturnType<typeof visibleBox>>,
  p: { latitude: number; longitude: number },
) =>
  p.longitude >= box.west &&
  p.longitude <= box.east &&
  p.latitude >= box.south &&
  p.latitude <= box.north;

describe("visibleBox", () => {
  it("contains the camera centre", () => {
    for (const zoom of [3, 6.4, 10, 13.7, 16]) {
      const box = visibleBox(
        { ...LISBON, zoom },
        { width: WIDTH, height: HEIGHT, apple: false },
      )!;
      expect(contains(box, LISBON)).toBe(true);
    }
  });

  it("holds every point fitCamera framed, on Android and on iOS", () => {
    const points = [
      { latitude: 38.7, longitude: -9.2 },
      { latitude: 38.76, longitude: -9.1 },
      { latitude: 38.73, longitude: -9.13 },
    ];
    const camera = fitCamera(points, view)!;
    const android = visibleBox(
      { ...camera.coordinates, zoom: camera.zoom },
      { width: WIDTH, height: HEIGHT, apple: false },
    )!;
    const ios = visibleBox(
      {
        ...camera.coordinates,
        zoom: appleZoom(
          camera.zoom,
          camera.coordinates.latitude,
          WIDTH,
          HEIGHT,
        ),
      },
      { width: WIDTH, height: HEIGHT, apple: true },
    )!;
    for (const point of points) {
      expect(contains(android, point)).toBe(true);
      expect(contains(ios, point)).toBe(true);
    }
    expect(ios).toEqual(android);
  });

  it("gives the same box for a small pan and a new one for a big pan", () => {
    const screen = { width: WIDTH, height: HEIGHT, apple: false };
    const box = visibleBox({ ...LISBON, zoom: 13 }, screen);
    const nudged = visibleBox(
      {
        latitude: LISBON.latitude + 0.0004,
        longitude: LISBON.longitude - 0.0004,
        zoom: 13.02,
      },
      screen,
    );
    expect(sameBox(nudged, box)).toBe(true);
    const far = visibleBox(
      {
        latitude: LISBON.latitude,
        longitude: LISBON.longitude + 0.3,
        zoom: 13,
      },
      screen,
    );
    expect(sameBox(far, box)).toBe(false);
  });

  it("snaps to the same grid for a box that zooms in", () => {
    const screen = { width: WIDTH, height: HEIGHT, apple: false };
    const wide = visibleBox({ ...LISBON, zoom: 9 }, screen)!;
    const tight = visibleBox({ ...LISBON, zoom: 14 }, screen)!;
    expect(tight.east - tight.west).toBeLessThan(wide.east - wide.west);
    expect(tight.west).toBeGreaterThanOrEqual(wide.west);
    expect(tight.east).toBeLessThanOrEqual(wide.east);
  });

  it("sends the world box for a view half the world wide", () => {
    const screen = { width: WIDTH, height: HEIGHT, apple: false };
    expect(visibleBox({ latitude: 0, longitude: 0, zoom: 0 }, screen)).toEqual(
      WORLD_BOX,
    );
    expect(
      visibleBox({ latitude: 20, longitude: 100, zoom: 2 }, screen),
    ).toEqual(WORLD_BOX);
    const poles = visibleBox({ latitude: 89, longitude: 10, zoom: 4 }, screen)!;
    expect(poles.north).toBe(85);
  });

  it("keeps both sides of the antimeridian", () => {
    const box = visibleBox(
      { latitude: -16.8, longitude: 179.95, zoom: 11 },
      { width: WIDTH, height: HEIGHT, apple: false },
    )!;
    expect(box.east).toBeGreaterThan(180);
    expect(contains(box, { latitude: -16.8, longitude: -179.98 + 360 })).toBe(
      true,
    );
  });

  it("covers the span a rotated or tilted map reports", () => {
    const screen = { width: WIDTH, height: HEIGHT, apple: false };
    const centre = { latitude: 38.72, longitude: -9.125, zoom: 13 };
    const edge = { latitude: 38.72, longitude: -9.195 };
    expect(contains(visibleBox(centre, screen)!, edge)).toBe(false);
    const rotated = visibleBox(
      { ...centre, latitudeDelta: 0.07, longitudeDelta: 0.1476 },
      screen,
    )!;
    expect(contains(rotated, edge)).toBe(true);
    const horizon = { latitude: 38.72 + 0.2, longitude: -9.125 };
    const flat = { ...centre, latitudeDelta: 0.25, longitudeDelta: 0.07 };
    expect(contains(visibleBox(flat, screen)!, horizon)).toBe(false);
    expect(contains(visibleBox({ ...flat, tilt: 45 }, screen)!, horizon)).toBe(
      true,
    );
  });

  it("never narrows to less than about a kilometre around the person, however far it zooms in", () => {
    for (const apple of [true, false]) {
      const near = visibleBox(
        { ...LISBON, zoom: 20 },
        { width: WIDTH, height: HEIGHT, apple },
      )!;
      const moved = visibleBox(
        {
          latitude: LISBON.latitude + 0.004,
          longitude: LISBON.longitude + 0.004,
          zoom: 20,
        },
        { width: WIDTH, height: HEIGHT, apple },
      )!;
      expect((near.north - near.south) * 111).toBeGreaterThan(1);
      expect(sameBox(near, moved)).toBe(true);
    }
  });

  it("gives no box for a camera it cannot read", () => {
    const screen = { width: WIDTH, height: HEIGHT, apple: true };
    expect(
      visibleBox({ latitude: Number.NaN, longitude: 0, zoom: 5 }, screen),
    ).toBeUndefined();
    expect(
      visibleBox({ ...LISBON, zoom: 5 }, { ...screen, width: 0 }),
    ).toBeUndefined();
  });
});

describe("withReach", () => {
  const screen = { width: 393, height: 852, apple: true };
  const near = (latitude: number, longitude: number) =>
    withReach(
      visibleBox({ latitude, longitude, zoom: 13 }, screen)!,
      { latitude, longitude },
      50,
    );

  it("covers 50 km around the person", () => {
    const box = near(38.6979, -9.4215);
    expect(box.south).toBeLessThanOrEqual(38.6979 - 50 / 111);
    expect(box.north).toBeGreaterThanOrEqual(38.6979 + 50 / 111);
    expect(box.west).toBeLessThanOrEqual(-9.4215 - 0.57);
    expect(box.east).toBeGreaterThanOrEqual(-9.4215 + 0.57);
  });

  it("does not reveal where the person is within its grid cell", () => {
    expect(near(38.6979, -9.4215)).toEqual(near(38.71, -9.43));
  });
});

describe("sameBox", () => {
  it("compares every edge and tolerates a missing box", () => {
    expect(sameBox(WORLD_BOX, { ...WORLD_BOX })).toBe(true);
    expect(sameBox(WORLD_BOX, { ...WORLD_BOX, north: 80 })).toBe(false);
    expect(sameBox(undefined, undefined)).toBe(true);
    expect(sameBox(WORLD_BOX, undefined)).toBe(false);
  });
});

it("keeps the Swift MapKit area vectors current", async () => {
  const { default: vectors } =
    await import("../../../ios/ShelvrKit/Tests/ShelvrKitTests/Fixtures/discover-boxes.json");
  for (const { box, width, height, ...camera } of vectors) {
    const zoom = Math.log2(360 / camera.longitudeDelta);
    expect(
      visibleBox({ ...camera, zoom }, { width, height, apple: true }),
    ).toEqual(box);
  }
});

const PHONE = { width: 412, height: 915 };

const GOOGLE_CAMERAS: (CameraView & { width: number; height: number })[] = [
  ...[0, 2, 3, 6.4, 9, 10, 12.5, 13, 13.7, 14, 16, 18, 20, 21].map((zoom) => ({
    ...LISBON,
    zoom,
    ...PHONE,
  })),
  { latitude: 38.7204, longitude: -9.1404, zoom: 13.02, ...PHONE },
  { latitude: 38.72, longitude: -8.84, zoom: 13, ...PHONE },
  { ...LISBON, zoom: 13, width: WIDTH, height: HEIGHT },
  {
    latitude: 38.72,
    longitude: -9.125,
    zoom: 13,
    latitudeDelta: 0.07,
    longitudeDelta: 0.1476,
    ...PHONE,
  },
  {
    latitude: 38.72,
    longitude: -9.125,
    zoom: 13,
    tilt: 45,
    latitudeDelta: 0.25,
    longitudeDelta: 0.07,
    ...PHONE,
  },
  {
    latitude: 38.72,
    longitude: -9.125,
    zoom: 13,
    tilt: 0,
    latitudeDelta: 0.25,
    longitudeDelta: 0.07,
    ...PHONE,
  },
  { latitude: -16.8, longitude: 179.95, zoom: 11, ...PHONE },
  { latitude: -16.8, longitude: -179.95, zoom: 11, ...PHONE },
  { latitude: 20, longitude: 100, zoom: 2, ...PHONE },
  { latitude: 89, longitude: 10, zoom: 4, ...PHONE },
  { latitude: -89, longitude: -10, zoom: 6, ...PHONE },
  { latitude: -34.6037, longitude: -58.3816, zoom: 12, ...PHONE },
  { latitude: 35.6812, longitude: 139.7671, zoom: 14.5, ...PHONE },
  { latitude: 64.1466, longitude: -21.9426, zoom: 11.3, ...PHONE },
  { latitude: 0, longitude: 0, zoom: 15, width: 915, height: 412 },
  {
    latitude: 51.5072,
    longitude: -0.1276,
    zoom: 7.75,
    width: 600,
    height: 960,
  },
  { ...LISBON, zoom: 13, width: 0, height: 915 },
];

const NEARBY_CAMERAS = [
  { latitude: 38.6979, longitude: -9.4215, zoom: 13 },
  { latitude: 38.71, longitude: -9.43, zoom: 13 },
  { latitude: -16.8, longitude: 179.95, zoom: 12 },
  { latitude: 64.1466, longitude: -21.9426, zoom: 10 },
  { latitude: 40.7128, longitude: -74.006, zoom: 4 },
  { latitude: 84.9, longitude: 30, zoom: 12 },
];

it("writes the Google camera area vectors the Kotlin map reads", () => {
  const vectors = {
    nearbyKm: NEARBY_KM,
    cameras: GOOGLE_CAMERAS.map(({ width, height, ...camera }) => ({
      ...camera,
      width,
      height,
      box: visibleBox(camera, { width, height, apple: false }) ?? null,
    })),
    nearby: NEARBY_CAMERAS.map((camera) => ({
      ...camera,
      ...PHONE,
      box: withReach(
        visibleBox(camera, { ...PHONE, apple: false })!,
        camera,
        NEARBY_KM,
      ),
    })),
  };
  const file = fileURLToPath(
    new URL("../../../ios/TestData/zoom-boxes.json", import.meta.url),
  );
  if (process.env.SHELVR_RECORD_ZOOM_BOXES === "1") {
    writeFileSync(file, JSON.stringify(vectors, null, 2) + "\n");
  } else {
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(vectors);
  }
});
