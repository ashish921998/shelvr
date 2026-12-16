import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { format } from "prettier";
import * as pluralCategories from "make-plural/pluralCategories";

async function writeGenerated(path, contents) {
  const formatted = await format(contents, {
    filepath: path,
    parser: "json",
    printWidth: 80,
  });
  if (process.argv.includes("--check")) {
    if (readFileSync(path, "utf8") !== formatted)
      throw new Error(`Stale generated localization: ${path}`);
  } else writeFileSync(path, formatted);
}

const backend = fileURLToPath(new URL("../apps/backend/", import.meta.url));
const catalogDir = fileURLToPath(new URL("../locales/", import.meta.url));
const readJson = (path) =>
  JSON.parse(readFileSync(resolve(catalogDir, path), "utf8"));
const config = readJson("localization.config.json");
const locales = [...new Set(Object.values(config.storeLocales))].sort();
const source = readJson("en.json");
const placeholders = (value) =>
  (value.match(/%\{[^}]+\}/g) ?? []).sort().join("|");

const notificationPlaceholders = {
  "digest.waitingCount": "%{formattedCount}",
  "digest.namedCount": "%{formattedCount}|%{title}",
  "digest.namedSingle": "%{title}",
  "digest.namedShelfCount": "%{formattedCount}|%{title}",
  "digest.namedShelfSingle": "%{title}",
  "reminder.readBody": "%{title}",
  "reminder.cookBody": "%{title}",
  "reminder.tripEveTitle": "%{city}",
  "reminder.tripEveBody": "%{formattedCount}",
  "plan.votePushTitle": "%{city}",
  "plan.wouldGo": "%{name}|%{place}",
  "plan.wouldPass": "%{name}|%{place}",
  "plan.someoneWouldGo": "%{place}",
  "plan.someoneWouldPass": "%{place}",
};

const catalogs = locales.map((locale) => {
  const messages = readJson(`${locale}.json`);
  if (
    Object.keys(messages).sort().join("\n") !==
    Object.keys(source).sort().join("\n")
  ) {
    throw new Error(`${locale}: catalog keys do not match English`);
  }
  for (const [key, value] of Object.entries(messages)) {
    if (!/^[a-z][a-zA-Z]+\.[a-z][a-zA-Z]+$/.test(key))
      throw new Error(`Invalid semantic key: ${key}`);
    const original = source[key];
    const isPlural = typeof original === "object";
    if (isPlural !== (typeof value === "object" && value !== null))
      throw new Error(`${locale}: wrong message shape for ${key}`);
    if (isPlural) {
      const required = pluralCategories[locale.split("-")[0]].cardinal;
      if (
        Object.keys(value).sort().join("|") !== [...required].sort().join("|")
      )
        throw new Error(`${locale}: incomplete plural categories for ${key}`);
    }
    const variants = isPlural ? Object.values(value) : [value];
    const reference = isPlural ? original.other : original;
    for (const variant of variants) {
      const required = notificationPlaceholders[key];
      if (
        required !== undefined &&
        (typeof variant !== "string" || placeholders(variant) !== required)
      )
        throw new Error(
          `${locale}: ${key} must contain exactly these placeholders: ${required}`,
        );
      if (
        typeof variant !== "string" ||
        !variant.trim() ||
        placeholders(variant) !== placeholders(reference)
      ) {
        throw new Error(
          `${locale}: invalid translation or placeholders for ${key}`,
        );
      }
    }
  }
  return { locale, messages };
});

console.log(
  `Validated ${locales.length} catalogs for ${Object.keys(config.storeLocales).length} App Store locales.`,
);

const notificationCopy = Object.fromEntries(
  catalogs.map(({ locale, messages }) => [
    locale,
    {
      title: messages["digest.title"],
      body: messages["digest.waitingCount"],
      named: messages["digest.namedCount"],
      namedSingle: messages["digest.namedSingle"],
      namedShelf: messages["digest.namedShelfCount"],
      namedShelfSingle: messages["digest.namedShelfSingle"],
      reminder: {
        read: {
          title: messages["reminder.readTitle"],
          body: messages["reminder.readBody"],
        },
        cook: {
          title: messages["reminder.cookTitle"],
          body: messages["reminder.cookBody"],
        },
        visit: {
          title: messages["reminder.visitTitle"],
          body: messages["reminder.visitBody"],
        },
      },
      tripEve: {
        title: messages["reminder.tripEveTitle"],
        body: messages["reminder.tripEveBody"],
      },
      planVote: {
        title: messages["plan.votePushTitle"],
        pick: {
          named: messages["plan.wouldGo"],
          someone: messages["plan.someoneWouldGo"],
        },
        pass: {
          named: messages["plan.wouldPass"],
          someone: messages["plan.someoneWouldPass"],
        },
      },
    },
  ]),
);
await writeGenerated(
  resolve(backend, "convex/model/notificationTranslations.json"),
  JSON.stringify(notificationCopy, null, 2) + "\n",
);
