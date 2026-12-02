"use client";

import { useEffect, useState } from "react";
import Logo from "./common/Logo";
import MapCta from "./MapCta";

const HIDDEN_OVER_HERO = "pointer-events-none invisible -translate-y-full";
const HERO_BAND = 0.55;

export default function Header({ heroId }: { heroId?: string }) {
  const [scrolled, setScrolled] = useState(false);
  const [pastHero, setPastHero] = useState(!heroId);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    const hero = heroId ? document.getElementById(heroId) : null;
    if (!hero) return;
    let observer: IntersectionObserver | undefined;
    const watch = () => {
      observer?.disconnect();
      const top = Math.round(window.innerHeight * HERO_BAND);
      observer = new IntersectionObserver(
        ([entry]) => setPastHero(!entry.isIntersecting),
        { rootMargin: `-${top}px 0px 0px 0px` },
      );
      observer.observe(hero);
    };
    watch();
    window.addEventListener("resize", watch);
    return () => {
      window.removeEventListener("resize", watch);
      observer?.disconnect();
    };
  }, [heroId]);

  const placement = heroId
    ? `fixed inset-x-0 top-0 transition-[translate,visibility,box-shadow] duration-[420ms] ease-[cubic-bezier(0.14,1,0.34,1)] ${pastHero ? "" : HIDDEN_OVER_HERO}`
    : "sticky top-0 transition-shadow duration-300";

  return (
    <header
      className={`${placement} z-30 border-b border-ink/6 bg-paper/82 backdrop-blur-[14px] ${
        scrolled ? "shadow-[0_8px_24px_-12px_rgba(43,36,24,.18)]" : ""
      }`}
    >
      <nav className="mx-auto flex max-w-[1200px] items-center justify-between px-5 py-3.5">
        <Logo />
        <MapCta source="header" />
      </nav>
    </header>
  );
}
