import Image from "next/image";

import MapCta from "@/components/MapCta";
import AndroidSoon from "./AndroidSoon";
import styles from "./Landing.module.css";
import PhoneDeck from "./PhoneDeck";

export default function Hero() {
  return (
    <div className={styles.hero}>
      <section className={styles.intro}>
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
        <AndroidSoon appStore={<MapCta source="hero" />} />
      </section>
      <div className={styles.deckSide}>
        <PhoneDeck />
      </div>
    </div>
  );
}
