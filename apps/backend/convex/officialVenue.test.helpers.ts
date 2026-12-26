import type { KnownVenue } from "./model/officialVenue";

export const SITE = "https://casa-exemplo.example/";

export const CASA = {
  name: "Casa Exemplo",
  lat: 38.7101,
  lng: -9.1402,
  city: "Lisbon",
  address: "Rua Inventada 12",
  postalCode: "1200-001",
  countryCode: "PT",
} satisfies KnownVenue;

const spec = (days: string[], opens?: string, closes?: string) => ({
  "@type": "OpeningHoursSpecification",
  dayOfWeek: days.map((day) => `https://schema.org/${day}`),
  ...(opens === undefined ? {} : { opens, closes }),
});

export const WEEK = [
  spec(["Monday"]),
  spec(["Tuesday", "Wednesday", "Thursday", "Sunday"], "12:00", "15:00"),
  spec(["Friday", "Saturday"], "19:00", "02:00"),
];

export const restaurant = (fields: Record<string, unknown> = {}) => ({
  "@context": "https://schema.org",
  "@type": "Restaurant",
  name: "Casa Exemplo",
  url: SITE,
  geo: { "@type": "GeoCoordinates", latitude: 38.7101, longitude: "-9.1402" },
  address: {
    "@type": "PostalAddress",
    streetAddress: "Rua Inventada, 12",
    postalCode: "1200-001",
    addressLocality: "Lisboa",
    addressCountry: "PT",
  },
  ...fields,
});

export const htmlOf = (...blocks: unknown[]) =>
  `<!doctype html><html><head><title>Casa</title>${blocks
    .map(
      (block) =>
        `<script type="application/ld+json">${typeof block === "string" ? block : JSON.stringify(block)}</script>`,
    )
    .join("")}</head><body>Private body text</body></html>`;
