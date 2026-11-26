// Renders the patient overview's parts with REAL backend data, server-side (there is no
// browser in this environment), to check that they don't throw and that the text summaries,
// flags and decrypted reflections come out right. Run with `npm run test:integration`.
//
// Needs the seeded demo accounts (backend/seed.py). The last part registers a throwaway
// patient and clinician, and deletes both at the end.

import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, describe, expect, it } from "vitest";
import { createApiClient } from "@/lib/api";
import { registerClinician, signIn } from "@/lib/auth";
import {
  deriveKeys,
  encryptPrivateKey,
  encryptTextV1,
  fromBase64,
  loadSodium,
  newIdentityKeypair,
  newKdfSalt,
  sealToPublicKey,
  toBase64,
} from "@/lib/crypto";
import { decryptReflections, loadJournalKeys } from "@/lib/journal";
import { windowStart } from "@/lib/patientView";
import { SessionStore } from "@/lib/session";
import { S } from "@/lib/strings";
import { fillEpisodeDays } from "@/lib/summary";
import type { InsightsResponse, Summary } from "@/lib/types";
import { DistressChart } from "@/components/charts/DistressChart";
import { EpisodesChart } from "@/components/charts/EpisodesChart";
import { HealthOverlay } from "@/components/charts/HealthOverlay";
import { ThemesChart } from "@/components/charts/ThemesChart";
import { TriggersChart } from "@/components/charts/TriggersChart";
import { FlagsPanel } from "@/components/FlagsPanel";
import { KpiRow } from "@/components/KpiRow";
import { PatientBanners } from "@/components/PatientBanners";
import { ReflectionsList } from "@/components/ReflectionsList";

