import Link from "next/link";
import { S } from "@/lib/strings";

export function Footer() {
  return (
    <footer className="site-footer" aria-label={S.footer.label}>
      <div className="container">
        <p>{S.footer.emergency}</p>
        <p>{S.footer.prototype}</p>
        <p>
          <Link href="/about">{S.footer.aboutLink}</Link>
        </p>
      </div>
    </footer>
  );
}
