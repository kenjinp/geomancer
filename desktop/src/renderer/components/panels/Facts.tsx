/** A list of labelled values. */
export const Facts: React.FC<{ facts: { label: string; value: string }[] }> = ({ facts }) => (
  <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
    {facts.map((fact) => (
      <div key={fact.label} className="contents">
        <dt className="text-foreground/60">{fact.label}</dt>
        <dd className="text-right tabular-nums">{fact.value}</dd>
      </div>
    ))}
  </dl>
);
