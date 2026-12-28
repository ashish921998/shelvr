import {
  DAYS,
  explain,
  formatHours,
  InputError,
  orNull,
  parseAliases,
  parseHours,
  parseNumber,
  parsePoint,
  parseRange,
} from "./form.mjs";

const APPLE_ID_IS_PERMANENT =
  "The Apple Place ID is permanent: the venue can no longer be taken down, hidden or merged away with our tools.";
const TOKEN_KEY = "place-editor-token";
const CITY_KEY = "place-editor-city";
const LOST =
  "The answer did not arrive. Look at the terminal, then load the venue again to see whether it was saved.";
const REFUSALS = {
  target:
    "The deployment changed since the editor started. Stop it and start it again.",
  token: "This page is not signed in. Open the link from the terminal again.",
  read_only: "The editor is read-only. Start it again with --edit.",
};
const VISIBILITY = {
  discover: "On Discover and in search",
  search: "In search, not on Discover",
  hidden: "Hidden from everyone",
  merged: "Merged into another venue",
};
const STATUSES = [
  ["", "Unknown"],
  ["open", "Open"],
  ["temporarily_closed", "Closed for now"],
  ["closed", "Closed for good"],
];
const WORD_TITLES = {
  vibes: "Vibes",
  occasions: "Occasions",
  groups: "Groups",
  dayparts: "Time of day",
};

const state = {
  token: "",
  edit: false,
  options: null,
  city: null,
  venue: null,
  sourceUrl: "",
  shown: null,
};

const $ = (id) => document.getElementById(id);

function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === false) continue;
    if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else if (key === "value" || key === "checked" || key === "disabled")
      node[key] = value;
    else node.setAttribute(key, value === true ? "" : value);
  }
  node.append(...children.flat().filter((child) => child !== null));
  return node;
}

