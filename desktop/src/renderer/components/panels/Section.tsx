import type { PropsWithChildren, ReactNode } from "react";

/** A titled block of a side panel. */
export const Section: React.FC<PropsWithChildren<{ title: string; action?: ReactNode }>> = ({
  title,
  action,
  children,
}) => (
  <section className="border-b border-dark p-3">
    <header className="mb-2 flex items-center justify-between">
      <h2 className="text-xs font-semibold uppercase tracking-wider text-foreground/60">{title}</h2>
      {action}
    </header>
    {children}
  </section>
);

/** A square of a key entry's colour. */
export const Swatch: React.FC<{ color: string }> = ({ color }) => (
  <span
    aria-hidden
    className="inline-block h-3 w-3 shrink-0 rounded-sm border border-black/40"
    style={{ backgroundColor: color }}
  />
);
