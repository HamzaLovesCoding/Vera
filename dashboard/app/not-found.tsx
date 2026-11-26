import type { Metadata } from "next";
import Link from "next/link";
import { S } from "@/lib/strings";

export const metadata: Metadata = { title: S.notFound.pageTitle };

export default function NotFound() {
  return (
    <div className="card card--narrow">
      <h1>{S.notFound.title}</h1>
      <p>{S.notFound.body}</p>
      <p>
        <Link href="/patients">{S.notFound.home}</Link>
      </p>
    </div>
  );
}
