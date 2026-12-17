// @vitest-environment edge-runtime
import * as fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";

import { internal } from "./_generated/api";
import { WAITLIST_CLIENT_IP_HEADER, WAITLIST_SECRET_HEADER } from "./http";
import { newConvexTest } from "./test.setup";

const SECRET = "waitlist-property-secret";
const LEAK = "PROVIDER-TEXT-LEAK";
const RUNS = 25;
const INBOXES: string[][] = [
  [
    "ann@gmail.com",
    "a.nn@gmail.com",
    "ANN+x@gmail.com",
    "ann+y@googlemail.com",
  ],
  ["bob@example.com", "BOB+1@example.com", "bob+news@example.com"],
];
const ALIASES = INBOXES.flat();
const inboxOf = (email: string) =>
  INBOXES.findIndex((aliases) =>
    aliases.some((alias) => alias.toLowerCase() === email.toLowerCase()),
  );
const CLOSED_ERROR =
  /^(rate_limited|invalid_request|invalid_recipient|auth_error|provider_error|timeout|network_error)(:\d{3})?$/;

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type Mode = "ok" | "conflict" | number | "throw";
type ProviderCall = { path: string; method: string; body: string };

function stubProvider(mode: { current: Mode }, calls: ProviderCall[]) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const path = new URL(url).pathname;
      const method = init.method ?? "GET";
      calls.push({ path, method, body: String(init.body ?? "") });
      const now = mode.current;
      if (now === "throw") throw new Error(LEAK);
      if (typeof now === "number") return new Response(LEAK, { status: now });
      if (now === "conflict" && path === "/contacts" && method === "POST") {
        return new Response(LEAK, { status: 409 });
      }
      return Response.json({ id: "contact-1" });
    }),
  );
}

function setup() {
  vi.stubEnv("RESEND_API_KEY", "key");
  vi.stubEnv("RESEND_FEEDBACK_FROM_EMAIL", "Shelvr <test@example.com>");
  vi.stubEnv("WAITLIST_SHARED_SECRET", SECRET);
  return newConvexTest();
}

function post(
  t: ReturnType<typeof newConvexTest>,
  path: string,
  body: unknown,
  secret: string | undefined,
  ip: string,
) {
  return t.fetch(path, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      [WAITLIST_CLIENT_IP_HEADER]: ip,
      ...(secret === undefined ? {} : { [WAITLIST_SECRET_HEADER]: secret }),
    },
    body: JSON.stringify(body),
  });
}

