import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const catalogDir = join(root, "locales");
const read = (name) => JSON.parse(readFileSync(join(catalogDir, name), "utf8"));
const config = read("localization.config.json");
const locales = [...new Set(Object.values(config.storeLocales))].sort();
const en = read("en.json");

const variants = (value) =>
  typeof value === "string" ? [value] : Object.values(value);
const messages = (catalog) =>
  Object.entries(catalog).flatMap(([key, value]) =>
    variants(value).map((text) => [key, text]),
  );
const atoms = (text) =>
  (
    text.match(
      /\b(?:Shelvr|Pro|iPhone|iPad|Apple Watch|App Store|Google Play|TikTok|Instagram)\b/g,
    ) ?? []
  ).sort();

test("12 store locales map to nine catalogs, all in locales/", () => {
  assert.equal(Object.keys(config.storeLocales).length, 12);
  assert.deepEqual(locales, [
    "de",
    "en",
    "es",
    "es-MX",
    "fr",
    "fr-CA",
    "ja",
    "ko",
    "pt-BR",
  ]);
  const files = readdirSync(catalogDir)
    .filter((f) => f.endsWith(".json") && f !== "localization.config.json")
    .map((f) => f.slice(0, -5))
    .sort();
  assert.deepEqual(files, locales);
});

test("the generator validates the catalogs and its output is committed", () => {
  const result = spawnSync(
    process.execPath,
    [join(root, "tools/generate-localizations.mjs"), "--check"],
    { encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stderr);
});

for (const locale of locales.filter((l) => l !== "en")) {
  test(`${locale} keeps brand names and translates every sentence`, () => {
    const catalog = read(`${locale}.json`);
    for (const [key, source] of Object.entries(en)) {
      const reference = typeof source === "string" ? source : source.other;
      for (const text of variants(catalog[key])) {
        for (const atom of atoms(reference))
          assert.ok(text.includes(atom), `${locale}: ${key} lost ${atom}`);
        if (reference.split(/\s+/).length >= 4)
          assert.notEqual(text, reference, `${locale}: untranslated ${key}`);
      }
    }
  });
}

const tuPronoun =
  /(?<!\p{L})(?:tu|ton|ta|tes|toi|te)(?!\p{L})|(?<!\p{L})t[’']/iu;
const tuImperative =
  /(?:^|[.!?…]\s+|\bpuis\s+|,\s+|\bet\s+)(?:trouve|choisis|tire|touche|glisse|balaie|retourne|partage|découvre|essaie|fais|enregistres?|réessaie|vérifie|surprends|prépare|ajoute|ouvre|appuie|regarde|garde|reviens|va|viens|planifie|prévois|réponds|autorise|active|lis|commence|continue|passe|reprends|demande|envoie)(?!\p{L})/iu;
const saysTu = (text) => tuPronoun.test(text) || tuImperative.test(text);
const saysSaves = (text) => /(?<!\p{L})Saves?(?!\p{L})/u.test(text);
const informalOnPurpose = {
  "plan.askText": "the message a person sends a friend",
  "permissions.locationUsage": "a native Info.plist string",
};

const registers = [
  {
    locale: "fr",
    breaks: saysTu,
    fix: "French app copy says vous: votre/vos, Réessayez, Choisissez, Surprenez-moi",
    except: informalOnPurpose,
  },
  {
    locale: "fr-CA",
    breaks: saysTu,
    fix: "French app copy says vous: votre/vos, Réessayez, Choisissez, Surprenez-moi",
    except: informalOnPurpose,
  },
  {
    locale: "de",
    breaks: saysSaves,
    fix: "German calls a save Inhalt or gespeicherte Inhalte, never the English Saves",
    except: {},
  },
];

for (const { locale, breaks, fix, except } of registers) {
  test(`${locale} keeps one register`, () => {
    const offenders = messages(read(`${locale}.json`))
      .filter(([key, text]) => !(key in except) && breaks(text))
      .map(([key, text]) => `${key}: ${text}`);
    assert.deepEqual(offenders, [], fix);
  });
}

test("the register rules flag the strings fixed by hand in #627 and #629", () => {
  assert.ok(saysTu("Trouve où manger la prochaine fois."));
  assert.ok(saysTu("Vérifie ta connexion et réessaie."));
  assert.ok(saysTu("Enregistre un café, puis réessaie."));
  assert.ok(saysTu("Vérifiez votre connexion et réessaie."));
  assert.ok(!saysTu("Vérifiez votre connexion et réessayez."));
  assert.ok(!saysTu("Cuisine et recettes"));
  assert.ok(saysSaves("Deine Saves werden gelesen"));
  assert.ok(!saysSaves("Deine Inhalte werden gelesen"));
});

function generateFrom(english) {
  const fixture = mkdtempSync(join(tmpdir(), "shelvr-localization-"));
  try {
    mkdirSync(join(fixture, "tools"));
    mkdirSync(join(fixture, "locales"));
    symlinkSync(join(root, "node_modules"), join(fixture, "node_modules"));
    copyFileSync(
      join(root, "tools/generate-localizations.mjs"),
      join(fixture, "tools/generate-localizations.mjs"),
    );
    writeFileSync(
      join(fixture, "locales/localization.config.json"),
      JSON.stringify({ storeLocales: { "en-US": "en" } }),
    );
    writeFileSync(join(fixture, "locales/en.json"), JSON.stringify(english));
    const result = spawnSync(
      process.execPath,
      [join(fixture, "tools/generate-localizations.mjs")],
      { encoding: "utf8" },
    );
    return {
      status: result.status,
      stderr: result.stderr,
      wrote: existsSync(join(fixture, "apps")),
    };
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
}

for (const body of [
  "%{formattedCount} saves, %{formattedCount} waiting",
  "Saved things are waiting",
  "%{formattedCount} saves in %{space}",
]) {
  test(`the generator rejects the digest body "${body}" before writing`, () => {
    const result = generateFrom({
      ...en,
      "digest.waitingCount": { one: body, other: body },
    });
    assert.equal(result.status, 1);
    assert.match(
      result.stderr,
      /digest\.waitingCount must contain exactly these placeholders: %\{formattedCount\}/,
    );
    assert.equal(result.wrote, false);
  });
}

for (const character of ["\uFEFF", "\x1C", "\x1F"]) {
  test(`the generator rejects U+${character.codePointAt(0).toString(16).toUpperCase().padStart(4, "0")} in copy before writing`, () => {
    const result = generateFrom({
      ...en,
      "tripShare.manage": `${en["tripShare.manage"]}${character}`,
    });
    assert.equal(result.status, 1);
    assert.match(
      result.stderr,
      /en: tripShare\.manage contains a byte order mark or control character/,
    );
    assert.equal(result.wrote, false);
  });
}
