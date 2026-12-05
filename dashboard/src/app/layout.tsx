import type { Metadata } from "next";
import { Fraunces, Urbanist } from "next/font/google";

import { VeraMark } from "@/components/Logo";
import { C } from "@/lib/copy";
import "./globals.css";

const urbanist = Urbanist({ subsets: ["latin"], variable: "--font-urbanist", display: "swap" });
// Serif of the wordmark: page titles and the brand name only.
const fraunces = Fraunces({ subsets: ["latin"], variable: "--font-fraunces", display: "swap" });

export const metadata: Metadata = {
  title: "Vera clinician dashboard",
  description: C.tagline,
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${urbanist.variable} ${fraunces.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col">
        <div className="bg-sand text-sand-ink border-b border-sand-mid/40 text-sm px-4 py-2 text-center">{C.prototype}</div>
        <header className="border-b border-hairline">
          <div className="w-full max-w-6xl mx-auto px-6 h-16 flex items-center gap-3">
            <VeraMark size={28} bare />
            <span className="font-display text-xl font-medium tracking-tight">Vera</span>
            <span aria-hidden className="h-5 w-px bg-line" />
            <span className="text-sm text-muted">{C.clinicianArea}</span>
          </div>
        </header>
        <main className="flex-1 w-full max-w-6xl mx-auto px-6 py-8">{children}</main>
      </body>
    </html>
  );
}
