import { describe, expect, it } from "vitest";

import { APP_LINK_ORIGIN } from "@/lib/appLinkOrigin";

import { generateMetadata } from "./page";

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
