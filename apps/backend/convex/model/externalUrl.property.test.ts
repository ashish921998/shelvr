import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  instagramMedia,
  isUrlPolicyError,
  MAX_URL_LENGTH,
  normalizeExternalUrl,
} from "./externalUrl";

const input = fc.oneof(
  fc.webUrl({ withQueryParameters: true, withFragments: true }),
  fc.domain(),
  fc.webUrl().map((u) => u.replace(/^https?:\/\//, "")),
  fc
    .tuple(
      fc.constantFrom(
        "javascript:",
        "data:",
        "file://",
        "ftp://",
        "http://u:p@",
      ),
      fc.domain(),
    )
    .map(([a, b]) => a + b),
  fc
    .tuple(fc.domain(), fc.integer({ min: 0, max: 65535 }))
    .map(([host, port]) => `https://${host}:${port}/`),
  fc.string(),
);

function normalized(raw: string): string | null {
  try {
    return normalizeExternalUrl(raw);
  } catch (e) {
    expect(isUrlPolicyError(e)).toBe(true);
    return null;
  }
}

describe("normalizeExternalUrl", () => {
  it("only ever returns a plain http(s) URL a save may fetch", () => {
    fc.assert(
      fc.property(input, (raw) => {
        const url = normalized(raw);
        if (url === null) return;
        const parsed = new URL(url);
        expect(["http:", "https:"]).toContain(parsed.protocol);
        expect(parsed.username).toBe("");
        expect(parsed.password).toBe("");
        expect(parsed.port).toBe("");
        expect(parsed.hostname).not.toBe("");
        expect(url.length).toBeLessThanOrEqual(MAX_URL_LENGTH);
      }),
    );
  });

  it("is idempotent: a normalized URL normalizes to itself", () => {
    fc.assert(
      fc.property(input, (raw) => {
        const url = normalized(raw);
        if (url === null) return;
        expect(normalizeExternalUrl(url)).toBe(url);
      }),
    );
  });
});

describe("instagramMedia", () => {
  const GOOD_HOSTS = [
    "instagram.com",
    "www.instagram.com",
    "m.instagram.com",
    "instagr.am",
    "www.instagr.am",
  ];
  const BAD_HOSTS = [
    "notinstagram.com",
    "instagram.com.evil.example",
    "evil-instagram.com",
    "instagram.co",
    "cdn.instagram.com",
    "example.com",
    "l.instagram.com.example.org",
  ];
  const code = fc
    .stringMatching(/^[A-Za-z0-9_-]{1,12}$/)
    .filter(
      (c) => !["audio", "reel", "reels", "p", "tv"].includes(c.toLowerCase()),
    );
  const user = fc.stringMatching(/^u[a-z0-9._]{0,8}$/);
  const word = fc.constantFrom("reel", "reels", "p", "tv");
  const kindOf = (w: string) => (w === "reels" ? "reel" : w);
  const upper = (host: string, flip: boolean) =>
    flip ? host.toUpperCase() : host;

  it("reads a media link on an exact Instagram host into its kind and shortcode", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...GOOD_HOSTS),
        fc.boolean(),
        fc.option(user, { nil: undefined }),
        word,
        code,
        fc.constantFrom("", "/", "/?igsh=abc", "/extra/path"),
        (host, flip, prefix, w, c, tail) => {
          const path = `${prefix ? `/${prefix}` : ""}/${w}/${c}${tail}`;
          expect(instagramMedia(`https://${upper(host, flip)}${path}`)).toEqual(
            {
              kind: kindOf(w),
              shortcode: c,
            },
          );
        },
      ),
    );
  });

  it("reads a share link as its kind with no shortcode", () => {
    fc.assert(
      fc.property(fc.constantFrom(...GOOD_HOSTS), word, code, (host, w, c) => {
        expect(instagramMedia(`https://${host}/share/${w}/${c}`)).toEqual({
          kind: kindOf(w),
        });
      }),
    );
  });

  it("resolves a relative media link against the page it came from", () => {
    fc.assert(
      fc.property(word, code, (w, c) => {
        expect(
          instagramMedia(`/${w}/${c}/`, "https://www.instagram.com/x/"),
        ).toEqual({
          kind: kindOf(w),
          shortcode: c,
        });
        expect(
          instagramMedia(`/${w}/${c}/`, "https://example.com/x/"),
        ).toBeUndefined();
      }),
    );
  });

  it("reads nothing from another host, even one that contains an Instagram name", () => {
    fc.assert(
      fc.property(fc.constantFrom(...BAD_HOSTS), word, code, (host, w, c) => {
        expect(instagramMedia(`https://${host}/${w}/${c}/`)).toBeUndefined();
        expect(instagramMedia(`https://${host}/x/${w}/${c}/`)).toBeUndefined();
      }),
    );
  });

  it("reads nothing from an Instagram link that is not a post, reel or tv page", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...GOOD_HOSTS),
        fc.constantFrom(
          "/",
          "/explore/tags/food/",
          "/stories/someone/123/",
          "/reel/",
          "/p",
          "/reel/audio/",
          "/someone/",
          "/accounts/login/",
          "/a/b/reel/CODE/",
        ),
        (host, path) => {
          expect(instagramMedia(`https://${host}${path}`)).toBeUndefined();
        },
      ),
    );
  });
});
