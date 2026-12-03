import type { Metadata, Viewport } from "next";

import Footer from "@/components/home/Footer";
import Hero from "@/components/home/Hero";
import styles from "@/components/home/Landing.module.css";
import { APP_STORE_URL } from "@/lib/appStore";
import { LANGUAGE_ALTERNATES } from "@/lib/localizedLanding";
import {
  pageMetadata,
  SITE_DESCRIPTION,
  SITE_NAME,
  SITE_ORIGIN,
} from "@/lib/siteMetadata";

const TITLE = "Shelvr: Save Places from Reels & TikTok to a Map";
const HOME_URL = `${SITE_ORIGIN}/`;
const ORGANIZATION_ID = `${HOME_URL}#organization`;

const structuredData = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebSite",
      "@id": `${HOME_URL}#website`,
      name: SITE_NAME,
      url: HOME_URL,
      publisher: { "@id": ORGANIZATION_ID },
    },
    {
      "@type": "Organization",
      "@id": ORGANIZATION_ID,
      name: SITE_NAME,
      url: HOME_URL,
      logo: `${SITE_ORIGIN}/shelvr-mark.svg`,
    },
    {
      "@type": "MobileApplication",
      "@id": `${HOME_URL}#app`,
      name: SITE_NAME,
      url: HOME_URL,
      description: SITE_DESCRIPTION,
      operatingSystem: "iOS",
      applicationCategory: "LifestyleApplication",
      installUrl: APP_STORE_URL,
      sameAs: [APP_STORE_URL],
      publisher: { "@id": ORGANIZATION_ID },
    },
  ],
};

export const metadata: Metadata = {
  ...pageMetadata("/", TITLE, SITE_DESCRIPTION),
  alternates: { canonical: "/", languages: LANGUAGE_ALTERNATES },
  twitter: {
    card: "summary_large_image",
    title: TITLE,
    description: SITE_DESCRIPTION,
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#faf6ee" },
    { media: "(prefers-color-scheme: dark)", color: "#151210" },
  ],
};

export default function Home() {
  return (
    <div className={styles.page}>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData) }}
      />
      <main className={styles.main}>
        <Hero />
      </main>
      <Footer look="line" />
    </div>
  );
}
