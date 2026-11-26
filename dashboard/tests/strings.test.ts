// Language rule (docs/ARCHITECTURE.md): no UI text may judge the patient's experience or
// diagnose. This test fails if a banned phrase appears in lib/strings.ts, or anywhere in the
// dashboard's source code.

import { readdirSync, readFileSync, existsSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { S } from "@/lib/strings";

const ROOT = join(__dirname, "..");

// Copied from docs/ARCHITECTURE.md ("Banned (case-insensitive substrings)").
const BANNED = [
  "not real",
  "isn't real",
  "wasn't real",
  "aren't real",
  "imagin",
  "hallucinat",
  "delusion",
  "psychotic",
  "crazy",
  "nothing there",
  "no one said",
  "nobody said",
  "you're fine",
  "calm down",
  "diagnos",
];
const ALLOWED_PHRASES = ["does not diagnose"];

/** Also pick up any phrase added to the contract later, if the docs folder is present. */
function bannedFromContract(): string[] {
  const path = join(ROOT, "..", "docs", "ARCHITECTURE.md");
  if (!existsSync(path)) return [];
  const doc = readFileSync(path, "utf8");
  const start = doc.indexOf("Banned (case-insensitive substrings):");
  if (start === -1) return [];
  const section = doc.slice(start, doc.indexOf("\n\n", start));
  return Array.from(section.matchAll(/`([^`]+)`/g), (m) => m[1].toLowerCase());
}

const BANNED_ALL = Array.from(new Set([...BANNED, ...bannedFromContract()]));

/** Normalizes curly quotes so "isn’t real" is caught too. */
function normalize(text: string): string {
  let t = text.toLowerCase().replace(/[‘’′]/g, "'").replace(/\s+/g, " ");
  for (const allowed of ALLOWED_PHRASES) t = t.split(allowed).join(" ");
  return t;
}

function findBanned(text: string): string[] {
  const t = normalize(text);
  return BANNED_ALL.filter((phrase) => t.includes(phrase));
}

/** Every string the strings object can produce, calling templates with sample values. */
function allStrings(value: unknown, path = "S"): { path: string; text: string }[] {
  if (typeof value === "string") return [{ path, text: value }];
  if (typeof value === "function") {
    const args = Array.from({ length: value.length }, (_, i) => (i % 2 === 0 ? "sample" : 3));
    return allStrings((value as (...a: unknown[]) => unknown)(...args), `${path}()`);
  }
  if (Array.isArray(value)) return value.flatMap((v, i) => allStrings(v, `${path}[${i}]`));
  if (value && typeof value === "object") {
    return Object.entries(value).flatMap(([k, v]) => allStrings(v, `${path}.${k}`));
  }
  return [];
}

function sourceFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx|mjs|css|md)$/.test(name) ? [full] : [];
  });
}

describe("language rule", () => {
  it("the checker itself catches banned phrases (so this test can't pass by accident)", () => {
    expect(findBanned("That wasn't real.")).toEqual(["wasn't real"]);
    expect(findBanned("That wasn’t real.")).toEqual(["wasn't real"]);
    expect(findBanned("Possible HALLUCINATIONS")).toEqual(["hallucinat"]);
    expect(findBanned("A diagnostic summary")).toEqual(["diagnos"]);
    expect(findBanned("Vera does not diagnose.")).toEqual([]);
    expect(findBanned("Imagine that")).toEqual(["imagin"]);
  });

  it("covers every phrase listed in docs/ARCHITECTURE.md", () => {
    for (const phrase of bannedFromContract()) expect(BANNED_ALL).toContain(phrase);
  });

  it("lib/strings.ts (the raw file) has no banned phrase", () => {
    const raw = readFileSync(join(ROOT, "lib", "strings.ts"), "utf8");
    expect(findBanned(raw)).toEqual([]);
  });

  it("no rendered string or template output has a banned phrase", () => {
    const strings = allStrings(S);
    expect(strings.length).toBeGreaterThan(100);
    const offenders = strings.filter((s) => findBanned(s.text).length > 0).map((s) => `${s.path}: ${s.text}`);
    expect(offenders).toEqual([]);
  });

  it("no source file in the dashboard has a banned phrase either", () => {
    const files = ["app", "components", "lib", "scripts"].flatMap((d) => sourceFiles(join(ROOT, d)));
    files.push(join(ROOT, "README.md"));
    const offenders = files
      .filter((f) => existsSync(f))
      .map((f) => ({ file: relative(ROOT, f), found: findBanned(readFileSync(f, "utf8")) }))
      .filter((r) => r.found.length > 0);
    expect(offenders).toEqual([]);
  });
});

describe("required wording", () => {
  it("states the dashboard's purpose and limits", () => {
    expect(S.banners.trendsTitle).toBe(
      "For reviewing trends between appointments. Not for emergency monitoring.",
    );
    expect(S.banners.trendsEmergency).toContain("988");
    expect(S.banners.syntheticBadge).toBe("Synthetic demo data");
    expect(S.revoked.title).toBe("This patient has stopped sharing with you.");
    expect(S.flags.disabledTitle.toLowerCase()).toContain("analysis is turned off by the patient");
  });

  it("explains access honestly on the About page", () => {
    const about = JSON.stringify(S.about).toLowerCase();
    expect(about).toContain("audit log");
    expect(about).toContain("not hipaa-compliant");
    expect(about).toContain("hipaa principles");
  });
});
