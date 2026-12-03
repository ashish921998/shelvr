"use client";

import { type ReactNode, useEffect, useState } from "react";

import AndroidWaitlist from "./AndroidWaitlist";
import styles from "./Landing.module.css";

const WAITLIST_HASHES = new Set(["#android", "#android-waitlist-email"]);

export default function AndroidSoon({ appStore }: { appStore: ReactNode }) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const follow = () => {
      if (WAITLIST_HASHES.has(window.location.hash)) setOpen(true);
    };
    follow();
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, []);

  useEffect(() => {
    if (open) document.getElementById("android-waitlist-email")?.focus();
  }, [open]);

  return (
    <>
      <div className={styles.pills}>
        {appStore}
        <button
          type="button"
          className={styles.soon}
          aria-expanded={open}
          aria-controls={open ? "android" : undefined}
          onClick={() => setOpen((shown) => !shown)}
        >
          Android soon
        </button>
      </div>
      {open ? <AndroidWaitlist source="hero" tone="system" /> : null}
    </>
  );
}
