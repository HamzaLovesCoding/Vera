import type { Metadata } from "next";
import { PageHeading } from "@/components/PageHeading";
import { S } from "@/lib/strings";

export const metadata: Metadata = { title: S.about.pageTitle };

/** "About your access": what clinicians can and can't see. Readable without signing in. */
export default function AboutPage() {
  const a = S.about;
  return (
    <article className="prose">
      <PageHeading>{a.title}</PageHeading>
      <p className="page-intro">{a.intro}</p>

      <section aria-labelledby="can-see">
        <h2 id="can-see">{a.canSeeTitle}</h2>
        <ul>
          {a.canSee.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="cannot-see">
        <h2 id="cannot-see">{a.cannotSeeTitle}</h2>
        <ul>
          {a.cannotSee.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="audit">
        <h2 id="audit">{a.auditTitle}</h2>
        <p>{a.audit}</p>
      </section>

      <section aria-labelledby="stop">
        <h2 id="stop">{a.stopTitle}</h2>
        <p>{a.stop}</p>
      </section>

      <section aria-labelledby="keys">
        <h2 id="keys">{a.keysTitle}</h2>
        <p>{a.keys}</p>
      </section>

      <section aria-labelledby="emergency">
        <h2 id="emergency">{a.emergencyTitle}</h2>
        <p>{a.emergency}</p>
      </section>

      <section aria-labelledby="prototype">
        <h2 id="prototype">{a.prototypeTitle}</h2>
        <p>{a.prototype}</p>
      </section>
    </article>
  );
}
