import AppStoreButton from "@/components/AppStoreButton";

export default function GuideSteps({
  steps,
}: {
  steps: { title: string; body: string }[];
}) {
  return (
    <>
      <ol className="mt-8 grid list-decimal gap-5 border-t border-line pt-6 pl-5 marker:font-bold">
        {steps.map((step) => (
          <li key={step.title} className="pl-1">
            <h2 className="text-lg font-bold">{step.title}</h2>
            <p className="mt-1 max-w-[52ch] leading-relaxed text-pretty text-muted">
              {step.body}
            </p>
          </li>
        ))}
      </ol>
      <div className="mt-6">
        <AppStoreButton source="hero" />
      </div>
    </>
  );
}
