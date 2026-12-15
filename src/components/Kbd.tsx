import type { ReactNode } from "react";

/** A keyboard key, drawn like the teaktree shortcuts list. */
export function Kbd({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <kbd className={`kbd ${className}`}>{children}</kbd>;
}
