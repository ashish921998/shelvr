import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { normalizeAppleProfile } from "./appleProfile";

const part = fc.option(fc.constantFrom("", " ", "Ada", " Lovelace ", "Q"), {
  nil: undefined,
});

describe("normalizeAppleProfile", () => {
  it("never carries a null or undefined field, whatever Apple and Auth.js send", () => {
    let nulls = 0;
    fc.assert(
      fc.property(
        fc.record({
          sub: fc.string({ minLength: 1 }),
          email: fc.emailAddress(),
          image: fc.constantFrom(null, undefined, "https://x.example/a.png"),
          first: part,
          last: part,
          hasUser: fc.boolean(),
          refresh: fc.option(fc.constantFrom("", "tok"), { nil: undefined }),
        }),
        (input) => {
          if (input.image === null) nulls++;
          const profile = {
            sub: input.sub,
            email: input.email,
            image: input.image,
            ...(input.hasUser
              ? {
                  user: {
                    name: { firstName: input.first, lastName: input.last },
                  },
                }
              : {}),
          } as unknown as Parameters<typeof normalizeAppleProfile>[0];
          const out = normalizeAppleProfile(profile, {
            refresh_token: input.refresh,
          });
          for (const value of Object.values(out)) {
            expect(value).not.toBeNull();
            expect(value).not.toBeUndefined();
          }
          expect(out.id).toBe(input.sub);
          const name = input.hasUser
            ? [input.first, input.last]
                .map((p) => (p ?? "").trim())
                .filter((p) => p !== "")
                .join(" ")
            : "";
          expect((out as { name?: string }).name).toBe(name || undefined);
          expect(out.email).toBe(input.email);
          expect(
            (out as { appleRefreshToken?: string }).appleRefreshToken,
          ).toBe(input.refresh || undefined);
          expect(Object.keys(out)).not.toContain("image");
        },
      ),
    );
    expect(nulls).toBeGreaterThan(0);
  });
});
