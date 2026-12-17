import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { APP_LINK_ORIGIN } from "@/lib/appLinkOrigin";

import InvitePage, { generateMetadata } from "./page";

const mocks = vi.hoisted(() => ({
  enabled: vi.fn(),
  userAgent: "",
  playLive: false,
}));
vi.mock("@/lib/invitesEnabled", () => ({ invitesEnabled: mocks.enabled }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "user-agent": mocks.userAgent }),
}));
vi.mock("@/lib/bioLink", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/bioLink")>()),
  get PLAY_STORE_LIVE() {
    return mocks.playLive;
  },
}));

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)";
const ANDROID = "Mozilla/5.0 (Linux; Android 15; Pixel 9) Mobile";

beforeEach(() => {
  mocks.enabled.mockReset();
  mocks.enabled.mockResolvedValue(true);
  mocks.userAgent = IPHONE;
  mocks.playLive = false;
});

const pageFor = async (code: string) =>
  renderToStaticMarkup(await InvitePage({ params: Promise.resolve({ code }) }));

describe("the invite page", () => {
  it("shows the code and how to enter it while invites are on", async () => {
    mocks.enabled.mockResolvedValue(true);
    const html = await pageFor("ab2c-de3f");
    expect(html).toContain("AB2CDE3F");
    expect(html).toContain("Got an invite code?");
    expect(html).toContain("apps.apple.com");
  });

  it("shows only the download button while invites are off", async () => {
    mocks.enabled.mockResolvedValue(false);
    for (const code of ["ab2c-de3f", "%3Cscript%3E"]) {
      const html = await pageFor(code);
      expect(html).not.toContain("AB2CDE3F");
      expect(html).not.toContain("Got an invite code?");
      expect(html).not.toContain("incomplete");
      expect(html).toContain("apps.apple.com");
    }
  });

  it("sends Android visitors to Google Play once the app is there", async () => {
    mocks.userAgent = ANDROID;
    mocks.playLive = true;
    const html = await pageFor("ab2c-de3f");
    expect(html).toContain(
      "play.google.com/store/apps/details?id=app.shelvr.save",
    );
    expect(html).not.toContain("apps.apple.com");
  });

  it("offers Android visitors the waitlist before the app is on Google Play", async () => {
    mocks.userAgent = ANDROID;
    const html = await pageFor("ab2c-de3f");
    expect(html).toContain("android-waitlist-email");
    expect(html).not.toContain("apps.apple.com");
    expect(html).not.toContain("play.google.com");
  });
});

const metadataFor = (code: string) =>
  generateMetadata({ params: Promise.resolve({ code }) });

describe("the invite page's metadata", () => {
  it("links to the code the way the page shows it", async () => {
    const metadata = await metadataFor("ab2c-de3f");
    const url = `${APP_LINK_ORIGIN}/invite/AB2CDE3F`;
    expect(metadata.alternates?.canonical).toBe(url);
    expect(metadata.openGraph?.url).toBe(url);
  });

  it("gives no link for a segment that is not a code", async () => {
    const metadata = await metadataFor("%3Cscript%3E");
    expect(metadata.alternates?.canonical).toBeUndefined();
    expect(metadata.openGraph?.url).toBeUndefined();
  });
});
