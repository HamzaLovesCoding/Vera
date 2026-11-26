"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { IDLE_TIMEOUT_MS } from "@/lib/config";
import { session } from "@/lib/session";
import { S } from "@/lib/strings";
import { SyntheticBadge } from "./Badges";
import { Callout } from "./Callout";
import { FingerprintCard } from "./FingerprintCard";
import { PageHeading } from "./PageHeading";
import { useClinicianSession } from "./useSession";

export function AccountView() {
  const router = useRouter();
  const { current } = useClinicianSession();
  const [welcome] = useState<string | null>(() => session.takeNotice());
  if (!current) return null;

  return (
    <div className="stack">
      <PageHeading>{S.account.title}</PageHeading>
      {welcome && (
        <Callout tone="calm" role="status">
          <p>{welcome}</p>
        </Callout>
      )}

      <FingerprintCard />

      <section className="card" aria-labelledby="details-title">
        <h2 id="details-title">{S.account.detailsTitle}</h2>
        <dl className="facts">
          <dt>{S.account.nameLabel}</dt>
          <dd>
            {current.user.display_name} {current.user.is_synthetic && <SyntheticBadge label={S.nav.syntheticAccount} />}
          </dd>
          <dt>{S.account.emailLabel}</dt>
          <dd>{current.user.email}</dd>
          <dt>{S.account.roleLabel}</dt>
          <dd>{S.account.roleClinician}</dd>
        </dl>
      </section>

      <section className="card" aria-labelledby="session-title">
        <h2 id="session-title">{S.account.sessionTitle}</h2>
        <p>{S.account.sessionExplain(Math.round(IDLE_TIMEOUT_MS / 60000))}</p>
        <button
          type="button"
          className="button button--secondary"
          onClick={() => {
            session.signOut("user");
            router.replace("/login");
          }}
        >
          {S.account.signOut}
        </button>
      </section>
    </div>
  );
}
