import Link from "next/link";

const links = [
  { title: "Reel place finder", url: "/reel-place-finder" },
  { title: "Save places from Reels", url: "/save-places-from-reels" },
  { title: "Save places from TikTok", url: "/save-tiktok-places-to-map" },
  { title: "Import a Google Maps list", url: "/import-google-maps-list" },
  {
    title: "Save places from YouTube Shorts",
    url: "/save-youtube-shorts-places",
  },
  {
    title: "Put an Instagram collection on a map",
    url: "/save-instagram-collection-to-map",
  },
  { title: "Plan a date", url: "/date-night-planner" },
  { title: "Plan a trip", url: "/trip-planner" },
  { title: "Compare apps", url: "/alternatives" },
  { title: "Support", url: "/support" },
  { title: "Terms", url: "/terms" },
  { title: "Privacy", url: "/privacy" },
];

const languages = [
  { label: "Deutsch", code: "de" },
  { label: "Français", code: "fr" },
];

const LOOKS = {
  page: {
    footer:
      "mx-auto flex max-w-[1200px] flex-wrap items-center justify-center gap-2.5 px-5 pb-8 text-[13px] font-medium text-muted",
    item: "flex items-center gap-2.5",
    link: "inline-flex min-h-11 items-center transition-colors hover:text-ember-deep",
    dot: "•",
  },
  line: {
    footer:
      "mx-auto flex max-w-[1080px] flex-wrap items-center justify-center gap-x-1.5 px-6 pt-4 pb-6 text-xs font-medium text-muted dark:text-dark-muted",
    item: "flex items-center gap-1.5",
    link: "inline-flex min-h-6 items-center transition-colors hover:text-ink dark:hover:text-dark-text",
    dot: "·",
  },
};

export default function Footer({
  look = "page",
}: {
  look?: keyof typeof LOOKS;
}) {
  const classes = LOOKS[look];
  return (
    <footer className={classes.footer}>
      {links.map((link) => (
        <span key={link.url} className={classes.item}>
          <Link href={link.url} className={classes.link}>
            {link.title}
          </Link>
          <span aria-hidden>{classes.dot}</span>
        </span>
      ))}
      {languages.map(({ label, code }) => (
        <span key={code} className={classes.item}>
          <Link
            lang={code}
            hrefLang={code}
            href={`/${code}`}
            className={classes.link}
          >
            {label}
          </Link>
          <span aria-hidden>{classes.dot}</span>
        </span>
      ))}
      <span>Shelvr ©{new Date().getFullYear()}</span>
    </footer>
  );
}