async function send(name, body = {}) {
  let response;
  try {
    response = await fetch(`/api/${name}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Place-Editor": state.token,
      },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error("The editor is not running. Start it in the terminal.");
  }
  const answer = await response.json();
  if (!response.ok) throw new Error(REFUSALS[answer.error] ?? LOST);
  return answer;
}

const call = async (name, body) => (await send(name, body)).result;

function say(node, text, tone = "") {
  node.className = `message ${tone}`;
  node.textContent = text;
}

const messageLine = () => h("p", { class: "message", role: "status" });

async function during(message, work) {
  const focused = document.activeElement;
  document.body.inert = true;
  say(message, "Working…");
  try {
    await work();
  } catch (error) {
    say(message, error.message, "bad");
  } finally {
    document.body.inert = false;
    if (focused?.isConnected) focused.focus({ preventScroll: true });
  }
}

const field = (label, control, { hint, wide } = {}) => {
  control.id ||= `field-${crypto.randomUUID()}`;
  return h(
    "div",
    { class: wide ? "field wide" : "field" },
    h("label", { for: control.id }, label),
    control,
    hint === undefined ? null : h("small", {}, hint),
  );
};

const input = (name, value = "", props = {}) =>
  h("input", { name, value: value ?? "", autocomplete: "off", ...props });

const select = (name, choices, value) => {
  const node = h(
    "select",
    { name },
    choices.map(([id, label]) => h("option", { value: id }, label)),
  );
  node.value = value ?? "";
  return node;
};

const named = (words) => words.map((word) => [word, word]);
const readable = (word) => word.replaceAll("_", " ");
const valueOf = (form, name) => form.elements[name].value;

const isDirty = () =>
  document.querySelector("#editor form[data-dirty]") !== null;

const mayLeave = () =>
  !isDirty() || window.confirm("Leave without saving your changes?");

const sourceField = (value) =>
  h(
    "div",
    { class: "fields" },
    field(
      "Page you checked",
      input("sourceUrl", value ?? state.sourceUrl, {
        type: "url",
        required: true,
        placeholder: "https://",
      }),
      {
        wide: true,
        hint: "The venue's own page or another public page. Not Google Maps, Apple Maps, Mapbox or OpenStreetMap.",
      },
    ),
  );

function provenance(venue, group) {
  const source = venue.sources.find((row) => row.field === group);
  if (source === undefined) return "No source on record.";
  const day = new Date(source.observedAt).toISOString().slice(0, 10);
  return `From ${source.source}, ${day}.${source.locked ? " Locked: no import can change it." : ""}`;
}

const lockedUrl = (venue, group) =>
  venue.sources.find((row) => row.field === group && row.locked)?.sourceUrl;

async function finish(outcome, message, key, success) {
  if (outcome.kind === "saved") {
    showVenue(outcome.venue, {
      saved: key,
      note: `${success} ${new Date().toLocaleTimeString()}`,
    });
    void refreshList();
    return;
  }
  if (outcome.kind === "refused") {
    say(
      message,
      `Not saved.\n${outcome.problems.map(explain).join("\n")}`,
      "bad",
    );
    return;
  }
  say(message, "Not saved. The venue changed since you opened it. ", "bad");
  message.append(
    h(
      "button",
      {
        type: "button",
        onclick: () => openVenue(state.venue.placeId),
      },
      "Load the newest version",
    ),
  );
}

function section(key, title, group, children, read, { source = true } = {}) {
  const { venue } = state;
  const message = messageLine();
  const form = h(
    "form",
    {
      class: "card",
      "data-key": key,
      novalidate: true,
      oninput: () => form.setAttribute("data-dirty", ""),
      onsubmit: (event) => {
        event.preventDefault();
        void during(message, async () => {
          const facts = read(form);
          const sourceUrl = source
            ? valueOf(form, "sourceUrl")
            : (facts.website?.url ?? valueOf(form, "clearedSource"));
          const outcome = await call("saveFacts", {
            placeId: state.venue.placeId,
            revision: state.venue.revision,
            sourceUrl,
            facts,
          });
          if (source && outcome.kind === "saved") state.sourceUrl = sourceUrl;
          await finish(outcome, message, key, "Saved and locked at");
        });
      },
    },
    h("h3", {}, title),
    h("p", { class: "quiet" }, provenance(venue, group)),
    h("div", { class: "fields" }, children),
    source ? sourceField(lockedUrl(venue, group)) : null,
    h("button", { class: "main", disabled: !state.edit }, "Save and lock"),
    message,
  );
  return form;
}

const identitySection = (venue) =>
  section(
    "identity",
    "Name",
    "identity",
    [
      field("Name", input("name", venue.name, { required: true })),
      field(
        "Other public names",
        h("textarea", { name: "aliases", rows: "2" }, venue.aliases.join("\n")),
        { hint: "One on each line." },
      ),
    ],
    (form) => ({
      identity: {
        name: valueOf(form, "name"),
        aliases: parseAliases(valueOf(form, "aliases")),
      },
    }),
  );

const pointSection = (venue) =>
  section(
    "point",
    "Map point",
    "point",
    [
      field(
        "Latitude, longitude",
        input("point", `${venue.lat}, ${venue.lng}`, { required: true }),
        {
          hint: venue.appleFacts
            ? "This point may still be Apple's. Replace it with one you read elsewhere."
            : "Such as 38.7223, -9.1393.",
        },
      ),
    ],
    (form) => ({ point: parsePoint(valueOf(form, "point")) }),
  );

const addressFields = (known = {}) => [
  field("Street address", input("address", known.address)),
  field("Neighborhood", input("neighborhood", known.neighborhood)),
  field("Postal code", input("postalCode", known.postalCode)),
];

const readAddress = (form) => ({
  address: orNull(valueOf(form, "address")),
  neighborhood: orNull(valueOf(form, "neighborhood")),
  postalCode: orNull(valueOf(form, "postalCode")),
});

function addressSection(venue) {
  const choices = new Map();
  if (venue.cityId !== undefined) choices.set(venue.cityId, venue.cityName);
  if (state.city !== null) choices.set(state.city.cityId, state.city.name);
  return section(
    "address",
    "City and address",
    "address",
    [
      field(
        "City",
        select("cityId", [["", "Not set"], ...choices], venue.cityId ?? ""),
        { hint: `Its source calls it ${venue.city}.` },
      ),
      ...addressFields(venue),
      field(
        "New latitude, longitude",
        input("movedPoint", "", { placeholder: "Leave empty to keep it" }),
        { hint: "Only when the venue is in a city far from its map point." },
      ),
    ],
    (form) => {
      const cityId = valueOf(form, "cityId");
      if (cityId === "") throw new InputError(explain("no_city"));
      const point = valueOf(form, "movedPoint").trim();
      return {
        address: { cityId, ...readAddress(form) },
        ...(point === "" ? {} : { point: parsePoint(point) }),
      };
    },
  );
}

const typeFields = (known = {}) => [
  field(
    "What people go there for",
    select("kind", [["", "Choose"], ...named(state.options.kinds)], known.kind),
  ),
  field("Type", input("type", known.type), {
    hint: "Optional, such as wine_bar or viewpoint.",
  }),
  field(
    "Cuisine",
    select(
      "cuisine",
      [["", "None"], ...named(state.options.cuisines)],
      known.cuisine,
    ),
  ),
];

function readType(form) {
  const kind = valueOf(form, "kind");
  if (kind === "") throw new InputError(explain("no_kind"));
  return {
    kind,
    type: orNull(valueOf(form, "type")),
    cuisine: orNull(valueOf(form, "cuisine")),
  };
}

const typeSection = (venue) =>
  section("type", "Kind", "type", typeFields(venue), (form) => ({
    type: readType(form),
  }));

const statusSection = (venue) =>
  section(
    "operatingStatus",
    "Open or closed",
    "operatingStatus",
    [field("Status", select("status", STATUSES, venue.operatingStatus))],
    (form) => {
      const status = valueOf(form, "status");
      if (status === "") throw new InputError("Choose a status.");
      return { operatingStatus: status };
    },
  );

function hoursSection(venue) {
  const lines = formatHours(venue.hours);
  const dated = venue.hours?.exceptions?.length ?? 0;
  return section(
    "hours",
    "Opening hours",
    "hours",
    [
      ...DAYS.map((day, i) =>
        field(day, input(`day${i}`, lines[i], { placeholder: "closed" })),
      ),
      h(
        "p",
        { class: "hint wide" },
        `Write 09:00-17:30, or 12:00-15:00, 19:00-02:00, or closed. Times are local to ${venue.timezone ?? "the city"}. Leave every day empty to clear the hours.${dated > 0 ? ` ${dated} dated exceptions stay, unless you clear the hours.` : ""}`,
      ),
    ],
    (form) => {
      const days = DAYS.map((_, i) => valueOf(form, `day${i}`));
      return {
        hours: days.every((line) => line.trim() === "")
          ? null
          : parseHours(days, state.venue.hours?.exceptions),
      };
    },
  );
}

const websiteSection = (venue) =>
  section(
    "website",
    "Official website",
    "contact",
    [
      field(
        "Website",
        input("website", venue.website, {
          type: "url",
          placeholder: "https://",
        }),
        { wide: true },
      ),
      h(
        "label",
        { class: "check wide" },
        h("input", { type: "checkbox", name: "official" }),
        "I opened this site, and it is run by the venue itself.",
      ),
      venue.website === undefined || venue.website === null
        ? null
        : field(
            "Page you checked, to remove the website",
            input("clearedSource", "", {
              type: "url",
              placeholder: "https://",
            }),
            {
              wide: true,
              hint: "Only when the website is wrong and there is no other: clear it above, and enter the public page that shows this.",
            },
          ),
    ],
    (form) => {
      const url = valueOf(form, "website").trim();
      if (url === "") {
        if (form.elements.clearedSource === undefined)
          throw new InputError(explain("invalid_website"));
        return { website: null };
      }
      return {
        website: { url, checkedOfficial: form.elements.official.checked },
      };
    },
    { source: false },
  );

const priceSection = (venue) =>
  section(
    "price",
    "Price",
    "price",
    [
      field(
        "Price level",
        select(
          "priceLevel",
          [
            ["", "Unknown"],
            ["1", "1, cheap for the city"],
            ["2", "2"],
            ["3", "3"],
            ["4", "4, expensive for the city"],
          ],
          String(venue.priceLevel ?? ""),
        ),
      ),
      field("Lowest cost a person", input("min", venue.costPerPerson?.min)),
      field("Highest cost a person", input("max", venue.costPerPerson?.max)),
      field(
        "Currency",
        input("currency", venue.costPerPerson?.currency, {
          placeholder: "EUR",
          maxlength: "3",
        }),
      ),
    ],
    (form) => {
      const level = valueOf(form, "priceLevel");
      const range = parseRange(
        valueOf(form, "min"),
        valueOf(form, "max"),
        "Cost",
      );
      return {
        price: {
          priceLevel: level === "" ? null : parseNumber(level, "Price level"),
          costPerPerson: range && {
            ...range,
            currency: valueOf(form, "currency").trim().toUpperCase(),
          },
        },
      };
    },
  );

const visitSection = (venue) =>
  section(
    "visit",
    "Length of a visit",
    "attributes",
    [
      field(
        "Shortest, in minutes",
        input("min", venue.visitMinutes?.min, { inputmode: "numeric" }),
      ),
      field(
        "Longest, in minutes",
        input("max", venue.visitMinutes?.max, { inputmode: "numeric" }),
      ),
    ],
    (form) => ({
      visitMinutes: parseRange(
        valueOf(form, "min"),
        valueOf(form, "max"),
        "Visit",
      ),
    }),
  );

const readWords = (form) =>
  Object.fromEntries(
    Object.keys(WORD_TITLES).map((list) => [
      list,
      [...form.querySelectorAll(`[name="${list}"]:checked`)].map(
        ({ value }) => value,
      ),
    ]),
  );

function planningSection(venue) {
  const message = messageLine();
  const save = (change, success) => () =>
    void during(message, async () => {
      const outcome = await call("savePlanning", {
        placeId: state.venue.placeId,
        revision: state.venue.revision,
        ...change(),
      });
      await finish(outcome, message, "planning", success);
    });
  const unsaved = () =>
    form.hasAttribute("data-dirty") ? { words: readWords(form) } : {};
  const button = (label, onclick, main) =>
    h(
      "button",
      {
        type: "button",
        class: main ? "main" : undefined,
        disabled: !state.edit,
        onclick,
      },
      label,
    );
  const approveNow = save(
    () => ({ words: readWords(form), approved: true }),
    "Approved at",
  );
  const form = h(
    "form",
    {
      class: "card",
      "data-key": "planning",
      oninput: () => form.setAttribute("data-dirty", ""),
      onsubmit: (event) => event.preventDefault(),
    },
    h("h3", {}, "Date and trip plans"),
    h(
      "p",
      { class: "quiet" },
      "Choose only what you know is true. Approval changes nothing in search or on Discover.",
    ),
    Object.entries(WORD_TITLES).map(([list, title]) =>
      h(
        "fieldset",
        {},
        h("legend", {}, title),
        h(
          "div",
          { class: "choices" },
          state.options.words[list].map((word) =>
            h(
              "label",
              {},
              h("input", {
                type: "checkbox",
                name: list,
                value: word,
                checked: venue.words[list].includes(word),
              }),
              readable(word),
            ),
          ),
        ),
      ),
    ),
    venue.problems.length === 0
      ? null
      : h(
          "div",
          {},
          h(
            "p",
            {},
            venue.approved
              ? "Approved, but plans leave it out:"
              : "Before you can approve it:",
          ),
          h(
            "ul",
            {},
            venue.problems.map((problem) => h("li", {}, explain(problem))),
          ),
        ),
    h(
      "div",
      { class: "row" },
      button(
        "Save words",
        save(() => ({ words: readWords(form) }), "Words saved at"),
      ),
      venue.approved
        ? [
            venue.problems.includes("moved_city")
              ? button("Approve again", approveNow, true)
              : null,
            button(
              "Remove approval",
              save(
                () => ({ ...unsaved(), approved: false }),
                "Approval removed at",
              ),
            ),
          ]
        : button("Approve for plans", approveNow, true),
      venue.isPick
        ? button(
            "Remove Shelvr Pick",
            save(() => ({ ...unsaved(), pick: false }), "Pick removed at"),
          )
        : button(
            "Make it a Shelvr Pick",
            save(() => ({ ...unsaved(), pick: true }), "Picked at"),
          ),
    ),
    message,
  );
  return form;
}

const venueLine = (row) =>
  [
    row.kind,
    row.city,
    VISIBILITY[row.visibility],
    row.approved
      ? row.problems.length > 0
        ? "approved, left out of plans"
        : "approved"
      : null,
    row.isPick ? "Shelvr Pick" : null,
  ]
    .filter(Boolean)
    .join(" · ");

const venueButton = (row, detail) =>
  h(
    "li",
    {},
    h(
      "button",
      {
        type: "button",
        "data-place": row.placeId,
        "aria-current": String(row.placeId === state.venue?.placeId),
        onclick: () => openVenue(row.placeId),
      },
      h("strong", {}, row.name),
      h("br"),
      h("span", { class: "quiet" }, detail ?? venueLine(row)),
    ),
  );

const twinList = (twins) =>
  twins.length === 0
    ? null
    : h(
        "div",
        {},
        h("p", {}, "Venues that may be the same one:"),
        h(
          "ul",
          {},
          twins.map((twin) =>
            h(
              "li",
              {},
              h(
                "button",
                {
                  type: "button",
                  onclick: () => openVenue(twin.placeId),
                },
                twin.name,
              ),
              ` ${twin.meters} m away. ${venueLine(twin)}`,
            ),
          ),
        ),
      );

const mapLink = (lat, lng) =>
  h(
    "a",
    {
      href: `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=18/${lat}/${lng}`,
      target: "_blank",
      rel: "noopener noreferrer",
    },
    "Check the point on a map",
  );

function overview(venue) {
  const hours = formatHours(venue.hours);
  const cost = venue.costPerPerson;
  const facts = [
    ["Shown", VISIBILITY[venue.visibility]],
    ["Where", [venue.address, venue.neighborhood, venue.city]],
    ["Kind", [venue.kind, venue.type, venue.cuisine]],
    [
      "Status",
      STATUSES.find(([id]) => id === (venue.operatingStatus ?? ""))?.[1],
    ],
    [
      "Hours",
      venue.hours === undefined
        ? null
        : DAYS.map((day, i) => `${day.slice(0, 3)} ${hours[i]}`),
    ],
    [
      "Price",
      [
        venue.priceLevel && `level ${venue.priceLevel}`,
        cost && `${cost.min} to ${cost.max} ${cost.currency} a person`,
      ],
    ],
    [
      "Visit",
      venue.visitMinutes &&
        `${venue.visitMinutes.min} to ${venue.visitMinutes.max} minutes`,
    ],
    ["Website", venue.website],
  ];
  const message = messageLine();
  const card = h(
    "div",
    { class: "card" },
    h("h2", {}, venue.name),
    h(
      "dl",
      {},
      facts.flatMap(([label, value]) => {
        const text = [value].flat().filter(Boolean).join(", ");
        return [h("dt", {}, label), h("dd", {}, text || "Unknown")];
      }),
    ),
    h("p", {}, mapLink(venue.lat, venue.lng)),
    venue.mergedInto === undefined
      ? null
      : h(
          "button",
          { type: "button", onclick: () => openVenue(venue.mergedInto) },
          "Open the venue it was merged into",
        ),
    twinList(venue.twins),
    venue.addedByHand
      ? h(
          "button",
          {
            type: "button",
            disabled: !state.edit,
            onclick: () => {
              if (
                !window.confirm(
                  "Take this venue out of search for everyone? You cannot bring it back here, and its name stays taken at this spot.",
                )
              )
                return;
              void during(message, async () =>
                finish(
                  await call("withdraw", {
                    placeId: state.venue.placeId,
                    revision: state.venue.revision,
                  }),
                  message,
                  "overview",
                  "Taken down at",
                ),
              );
            },
          },
          "Take down",
        )
      : null,
    message,
  );
  return card;
}

function referenceSection(venue) {
  const message = messageLine();
  const form = h(
    "form",
    {
      class: "card",
      "data-key": "reference",
      novalidate: true,
      oninput: () => form.setAttribute("data-dirty", ""),
      onsubmit: (event) => {
        event.preventDefault();
        void during(message, async () => {
          if (!form.elements.sameVenue.checked)
            throw new Error("Confirm that the ID names this venue.");
          const outcome = await call("saveReference", {
            placeId: state.venue.placeId,
            revision: state.venue.revision,
            appleId: valueOf(form, "appleId").trim(),
          });
          await finish(outcome, message, "reference", "Saved at");
        });
      },
    },
    h("h3", {}, "Apple Place ID"),
    h(
      "p",
      { class: "quiet" },
      venue.appleId === undefined
        ? `Saves that carry this ID can then link to the venue. ${APPLE_ID_IS_PERMANENT}`
        : `This venue has ${venue.appleId}. It cannot be changed here.`,
    ),
    venue.appleId === undefined
      ? [
          h(
            "div",
            { class: "fields" },
            field("Apple Place ID", input("appleId", "", { required: true })),
          ),
          h(
            "label",
            { class: "check" },
            h("input", { type: "checkbox", name: "sameVenue" }),
            "I checked that this ID names this venue, at this branch.",
          ),
          h("button", { class: "main", disabled: !state.edit }, "Save the ID"),
        ]
      : null,
    message,
  );
  return form;
}

const SECTIONS = [
  planningSection,
  identitySection,
  pointSection,
  addressSection,
  typeSection,
  statusSection,
  hoursSection,
  visitSection,
  priceSection,
  websiteSection,
  referenceSection,
];

function showVenue(venue, { saved, note } = {}) {
  const kept = new Map(
    state.venue?.placeId === venue.placeId && saved !== undefined
      ? [...document.querySelectorAll("#editor form[data-dirty]")]
          .filter((form) => form.dataset.key !== saved)
          .map((form) => [form.dataset.key, form])
      : [],
  );
  state.venue = venue;
  const editable =
    venue.visibility === "search" || venue.visibility === "discover";
  const forms = (editable ? SECTIONS : SECTIONS.slice(0, 1)).map((build) => {
    const form = build(venue);
    return kept.get(form.dataset.key) ?? form;
  });
  const top = overview(venue);
  $("editor").replaceChildren(top, ...forms);
  if (note !== undefined) {
    const target = forms.find((form) => form.dataset.key === saved) ?? top;
    say(target.querySelector(":scope > .message"), note, "good");
  }
  markCurrent();
}

function markCurrent() {
  for (const button of document.querySelectorAll("#list [data-place]"))
    button.setAttribute(
      "aria-current",
      String(button.dataset.place === state.venue?.placeId),
    );
}

async function openVenue(placeId) {
  if (!mayLeave()) return;
  const status = $("list-status");
  await during(status, async () => {
    const venue = await call("venue", { placeId });
    if (venue === null) throw new Error("This venue is gone.");
    if (venue.placeId !== state.venue?.placeId) state.sourceUrl = "";
    showVenue(venue);
    say(status, "");
    $("editor").scrollIntoView({ block: "start" });
  });
}

function showAdd() {
  if (state.city === null) {
    say($("list-status"), "Set the city first.", "bad");
    return;
  }
  if (!mayLeave()) return;
  state.venue = null;
  state.sourceUrl = "";
  markCurrent();
  const message = messageLine();
  const result = h("div", {});
  const { city } = state;
  const readDraft = () => {
    const appleId = valueOf(form, "appleId").trim();
    return {
      ...readVenue(),
      ...(appleId === "" ? {} : { appleId }),
    };
  };
  const readVenue = () => ({
    name: valueOf(form, "name"),
    ...parsePoint(valueOf(form, "point")),
    cityId: city.cityId,
    ...readAddress(form),
    ...readType(form),
    sourceUrl: valueOf(form, "sourceUrl"),
  });
  const form = h(
    "form",
    {
      class: "card",
      "data-key": "add",
      novalidate: true,
      oninput: () => {
        form.setAttribute("data-dirty", "");
        result.replaceChildren();
        say(message, "");
      },
      onsubmit: (event) => {
        event.preventDefault();
        void during(message, async () => {
          const draft = readDraft();
          const checked = await call("previewVenue", { draft });
          say(
            message,
            checked.problems.map(explain).join("\n"),
            checked.problems.length > 0 ? "bad" : "",
          );
          if (checked.confirmation !== undefined || checked.twins.length > 0)
            result.replaceChildren(addPreview(draft, city, checked));
        });
      },
    },
    h("h2", {}, `Add a venue in ${city.name}`),
    h(
      "p",
      { class: "quiet" },
      "Search for it first. Add only a public venue, with facts you read on a page we may use.",
    ),
    h(
      "div",
      { class: "fields" },
      field("Name", input("name", "", { required: true })),
      field("Latitude, longitude", input("point", "", { required: true }), {
        hint: "Such as 38.7223, -9.1393.",
      }),
      ...typeFields(),
      ...addressFields(),
      field("Apple Place ID", input("appleId"), {
        hint: "Optional. Only if you checked that it names this venue, at this branch.",
      }),
    ),
    sourceField(),
    h("button", { class: "main" }, "Check"),
    message,
  );
  $("editor").replaceChildren(form, result);
}

function addPreview(draft, city, { twins, confirmation }) {
  if (confirmation === undefined)
    return h("div", { class: "card" }, twinList(twins));
  const message = messageLine();
  const agree = h("input", { type: "checkbox" });
  const add = h("button", { type: "button", class: "main" }, "Add the venue");
  add.disabled = true;
  agree.addEventListener("input", () => {
    add.disabled = !agree.checked || !state.edit;
  });
  const card = h(
    "div",
    { class: "card" },
    h("h3", {}, `Add ${draft.name.trim()}?`),
    h(
      "ul",
      {},
      h(
        "li",
        {},
        "Everyone who searches in Shelvr can find it as soon as you add it.",
      ),
      h("li", {}, "It does not appear on Discover."),
      h("li", {}, "Plans leave it out until you approve it."),
      draft.appleId === undefined
        ? null
        : h("li", {}, `${APPLE_ID_IS_PERMANENT} Its ID is ${draft.appleId}.`),
    ),
    h(
      "p",
      {},
      [draft.address, draft.neighborhood, draft.postalCode, city.name]
        .filter(Boolean)
        .join(", "),
    ),
    h("p", {}, `${draft.lat}, ${draft.lng}. `, mapLink(draft.lat, draft.lng)),
    twinList(twins),
    h(
      "label",
      { class: "check" },
      agree,
      twins.length === 0
        ? "This is a public venue, and everyone may see it."
        : "This is a public venue, everyone may see it, and it is none of the venues above.",
    ),
    h("div", { class: "row" }, add),
    message,
  );
  add.addEventListener("click", () =>
    during(message, async () => {
      const outcome = await call("createVenue", { draft, confirmation });
      if (outcome.kind === "stale")
        throw new Error("Something changed since the check. Check again.");
      if (outcome.kind === "refused")
        throw new Error(outcome.problems.map(explain).join("\n"));
      state.sourceUrl = draft.sourceUrl;
      showVenue(outcome.venue, { saved: "overview", note: "Added." });
      void refreshList();
    }),
  );
  return card;
}

function showRows(rows, text) {
  $("list").replaceChildren(...rows.map((row) => venueButton(row)));
  say($("list-status"), text);
}

const VIEWS = {
  async list(city) {
    const { venues, complete } = await call("listed", { cityId: city.cityId });
    const ready = venues.filter(
      ({ approved, problems }) => approved && problems.length === 0,
    ).length;
    return [
      venues,
      `${venues.length}${complete ? "" : "+"} in ${city.name}, ${ready} approved.`,
    ];
  },
  async pool(city) {
    const rows = await call("candidates", { cityId: city.cityId });
    return [
      rows,
      `Plans in ${city.name} can use ${rows.length} of at most 300.`,
    ];
  },
};

let latestList = 0;

async function loadList(shown, waiting, load) {
  const request = ++latestList;
  state.shown = shown;
  say($("list-status"), waiting);
  try {
    const [rows, text] = await load();
    if (request !== latestList) return;
    showRows(rows, text);
  } catch (error) {
    if (request === latestList) say($("list-status"), error.message, "bad");
  }
}

async function showView(view) {
  const { city } = state;
  if (city === null) {
    say($("list-status"), "Set the city first.", "bad");
    return;
  }
  await loadList(view, "Loading…", () => VIEWS[view](city));
}

const refreshList = async () => {
  if (state.shown !== null) await showView(state.shown);
};

async function search(event) {
  event.preventDefault();
  const text = $("search-text").value;
  const { city } = state;
  await loadList(null, "Searching…", async () => {
    const rows = await call("search", {
      text,
      ...(city === null ? {} : { cityId: city.cityId }),
    });
    return [
      rows,
      rows.length === 0 ? "No venue has this name." : `${rows.length} found.`,
    ];
  });
}

const cityLabel = (city) =>
  [city.name, city.region, city.countryCode].filter(Boolean).join(", ");

function showCityStatus() {
  const { city } = state;
  $("city-status").textContent = city === null ? "" : cityLabel(city);
}

function showCity() {
  $("city-name").value = state.city?.name ?? "";
  showCityStatus();
}

function chooseCity(city) {
  if (!mayLeave()) return showCity();
  state.city = city;
  sessionStorage.setItem(CITY_KEY, city.name);
  showCity();
  if (state.venue !== null) showVenue(state.venue);
  else if ($("editor").querySelector('form[data-key="add"]')) {
    $("editor").replaceChildren();
    showAdd();
  }
  void showView("list");
}

let latestCity = 0;
async function findCity(name) {
  const request = ++latestCity;
  const status = $("city-status");
  status.textContent = "Looking…";
  try {
    const cities = await call("cities", { name });
    if (request !== latestCity) return;
    if (cities.length === 1) return chooseCity(cities[0]);
    status.replaceChildren(
      cities.length === 0
        ? "Shelvr has no such city. Seed it first: see docs/architecture/place-editor.md."
        : "Which one? ",
      ...cities.map((city) =>
        h(
          "button",
          { type: "button", onclick: () => chooseCity(city) },
          cityLabel(city),
        ),
      ),
    );
  } catch (error) {
    if (request === latestCity) status.textContent = error.message;
  }
}

function typeCity() {
  latestCity++;
  showCityStatus();
}

async function start() {
  const sent = location.hash.slice(1);
  if (sent !== "") {
    sessionStorage.setItem(TOKEN_KEY, sent);
    history.replaceState(null, "", "/");
  }
  state.token = sessionStorage.getItem(TOKEN_KEY) ?? "";
  $("search").addEventListener("submit", search);
  $("show-list").addEventListener("click", () => showView("list"));
  $("show-pool").addEventListener("click", () => showView("pool"));
  $("show-add").addEventListener("click", showAdd);
  $("city-name").addEventListener("input", typeCity);
  $("city").addEventListener("submit", (event) => {
    event.preventDefault();
    void findCity($("city-name").value);
  });
  window.addEventListener("beforeunload", (event) => {
    if (isDirty()) event.preventDefault();
  });
  try {
    const { target, edit } = await send("session");
    state.edit = edit;
    $("session").textContent = `${target}: ${edit ? "editing" : "read-only"}`;
    state.options = await call("options", {});
    const city = sessionStorage.getItem(CITY_KEY);
    if (city !== null && latestCity === 0) await findCity(city);
  } catch (error) {
    say($("session"), error.message, "bad");
  }
}

void start();
