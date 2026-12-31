import { SUPPORT_EMAIL } from "@/lib/support";

export default function ReportPageLink({
  subject,
  dark = false,
}: {
  subject: string;
  dark?: boolean;
}) {
  return (
    <>
      <a
        href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}`}
        className={`underline decoration-line-strong underline-offset-4 transition-colors ${dark ? "hover:text-cream" : "hover:text-ink"}`}
      >
        Report this page
      </a>{" "}
      or email <span className="select-all">{SUPPORT_EMAIL}</span>
    </>
  );
}
