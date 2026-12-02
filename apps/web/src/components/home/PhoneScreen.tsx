import Image from "next/image";
import type { CSSProperties } from "react";

import {
  APP_SCREEN_SIZE,
  APP_SCREENS,
  type AppScreenName,
} from "@/lib/appScreens";
import styles from "./Landing.module.css";

const STATUS_ICONS = (
  <svg viewBox="0 0 66 12" aria-hidden="true">
    <rect x="0" y="8" width="3" height="4" rx="1" />
    <rect x="5" y="5.5" width="3" height="6.5" rx="1" />
    <rect x="10" y="3" width="3" height="9" rx="1" />
    <rect x="15" y="0.5" width="3" height="11.5" rx="1" />
    <path d="M30.5 2.2c2.6 0 5 1 6.8 2.7l1.3-1.3A11.4 11.4 0 0 0 30.5.4c-3.2 0-6 1.2-8.1 3.2l1.3 1.3a9.5 9.5 0 0 1 6.8-2.7Zm0 3.6c1.6 0 3 .6 4.1 1.6l1.3-1.3a7.6 7.6 0 0 0-10.8 0l1.3 1.3a5.8 5.8 0 0 1 4.1-1.6Zm0 3.6c.6 0 1.1.2 1.5.6l-1.5 1.6-1.5-1.6c.4-.4.9-.6 1.5-.6Z" />
    <rect
      x="42"
      y="1"
      width="21"
      height="10"
      rx="3"
      fill="none"
      stroke="currentColor"
      strokeOpacity=".4"
    />
    <rect x="43.8" y="2.8" width="17.4" height="6.4" rx="1.6" />
    <rect x="64" y="4" width="1.6" height="4" rx=".8" fillOpacity=".45" />
  </svg>
);

export default function PhoneScreen({
  screen,
  sizes,
  decorative = false,
  loading = "lazy",
  priority = false,
}: {
  screen: AppScreenName;
  sizes: string;
  decorative?: boolean;
  loading?: "eager" | "lazy";
  priority?: boolean;
}) {
  const { src, alt, statusBar } = APP_SCREENS[screen];
  return (
    <div className={styles.phone}>
      <div className={styles.screen}>
        <Image
          src={src}
          alt={decorative ? "" : alt}
          width={APP_SCREEN_SIZE.width}
          height={APP_SCREEN_SIZE.height}
          sizes={sizes}
          draggable={false}
          loading={loading}
          fetchPriority={priority ? "high" : "auto"}
        />
        <div
          aria-hidden="true"
          className={styles.statusBar}
          style={{ "--status-bar": statusBar } as CSSProperties}
        >
          <span>9:41</span>
          {STATUS_ICONS}
        </div>
      </div>
    </div>
  );
}
