import Image from "next/image";
import Link from "next/link";

import MapCta from "@/components/MapCta";
import styles from "./Landing.module.css";
import PhoneDeck from "./PhoneDeck";

export default function Hero() {
  return (
    <section id="top" className={styles.hero}>
      <div className={styles.heroInner}>
        <div className={styles.intro}>
          <p className={styles.lockup} aria-hidden="true">
            <Image
              src="/shelvr-mark.svg"
              alt=""
              width={52}
              height={52}
              loading="eager"
            />
            <span>shelvr</span>
          </p>
          <h1 className={styles.title}>saved it. now go there.</h1>
          <p className={styles.lede}>
            Share a reel or TikTok to Shelvr. The places in it land on a map of
            their city, ready for a date night or a trip.
          </p>
          <div className={styles.ctaRow}>
            <MapCta source="hero" />
            <a className={styles.soon} href="#android">
              Android soon
            </a>
          </div>
          <Link className={styles.finderLink} href="/reel-place-finder">
            Find places in a reel for free
          </Link>
        </div>
        <PhoneDeck />
      </div>
      <a className={styles.scrollCue} href="#how">
        How it works
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="m3 6 5 5 5-5" />
        </svg>
      </a>
    </section>
  );
}
