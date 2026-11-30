"use client";
import { useEffect, useState } from "react";

type State = { live: boolean; note?: string; reason?: string } | null;

/** Tells you, truthfully, whether Work it will reach Claude now or wait for the next session. */
export default function Live() {
  const [s, setS] = useState<State>(null);
  useEffect(() => {
    let stop = false;
    const tick = async () => {
      try { const r = await fetch("/api/live", { cache: "no-store" }); if (!stop) setS(await r.json()); } catch { if (!stop) setS({ live: false, reason: "the board server did not answer" }); }
    };
    void tick();
    const t = setInterval(tick, 5000);
    return () => { stop = true; clearInterval(t); };
  }, []);
  if (!s) return <p className="live" aria-hidden />;
  return (
    <p className={`live ${s.live ? "on" : "off"}`} title={s.live ? s.note : s.reason}>
      <span className="pulse" aria-hidden />
      {s.live ? "Claude is listening. Work it starts now." : "No session is listening. Work it waits for the next one."}
    </p>
  );
}
