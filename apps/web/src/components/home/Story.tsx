import Link from "next/link";

import styles from "./Landing.module.css";
import PhoneScreen from "./PhoneScreen";

const STILL_SIZES = "(max-width: 384px) 200px, (max-width: 523px) 52vw, 272px";

export default function Story() {
  return (
    <>
      <section id="how" className={`${styles.band} ${styles.statement}`}>
        <h2 className={styles.heading}>
          you’ve saved forty reels about prague.
        </h2>
        <p className={styles.text}>
          They sit in your saved tab between recipes and memes. When you finally
          book the trip, you can’t find any of them.
        </p>
      </section>

      <section className={`${styles.band} ${styles.row}`}>
        <div className={styles.copy}>
          <h2 className={styles.heading}>shelvr finds the places in them.</h2>
          <p className={styles.text}>
            It reads the caption and listens to the voiceover, so it catches the
            bar the creator only said out loud.
          </p>
          <Link className={styles.textLink} href="/save-places-from-reels">
            How to save places from Reels on iPhone
          </Link>
        </div>
        <div className={styles.still} data-tilt="right">
          <PhoneScreen screen="cities" sizes={STILL_SIZES} decorative />
        </div>
      </section>

      <section className={`${styles.band} ${styles.row} ${styles.flip}`}>
        <div className={styles.copy}>
          <h2 className={styles.heading}>and pins them on your map.</h2>
          <p className={styles.text}>
            Open the city in Shelvr and they’re all there, next to the reels
            they came from.
          </p>
        </div>
        <div className={styles.still} data-tilt="left">
          <PhoneScreen screen="map" sizes={STILL_SIZES} decorative />
        </div>
      </section>
    </>
  );
}