const mode = fc.oneof(
  { weight: 5, arbitrary: fc.constant<Mode>("ok") },
  { weight: 1, arbitrary: fc.constant<Mode>("conflict") },
  { weight: 1, arbitrary: fc.constant<Mode>("throw") },
  {
    weight: 3,
    arbitrary: fc.constantFrom<Mode>(400, 401, 403, 422, 429, 500, 503),
  },
);
const command = fc.oneof(
  {
    weight: 6,
    arbitrary: fc.record({
      do: fc.constant("join" as const),
      email: fc.constantFrom(...ALIASES),
      mode,
    }),
  },
  {
    weight: 4,
    arbitrary: fc.record({
      do: fc.constant("confirm" as const),
      pick: fc.nat(),
      mode,
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({ do: fc.constant("retry" as const), mode }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      do: fc.constantFrom("join" as const, "confirm" as const),
      secret: fc.option(
        fc.oneof(
          fc.constant(""),
          fc.constant(SECRET.slice(0, -1)),
          fc.constant(`${SECRET}x`),
          fc.string({ maxLength: 12 }),
        ),
        { nil: undefined },
      ),
    }),
  },
);
function tokenOf(call: ProviderCall): { email: string; token: string } {
  const body = JSON.parse(call.body) as { to: string[]; text: string };
  const token = /token=([a-f0-9]{64})/.exec(body.text)?.[1] ?? "";
  return { email: body.to[0]!.toLowerCase(), token };
}

async function expectRefused(
  t: ReturnType<typeof newConvexTest>,
  cmd: { do: "join" | "confirm"; secret: string | undefined },
  ip: string,
  calls: ProviderCall[],
) {
  const before = calls.length;
  const stored = await t.run((ctx) =>
    ctx.db.query("waitlistSignups").collect(),
  );
  const response = await post(
    t,
    cmd.do === "join" ? "/waitlist/join" : "/waitlist/confirm",
    cmd.do === "join"
      ? { email: ALIASES[0], source: "hero" }
      : { token: "a".repeat(64) },
    cmd.secret,
    ip,
  );
  expect(response.status).toBe(401);
  expect(calls.length).toBe(before);
  expect(
    await t.run((ctx) => ctx.db.query("waitlistSignups").collect()),
  ).toEqual(stored);
}

function contactEmail(call: ProviderCall): string {
  return call.path === "/contacts"
    ? (JSON.parse(call.body) as { email: string }).email
    : decodeURIComponent(call.path.split("/")[2] ?? "");
}

async function confirmGuess(
  t: ReturnType<typeof newConvexTest>,
  calls: ProviderCall[],
  pick: number,
  ip: string,
) {
  const issued = new Map<string, string>();
  for (const call of calls.filter((c) => c.path === "/emails")) {
    const { email, token } = tokenOf(call);
    issued.set(email, token);
  }
  const entries = [...issued];
  const guess = pick % (entries.length + 1);
  const [email, token] =
    guess === entries.length ? ["", "b".repeat(64)] : entries[guess]!;
  const response = await post(t, "/waitlist/confirm", { token }, SECRET, ip);
  return { email, response };
}

describe("waitlist", () => {
  it("syncs an address only after its single-use token, sends at most 2 confirmations a day per inbox, and stores only closed error categories", async () => {
    const counts = { confirmed: 0, sends: 0, refused: 0 };
    await fc.assert(
      fc.asyncProperty(
        fc.array(command, { minLength: 1, maxLength: 16 }),
        async (commands) => {
          const calls: ProviderCall[] = [];
          const current = { current: "ok" as Mode };
          stubProvider(current, calls);
          const logs: string[] = [];
          for (const channel of ["log", "warn", "error"] as const) {
            vi.spyOn(console, channel).mockImplementation((line: unknown) => {
              logs.push(String(line));
            });
          }
          const t = setup();
          const redeemed = new Set<string>();
          let step = 0;
          let checked = 0;
          const syncedOnlyAfterConfirm = () => {
            for (const call of calls.slice(checked)) {
              if (call.path !== "/emails")
                expect(redeemed.has(contactEmail(call))).toBe(true);
            }
            checked = calls.length;
          };

          for (const cmd of commands) {
            syncedOnlyAfterConfirm();
            step++;
            const ip = `10.${step % 200}.${step % 250}.7`;
            if ("secret" in cmd) {
              await expectRefused(t, cmd, ip, calls);
              counts.refused++;
              continue;
            }
            current.current = cmd.mode;
            if (cmd.do === "join") {
              await post(
                t,
                "/waitlist/join",
                { email: cmd.email, source: "hero" },
                SECRET,
                ip,
              );
              continue;
            }
            if (cmd.do === "retry") {
              await t.action(internal.waitlist.retryFailedResendSyncs, {});
              continue;
            }
            const { email, response } = await confirmGuess(
              t,
              calls,
              cmd.pick,
              ip,
            );
            const valid = email !== "" && !redeemed.has(email);
            expect(response.status).toBe(valid ? 200 : 400);
            if (valid) {
              redeemed.add(email);
              counts.confirmed++;
            }
          }

          syncedOnlyAfterConfirm();
          const sent = new Map<number, number>();
          for (const call of calls) {
            if (call.path === "/emails") {
              counts.sends++;
              const inbox = inboxOf(tokenOf(call).email);
              sent.set(inbox, (sent.get(inbox) ?? 0) + 1);
            }
          }
          for (const count of sent.values()) {
            expect(count).toBeLessThanOrEqual(2);
          }

          const rows = await t.run((ctx) =>
            ctx.db.query("waitlistSignups").collect(),
          );
          for (const row of rows) {
            if (row.resendError !== undefined) {
              expect(row.resendError).toMatch(CLOSED_ERROR);
            }
            expect(row.confirmedAt !== undefined).toBe(redeemed.has(row.email));
          }
          expect(logs.filter((line) => line.includes(LEAK))).toEqual([]);
        },
      ),
      { numRuns: RUNS },
    );
    expect(counts.confirmed).toBeGreaterThan(0);
    expect(counts.sends).toBeGreaterThan(2);
    expect(counts.refused).toBeGreaterThan(0);
  });

  it("answers a wrong or missing secret with 401 and no side effects, whatever the secret", async () => {
    let secrets = 0;
    await fc.assert(
      fc.asyncProperty(
        fc.option(fc.string({ maxLength: 40 }), { nil: undefined }),
        async (secret) => {
          fc.pre(secret?.replace(/^[\t\n\r ]+|[\t\n\r ]+$/g, "") !== SECRET);
          secrets++;
          const calls: ProviderCall[] = [];
          stubProvider({ current: "ok" }, calls);
          const t = setup();
          const response = await post(
            t,
            "/waitlist/join",
            { email: ALIASES[0], source: "hero" },
            secret,
            "10.0.0.1",
          );
          expect(response.status).toBe(401);
          expect(calls).toEqual([]);
          expect(
            await t.run((ctx) => ctx.db.query("waitlistSignups").collect()),
          ).toEqual([]);
        },
      ),
      { numRuns: RUNS },
    );
    expect(secrets).toBeGreaterThan(0);
  });
});
