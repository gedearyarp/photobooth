"use client";

import { useRouter } from "next/navigation";
import { BOOTH } from "@/lib/config";

function roomId() {
  const abc = "abcdefghjkmnpqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(bytes, (b) => abc[b % abc.length]).join("");
}

export default function Home() {
  const router = useRouter();

  return (
    <>
      <div className="edge" />
      <main className="landing">
        <section>
          <div className="brand display">{BOOTH.name}</div>
          <span className="stamp">PAR AVION</span>
          <h1 className="display">
            Two cities.
            <br />
            <span className="red">One strip.</span>
          </h1>
          <p className="lede">
            {BOOTH.tagline}. Open a booth, send the link to your person, and you both strike 4 poses
            at the same time. We post it back as one strip.
          </p>
          <button className="btn" onClick={() => router.push(`/b/${roomId()}`)}>
            Open a booth &rarr;
          </button>
          <ol className="steps">
            <li><b>01</b> open a booth, send the link</li>
            <li><b>02</b> you both hit ready, wherever you are</li>
            <li><b>03</b> 4 shots, 3 2 1 each, 1 strip to keep</li>
          </ol>
        </section>

        <aside className="sample" aria-hidden>
          <div className="sample-head">
            <span>LONDON</span>
            <span>HONG KONG</span>
          </div>
          <div className="sample-grid">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} />
            ))}
          </div>
          <div className="sample-foot">{BOOTH.stripTitle}</div>
        </aside>
      </main>
      <div className="edge" />
    </>
  );
}
