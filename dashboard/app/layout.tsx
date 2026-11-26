import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { AppHeader } from "@/components/AppHeader";
import { Footer } from "@/components/Footer";
import { SessionGuards } from "@/components/SessionGuards";
import { S } from "@/lib/strings";
import "./globals.css";

export const metadata: Metadata = {
  // Page titles never include patient names: titles end up in browser history.
  title: { default: S.app.product, template: S.app.titleTemplate },
  description: S.app.metaDescription,
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export const viewport: Viewport = {
  colorScheme: "light dark",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#191919" },
  ],
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <a href="#main" className="skip-link">
          {S.app.skipToContent}
        </a>
        <SessionGuards />
        <AppHeader />
        <main id="main" tabIndex={-1}>
          <div className="container">{children}</div>
        </main>
        <Footer />
      </body>
    </html>
  );
}
