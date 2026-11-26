"use client";

import { useEffect, useRef, type ReactNode } from "react";

/**
 * The page's h1. It takes focus when the page opens, so screen-reader and keyboard users
 * land at the top of the new page after a client-side navigation.
 */
export function PageHeading({ children, id }: { children: ReactNode; id?: string }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const active = document.activeElement;
    // Don't steal focus from a form field the user is already typing in.
    if (active && active !== document.body && (active.tagName === "INPUT" || active.tagName === "TEXTAREA")) return;
    ref.current?.focus({ preventScroll: true });
  }, []);
  return (
    <h1 ref={ref} tabIndex={-1} id={id}>
      {children}
    </h1>
  );
}
