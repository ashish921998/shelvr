import Link from "next/link";

import type { AppScreenName } from "@/lib/appScreens";
import styles from "./Landing.module.css";
import PhoneScreen from "./PhoneScreen";

const modes: {
  name: string;
  href: string;
  body: string;
  screen: AppScreenName;
  tilt: "left" | "right";
}[] = [
  {
    name: "Plan a date",
    href: "/date-night-planner",
    body: "One evening, two stops a short walk apart, built around your saves. Send it to your date.",
    screen: "date",
    tilt: "left",
  },
  {
    name: "Plan a trip",
    href: "/trip-planner",
    body: "One area a day, morning to evening: your saves, plus suggested spots nearby.",
    screen: "trip",
    tilt: "right",
  },
];

export default function Plans() {
  return (
    <section className={`${styles.band} ${styles.plans}`}>
      <div className={styles.statement}>
        <h2 className={styles.heading}>when you’re going, ask for a plan.</h2>
        <p className={styles.text}>
          Open a city and Shelvr plans it around what you saved.
        </p>
      </div>
      <ul className={styles.modes}>
        {modes.map((mode) => (
          <li key={mode.name}>
            <div className={styles.still} data-tilt={mode.tilt}>
              <PhoneScreen
                screen={mode.screen}
                sizes="(max-width: 420px) 220px, (max-width: 820px) 38vw, 252px"
              />
            </div>
            <div>
              <h3>
                <Link className={styles.modeLink} href={mode.href}>
                  {mode.name}
                </Link>
              </h3>
              <p className={styles.text}>{mode.body}</p>
            </div>
          </li>
        ))}
      </ul>
      <p className={`${styles.text} ${styles.aside}`}>
        Been somewhere? Mark it, and the next plan picks something new.
      </p>
    </section>
  );
}
