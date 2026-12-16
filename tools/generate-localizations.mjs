import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { format } from "prettier";
import * as pluralCategories from "make-plural/pluralCategories";

async function writeGenerated(path, contents) {
  const formatted = path.endsWith(".xml")
    ? contents
    : await format(contents, {
        filepath: path,
        parser: path.endsWith(".ts") ? "typescript" : "json",
        printWidth: 80,
      });
  if (process.argv.includes("--check")) {
    if (readFileSync(path, "utf8") !== formatted)
      throw new Error(`Stale generated localization: ${path}`);
  } else {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, formatted);
  }
}

const native = fileURLToPath(new URL("../apps/native/", import.meta.url));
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
      if (/[﻿\x1C-\x1F]/.test(variant))
        throw new Error(
          `${locale}: ${key} contains a byte order mark or control character`,
        );
    }
  }
  return { locale, messages };
});

const photos = "permissions.photosUsage";
const photosAdd = "permissions.photosAddUsage";
const calendar = "permissions.calendarUsage";
const location = "permissions.locationUsage";
for (const { locale, messages } of catalogs) {
  const nativeStrings = {
    ios: {
      NSPhotoLibraryUsageDescription: messages[photos],
      NSPhotoLibraryAddUsageDescription: messages[photosAdd],
      NSCalendarsUsageDescription: messages[calendar],
      NSCalendarsFullAccessUsageDescription: messages[calendar],
      NSLocationWhenInUseUsageDescription: messages[location],
    },
  };
  await writeGenerated(
    resolve(native, `locales/${locale}.json`),
    JSON.stringify(nativeStrings, null, 2) + "\n",
  );
}
const variableName = (locale) =>
  locale.replace(
    /-([A-Za-z]+)/g,
    (_, part) => part[0].toUpperCase() + part.slice(1),
  );
const imports = locales
  .map(
    (locale) =>
      `import ${variableName(locale)} from "../../../../locales/${locale}.json";`,
  )
  .join("\n");
const entries = locales
  .map((locale) => `  ${JSON.stringify(locale)}: ${variableName(locale)},`)
  .join("\n");
await writeGenerated(
  resolve(native, "src/locales/catalogs.ts"),
  `// Generated by pnpm localization:generate from locales/localization.config.json.\n${imports}\n\nexport type SupportedLocale = ${locales.map((locale) => JSON.stringify(locale)).join(" | ")};\n\nexport const catalogs: Record<SupportedLocale, Record<string, string | Record<string, string>>> = {\n${entries}\n};\n\nexport function isSupportedLocale(locale: string): locale is SupportedLocale {\n  return Object.hasOwn(catalogs, locale);\n}\n`,
);
console.log(
  `Validated and generated ${locales.length} catalogs for ${Object.keys(config.storeLocales).length} App Store locales.`,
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

const parameters = Object.entries(source).map(([key, value]) => {
  const plural = typeof value === "object";
  const text = plural ? value.other : value;
  const names = [
    ...new Set([...text.matchAll(/%\{([^}]+)\}/g)].map((match) => match[1])),
  ];
  const fields = names.map((name) => {
    const param = name === "formattedCount" ? "count" : name;
    return `${param}: ${["count", "saved", "total", "limit", "visited"].includes(param) ? "number" : "string"}`;
  });
  return `  ${JSON.stringify(key)}: ${fields.length ? `{ ${fields.join("; ")} }` : "undefined"};`;
});
await writeGenerated(
  resolve(native, "src/locales/message-types.ts"),
  `// Generated by pnpm localization:generate. Do not edit.
type MessageParams = {
${parameters.join("\n")}
};
export type MessageKey = keyof MessageParams;
export type TextMessageKey = { [K in MessageKey]: MessageParams[K] extends undefined ? K : never }[MessageKey];
export type MessageArgs<K extends MessageKey> = MessageParams[K] extends undefined ? [] : [values: MessageParams[K]];
`,
);

const androidRes = fileURLToPath(
  new URL("../apps/android/app/src/main/res/", import.meta.url),
);
const quantities = ["zero", "one", "two", "few", "many", "other"];
const androidEscapes = {
  "\\": "\\\\",
  "'": "\\'",
  '"': '\\"',
  "\n": "\\n",
  "\t": "\\t",
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
};
const androidText = (text) => {
  const escaped =
    (/^[@?]/.test(text) ? "\\" : "") +
    text.replace(/[\\'"\n\t&<>]/g, (char) => androidEscapes[char]);
  return escaped !== escaped.trim() || escaped.includes("  ")
    ? `"${escaped}"`
    : escaped;
};
for (const { locale, messages } of catalogs) {
  const resources = Object.keys(source).map((key) => {
    const name = key.replaceAll(".", "_");
    const message = messages[key];
    if (typeof message === "string")
      return `    <string name="${name}" formatted="false">${androidText(message)}</string>`;
    const items = quantities
      .filter((quantity) => Object.hasOwn(message, quantity))
      .map(
        (quantity) =>
          `        <item quantity="${quantity}">${androidText(message[quantity])}</item>`,
      );
    return [
      `    <plurals name="${name}" tools:ignore="ImpliedQuantity,UnusedQuantity">`,
      ...items,
      "    </plurals>",
    ].join("\n");
  });
  const [language, region] = locale.split("-");
  const directory =
    locale === "en"
      ? "values"
      : `values-${language}${region ? `-r${region}` : ""}`;
  await writeGenerated(
    resolve(androidRes, `${directory}/copy.xml`),
    [
      '<?xml version="1.0" encoding="utf-8"?>',
      `<!-- Generated from locales/${locale}.json by pnpm localization:generate. Do not edit. -->`,
      '<resources xmlns:tools="http://schemas.android.com/tools">',
      `    <string name="copy_locale">${locale}</string>`,
      ...resources,
      "</resources>\n",
    ].join("\n"),
  );
}
