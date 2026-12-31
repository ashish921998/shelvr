import Image from "next/image";

export default function PragueMapFigure({
  title,
  children,
}: {
  title: string;
  children: string;
}) {
  return (
    <figure className="w-full max-w-xl overflow-hidden rounded-3xl border border-line bg-cream shadow-card">
      <Image
        src="/images/landing/app-prague-map.jpg"
        alt="Shelvr’s map of Prague with pins for Kampa Park, Hemingway Bar, and Café Louvre"
        width={1056}
        height={863}
        sizes="(min-width: 1024px) 460px, (min-width: 640px) 576px, 94vw"
        className="block h-auto w-full"
      />
      <figcaption className="grid gap-2 border-t border-line p-5 sm:p-6">
        <span className="font-display text-3xl leading-tight">{title}</span>
        <span className="leading-relaxed text-muted">{children}</span>
      </figcaption>
    </figure>
  );
}
