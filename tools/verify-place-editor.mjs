import assert from "node:assert/strict";
import { createEditor, listen } from "./place-editor.mjs";
import { isMainModule } from "./main-module.mjs";
import { WHOLE_CATALOG } from "./place-import-run.mjs";
import {
  city,
  convexRows,
  localCall,
  requireLocal,
} from "./verify-place-import.mjs";

const TOKEN = "local-verification-token-0123456789abcdef";
const PAGE = "https://verification.example/venue";
const TABLES = ["places", "placeSelections", "placeFieldSources", "cities"];
const WORDS = {
  vibes: ["cozy"],
  occasions: ["date_night"],
  groups: ["couple", "friends"],
  dayparts: ["evening"],
};

export async function verifyPlaceEditor({ call, rows, log }) {
  for (const table of TABLES)
    assert.deepEqual(
      await rows(table),
      [],
      `${table} is not empty. Use a new local deployment`,
    );
  log("1. The local deployment is empty");

  const lisbon = {
    ...city("Lisbon", 0, "Q990000001"),
    lat: 38.708,
    lng: -9.139,
    names: [{ name: "Lisboa", locale: "pt" }],
  };
  const { cityId } = await call("cityIdentity:seedCity", lisbon);
  const servers = [];
  const start = async (edit) => {
    const server = createEditor({
      call,
      target: "local",
      current: () => "local",
      token: TOKEN,
      edit,
    });
    const origin = await listen(server, 0);
    servers.push(server);
    return { origin };
  };
  const post = (origin, name, body, headers = {}) =>
    fetch(`${origin}/api/${name}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: origin,
        "X-Place-Editor": TOKEN,
        ...headers,
      },
      body: JSON.stringify(body),
    });
  let editor;
  const ask = async (name, body) => {
    const response = await post(editor.origin, name, body);
    assert.equal(response.status, 200, `${name} failed`);
    return (await response.json()).result;
  };
  const draft = {
    name: "Bar Sintético",
    lat: 38.7139,
    lng: -9.1452,
    cityId,
    address: "Rua Inventada 7",
    neighborhood: "Bairro Alto",
    postalCode: null,
    kind: "drinks",
    type: "wine_bar",
    cuisine: "wine",
    sourceUrl: PAGE,
  };
  const pool = async () =>
    (await ask("candidates", { cityId })).map(({ name }) => name);
  const saved = (outcome) => {
    assert.equal(outcome.kind, "saved", JSON.stringify(outcome));
    return outcome.venue;
  };
  const planning = (venue, change) =>
    ask("savePlanning", {
      placeId: venue.placeId,
      revision: venue.revision,
      ...change,
    });
  const facts = (venue, change, sourceUrl = PAGE) =>
    ask("saveFacts", {
      placeId: venue.placeId,
      revision: venue.revision,
      sourceUrl,
      facts: change,
    });
  try {
    const reader = await start(false);
    editor = await start(true);
    const { origin } = editor;
    for (const [status, response] of [
      [403, post(origin, "listed", { cityId }, { "X-Place-Editor": "wrong" })],
      [
        403,
        post(origin, "listed", { cityId }, { Origin: "https://a.example" }),
      ],
      [403, post(reader.origin, "createVenue", { draft, confirmation: "" })],
    ])
      assert.equal((await response).status, status);
    assert.deepEqual(await rows("places"), []);
    log("2. A wrong token, another website and a read-only editor are refused");

    const [found] = await ask("cities", { name: "lisboa" });
    assert.equal(found.cityId, cityId);
    const { confirmation, twins } = await ask("previewVenue", { draft });
    assert.deepEqual(twins, []);
    assert.ok(confirmation);
    assert.deepEqual(await rows("places"), []);
    log("3. A check finds the city and writes nothing");

    let venue = saved(await ask("createVenue", { draft, confirmation }));
    assert.equal(venue.visibility, "search");
    assert.deepEqual(
      (await ask("search", { text: "bar sintetico", cityId })).map(
        ({ placeId }) => placeId,
      ),
      [venue.placeId],
    );
    log("4. The venue is added once, in search and not on Discover");

    const again = await ask("createVenue", { draft, confirmation });
    assert.deepEqual(again, { kind: "refused", problems: ["duplicate"] });
    assert.equal((await rows("places")).length, 1);
    log("5. The same request again adds nothing");

    const old = venue;
    venue = saved(
      await facts(venue, {
        operatingStatus: "open",
        hours: {
          weekly: [{ day: 5, ranges: [{ opens: 1080, closes: 1560 }] }],
        },
        price: {
          priceLevel: 2,
          costPerPerson: { min: 10, max: 25, currency: "EUR" },
        },
        visitMinutes: { min: 60, max: 120 },
      }),
    );
    venue = saved(
      await facts(
        venue,
        { website: { url: PAGE, checkedOfficial: true } },
        PAGE,
      ),
    );
    assert.ok(venue.sources.length >= 9);
    assert.ok(
      venue.sources.every(
        ({ source, locked }) => source === "editor" && locked,
      ),
    );
    log("6. Hours, price, visit length and the official website are locked");

    const before = await rows("places");
    assert.deepEqual(await facts(old, { operatingStatus: "closed" }), {
      kind: "stale",
    });
    assert.deepEqual(await rows("places"), before);
    log("7. An old page saves nothing");

    assert.deepEqual(await pool(), []);
    assert.equal((await planning(venue, { approved: true })).kind, "refused");
    venue = saved(await planning(venue, { words: WORDS, approved: true }));
    venue = saved(await planning(venue, { pick: true }));
    assert.deepEqual(await pool(), [draft.name]);
    assert.deepEqual(await rows("places"), before);
    log("8. Plans get it after approval, and the venue's own row is unchanged");

    venue = saved(await facts(venue, { operatingStatus: "closed" }));
    assert.deepEqual(await pool(), []);
    venue = saved(await facts(venue, { operatingStatus: "open" }));
    assert.deepEqual(await pool(), [draft.name]);
    log("9. Plans leave it out while it is closed");

    venue = saved(await planning(venue, { approved: false }));
    assert.deepEqual(await pool(), []);
    assert.equal(venue.isPick, true);
    log("10. Plans lose it when the approval is removed");

    for (const name of ["placeImports:audit", "placeRefs:audit"]) {
      const { readiness } = await call(name, WHOLE_CATALOG);
      assert.equal(readiness.ready, true, `${name} is not ready`);
      assert.deepEqual(readiness.investigate, []);
    }
    log("11. The catalog audits are clean");
  } finally {
    for (const server of servers) {
      server.closeAllConnections();
      server.close();
    }
  }
}

if (isMainModule(import.meta.url)) {
  try {
    requireLocal();
    await verifyPlaceEditor({
      call: localCall,
      rows: convexRows,
      log: (line) => process.stdout.write(`${line}\n`),
    });
    process.stdout.write("The place editor workflow passed\n");
  } catch (error) {
    process.stderr.write(`FAILED: ${error.message}\n`);
    process.exitCode = 1;
  }
}