const BASE = (process.env.VERA_API_URL || process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000").replace(/\/+$/, "");
const PASSWORD = process.env.VERA_DEMO_PASSWORD || "vera-demo-2026";
const DAYS = 60;

/** React escapes text in HTML; undo the common entities so plain text can be searched. */
function text(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");
}

async function load(email: string, patientName: string) {
  const store = new SessionStore();
  const client = createApiClient({ baseUrl: BASE, session: store });
  await signIn(email, PASSWORD, { api: client, session: store });
  const patient = (await client.patients()).find((p) => p.display_name.startsWith(patientName));
  if (!patient) throw new Error(`${patientName} isn't shared with ${email}`);
  const pid = patient.patient_id;
  const summary: Summary = await client.summary(pid, DAYS);
  const insights: InsightsResponse = await client.insights(pid);
  const keys = await loadJournalKeys(client, store, pid, store.patientEpoch(pid));
  const items = await decryptReflections(store, pid, await client.reflections(pid, { from: windowStart(summary, DAYS) }));
  store.signOut("user");
  return { summary, insights, keys, items };
}

function renderOverview(data: Awaited<ReturnType<typeof load>>) {
  const { summary, insights, keys, items } = data;
  const days = fillEpisodeDays(summary.episodes_by_day, DAYS);
  return text(
    renderToStaticMarkup(
      <div>
        <PatientBanners isSynthetic={Boolean(summary.patient.is_synthetic)} />
        <KpiRow summary={summary} episodeDays={days} />
        <FlagsPanel insights={insights} error={false} />
        <EpisodesChart days={days} />
        <DistressChart pairs={summary.distress.pairs} avgBefore={summary.distress.avg_before} avgAfter={summary.distress.avg_after} />
        <TriggersChart triggers={summary.top_triggers} />
        <ThemesChart rows={summary.themes_by_week} />
        <HealthOverlay episodeDays={days} health={summary.health_by_day} sharingEnabled={summary.patient.health_sharing_enabled} />
        <ReflectionsList items={items} error={false} keyVersions={keys.versions} keysFailed={keys.failed} keysError={false} />
      </div>,
    ),
  );
}

describe("patient overview rendered with real data", () => {
  it("Maya (Dr. Rivera): banners, charts' text summaries, flags and decrypted reflections", async () => {
    const data = await load("rivera.demo@vera.example", "Maya");
    const page = renderOverview(data);
    expect(page).toContain(S.banners.trendsTitle);
    expect(page).toContain(S.banners.syntheticBadge);
    expect(page).toContain(S.flags.title);
    expect("disabled" in data.insights).toBe(false);
    if (!("disabled" in data.insights)) expect(page).toContain(data.insights.baseline_flags[0]);
    expect(page).toContain(data.summary.top_triggers[0].trigger);
    expect(page).toContain(S.health.metrics.sleep);
    expect(page).toContain(S.charts.showTable);
    // Maya's synthetic pattern: more episodes after short sleep.
    expect(page).toMatch(/days with under 6 hours of sleep/);
    const ok = data.items.filter((i) => i.state === "ok");
    expect(ok.length).toBe(data.items.length);
    expect(page).toContain(ok[0].text ?? "missing");
    expect(page).toContain(S.reflections.count(Math.min(15, data.items.length), data.items.length));
  });

  it("Sam (Dr. Chen): the calm 'analysis is turned off' state", async () => {
    const data = await load("chen.demo@vera.example", "Sam");
    expect(data.insights).toEqual({ disabled: true });
    const page = renderOverview(data);
    expect(page).toContain(S.flags.disabledTitle);
    expect(page).not.toContain(S.flags.unavailable);
  });

  it("Alex (Dr. Rivera): reflections from both key versions decrypt", async () => {
    const data = await load("rivera.demo@vera.example", "Alex");
    expect(data.keys.versions).toEqual([1, 2]);
    expect(new Set(data.items.map((i) => i.reflection.key_version))).toEqual(new Set([1, 2]));
    expect(data.items.every((i) => i.state === "ok")).toBe(true);
  });
});

describe("a key version the clinician doesn't hold shows a placeholder", () => {
  const cleanup: string[] = [];

  afterAll(async () => {
    for (const token of cleanup) await fetch(`${BASE}/api/v1/me`, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } });
  });

  async function raw(method: string, path: string, token: string | null, body?: unknown) {
    const res = await fetch(`${BASE}/api/v1${path}`, {
      method,
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const textBody = await res.text();
    return { status: res.status, data: textBody ? JSON.parse(textBody) : null };
  }

  it("decrypts version 1 and shows version 2 as locked", async () => {
    const sodium = await loadSodium();
    const tag = sodium.to_hex(sodium.randombytes_buf(4));
    const password = await toBase64(sodium.randombytes_buf(24));

    const salt = await newKdfSalt();
    const { kek, passwordAuthKey } = await deriveKeys(password, salt);
    const me = await newIdentityKeypair();
    const reg = await raw("POST", "/auth/register", null, {
      email: `render-patient-${tag}@integration.vera.example`,
      password_auth_key: passwordAuthKey,
      role: "patient",
      display_name: "Render test patient",
      kdf_salt: salt,
      public_key: await toBase64(me.publicKey),
      encrypted_private_key: await encryptPrivateKey(me.privateKey, kek),
    });
    expect(reg.status).toBe(201);
    const patientToken: string = reg.data.access_token;
    const patientId: string = reg.data.user.id;
    cleanup.push(patientToken);

    const store = new SessionStore();
    const client = createApiClient({ baseUrl: BASE, session: store });
    await registerClinician(
      { displayName: "Render test clinician", email: `render-clinician-${tag}@integration.vera.example`, password },
      { api: client, session: store },
    );
    cleanup.unshift(store.token ?? "");

    const jk1 = sodium.randombytes_buf(32);
    await raw("POST", "/keys/journal", patientToken, {
      key_version: 1,
      grants: [{ recipient_user_id: patientId, sealed_key: await sealToPublicKey(jk1, me.publicKey) }],
    });
    const invite = await raw("POST", "/sharing/invites", patientToken);
    const created = await client.requestAccess(invite.data.code);
    const pending = await raw("GET", "/sharing/requests", patientToken);
    const request = pending.data.find((r: { id: string }) => r.id === created.id);
    const approved = await raw("POST", `/sharing/requests/${request.id}/approve`, patientToken, {
      grants: [{ key_version: 1, sealed_key: await sealToPublicKey(jk1, await fromBase64(request.clinician.public_key)) }],
    });
    expect(approved.status).toBe(200);

    // The patient rotates to version 2 sealed only to themselves, then writes with it.
    const jk2 = sodium.randombytes_buf(32);
    const rotated = await raw("POST", "/keys/journal", patientToken, {
      key_version: 2,
      grants: [{ recipient_user_id: patientId, sealed_key: await sealToPublicKey(jk2, me.publicKey) }],
    });
    expect(rotated.status).toBe(201);
    const now = Date.now();
    for (const [version, key, body, minutesAgo] of [
      [1, jk1, "Written with version one", 30],
      [2, jk2, "Written with version two", 5],
    ] as const) {
      const saved = await raw("POST", "/reflections", patientToken, {
        recorded_at: new Date(now - minutesAgo * 60_000).toISOString(),
        text_ciphertext: await encryptTextV1(body, key),
        key_version: version,
        type: "voice",
        theme: "Render test",
        triggers: ["test"],
      });
      expect(saved.status).toBe(201);
    }

    const keys = await loadJournalKeys(client, store, patientId, store.patientEpoch(patientId));
    expect(keys.versions).toEqual([1]);
    const items = await decryptReflections(store, patientId, await client.reflections(patientId));
    expect(items.map((i) => i.state)).toEqual(["locked", "ok"]); // newest first
    const page = text(
      renderToStaticMarkup(
        <ReflectionsList items={items} error={false} keyVersions={keys.versions} keysFailed={keys.failed} keysError={false} />,
      ),
    );
    expect(page).toContain("Written with version one");
    expect(page).not.toContain("Written with version two");
    expect(page).toContain(S.reflections.locked(2));
    expect(page).toContain(S.reflections.types.voice);
    store.signOut("user");
  });
});
