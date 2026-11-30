"use client";
import { useState } from "react";

/** Copies the drafted message for a person, and shows it so you can read it first. Never sends anything. */
export default function CopyNow({ label, text, who }: { label: string; text: string; who: string }) {
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setState("done"); }
    catch { setState("failed"); }
    setTimeout(() => setState("idle"), 2500);
  };
  return (
    <div className="copynow">
      <button className="btn primary small" onClick={copy} aria-live="polite">{state === "done" ? "Copied" : state === "failed" ? "Could not copy" : "Copy now"}</button>
      <span className="quiet">{label} for {who}</span>
      <details>
        <summary>Read it first</summary>
        <pre className="msg">{text}</pre>
      </details>
    </div>
  );
}
