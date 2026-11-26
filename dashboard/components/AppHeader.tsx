"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { session } from "@/lib/session";
import { S } from "@/lib/strings";
import { SyntheticBadge } from "./Badges";
import { useClinicianSession } from "./useSession";

export function AppHeader() {
  const pathname = usePathname();
  const router = useRouter();
  const { current } = useClinicianSession();

  const links = current
    ? [
        { href: "/patients", label: S.nav.patients },
        { href: "/requests", label: S.nav.requests },
        { href: "/account", label: S.nav.account },
        { href: "/about", label: S.nav.about },
      ]
    : [
        { href: "/login", label: S.nav.signIn },
        { href: "/register", label: S.nav.register },
        { href: "/about", label: S.nav.about },
      ];

  const isCurrent = (href: string) => pathname === href || (href === "/patients" && pathname.startsWith("/patients/"));

  function signOut() {
    session.signOut("user");
    router.replace("/login");
  }

  return (
    <header className="site-header">
      <div className="container site-header__inner">
        <Link href={current ? "/patients" : "/login"} className="brand" aria-label={S.app.homeLink}>
          <span className="brand__mark" aria-hidden="true">
            V
          </span>
          <span>
            {S.app.name} <span className="brand__sub">{S.app.brandSub}</span>
          </span>
        </Link>
        <nav className="site-nav" aria-label={S.nav.label}>
          <ul>
            {links.map((link) => (
              <li key={link.href}>
                <Link href={link.href} aria-current={isCurrent(link.href) ? "page" : undefined}>
                  {link.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        {current && (
          <div className="user-area">
            <span>{S.nav.signedInAs(current.user.display_name)}</span>
            {current.user.is_synthetic && <SyntheticBadge label={S.nav.syntheticAccount} />}
            <button type="button" className="button button--secondary button--small" onClick={signOut}>
              {S.nav.signOut}
            </button>
          </div>
        )}
      </div>
    </header>
  );
}
