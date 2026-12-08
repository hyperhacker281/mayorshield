// Strážce starosty (Team Gama) inside MayorDesk: traffic-light triage, velocity early warning,
// legal exports (§ 158 tr. ř. / § 7 z. 251/2016) from a SHA-256 proof file, public fact widget, survey insights.
import { useEffect, useState } from "react";

const API = (import.meta.env.VITE_API_BASE_URL as string) || "/api/v1";
type Lang = "cs" | "en";
type Item = { comment_id: string; text: string; author?: string; at: string; category: string; reason: string; permalink?: string; urgent: boolean };
type Triage = { counts: Record<string, number>; labels: Record<string, string>; items: Record<string, Item[]> };
type Vel = { buckets: { start: string; count: number }[]; spikes: { start: string; count: number; baseline: number }[]; copy_paste: { text: string; authors: number }[]; alert: boolean; bucket_minutes: number };
type Survey = { n: number; source?: string; questions: { label: string; total: number; answers: { answer: string; count: number; pct: number }[] }[] };

const get = async <T,>(p: string): Promise<T> => {
  const r = await fetch(API + p);
  if (!r.ok) throw new Error(`${r.status}`);
  return r.json();
};

const TIERS: [string, string, string, string][] = [
  ["red", "Protiprávní", "Unlawful", "var(--red)"],
  ["yellow", "Dezinformace / hrubost", "Misinformation / rudeness", "var(--amb)"],
  ["green", "Legitimní kritika", "Legitimate criticism", "var(--grn)"],
];

const box: React.CSSProperties = { background: "var(--panel)", border: "1px solid var(--line)", borderRadius: "var(--r2)", padding: 16, boxShadow: "var(--sh)" };
const h2: React.CSSProperties = { margin: "0 0 10px", fontSize: 15, fontWeight: 650, color: "var(--ink)" };
const mute: React.CSSProperties = { color: "var(--mute)", fontSize: 13 };
const btn: React.CSSProperties = { border: "1px solid var(--line)", background: "var(--accs)", color: "var(--acc)", borderRadius: 8, padding: "5px 10px", fontSize: 12.5, cursor: "pointer" };

export default function ShieldPage({ lang }: { lang: Lang }) {
  const L = (cs: string, en: string) => (lang === "cs" ? cs : en);
  const [tri, setTri] = useState<Triage | null>(null);
  const [vel, setVel] = useState<Vel | null>(null);
  const [sur, setSur] = useState<Survey | null>(null);
  const [err, setErr] = useState("");
  const [legal, setLegal] = useState<{ text: string; kind: string } | null>(null);
  const [busy, setBusy] = useState("");

  const load = () => {
    get<Triage>("/shield/triage").then(setTri).catch((e) => setErr(String(e)));
    get<Vel>("/shield/velocity").then(setVel).catch(() => {});
  };
  useEffect(() => {
    load();
    get<Survey>("/shield/insights").then(setSur).catch(() => {});
    const t = setInterval(load, 15000);
    return () => clearInterval(t);
  }, []);

  async function secure(items: Item[], kind: "police" | "misdemeanor") {
    setBusy(kind);
    try {
      const r = await fetch(API + "/social-media/proof-files", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: L("Útoky na sociální síti", "Social media attacks") + " " + new Date().toLocaleDateString("cs-CZ"), comment_ids: items.map((i) => i.comment_id) }),
      });
      if (!r.ok) throw new Error(`${r.status}`);
      const p = await r.json();
      const t = await fetch(`${API}/shield/proof-files/${p.id}/legal?kind=${kind}`).then((x) => x.text());
      setLegal({ text: t, kind });
    } catch (e) {
      setErr(L("Nepodařilo se vytvořit důkazní balíček: ", "Could not build the evidence pack: ") + e);
    } finally {
      setBusy("");
    }
  }

  const red = tri?.items.red || [];
  const max = Math.max(1, ...(vel?.buckets.map((b) => b.count) || [1]));
  return (
    <div style={{ display: "grid", gap: 14, padding: "4px 0 24px" }}>
      {err ? <div style={{ ...box, color: "var(--red)" }}>{err}</div> : null}

      {vel?.alert ? (
        <div style={{ ...box, borderLeft: "4px solid var(--red)", background: "var(--reds)" }}>
          <b>{L("Včasné varování: možná koordinovaná kampaň", "Early warning: possible coordinated campaign")}</b>
          <div style={mute}>
            {vel.spikes.length ? L(`${vel.spikes.length}× náhlý nárůst komentářů. `, `${vel.spikes.length} sudden comment spike(s). `) : ""}
            {vel.copy_paste.length ? L(`${vel.copy_paste.length} stejných textů od 3+ autorů.`, `${vel.copy_paste.length} identical texts from 3+ authors.`) : ""}
          </div>
        </div>
      ) : null}

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(260px,1fr))", gap: 12 }}>
        {TIERS.map(([k, cs, en, col]) => (
          <div key={k} style={{ ...box, borderTop: `4px solid ${col}` }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
              <h2 style={h2}>{L(cs, en)}</h2>
              <b style={{ fontSize: 22, color: col }}>{tri?.counts[k] ?? "–"}</b>
            </div>
            <div style={{ ...mute, marginBottom: 8 }}>{tri?.labels[k]}</div>
            <div style={{ display: "grid", gap: 8, maxHeight: 340, overflow: "auto" }}>
              {(tri?.items[k] || []).slice(0, 25).map((i) => (
                <div key={i.comment_id} style={{ borderTop: "1px solid var(--line2)", paddingTop: 6 }}>
                  <div style={{ fontSize: 13.5 }}>„{i.text}“</div>
                  <div style={{ ...mute, fontSize: 12 }}>
                    {i.author || "?"} · {new Date(i.at).toLocaleString(lang === "cs" ? "cs-CZ" : "en-GB")} · {i.reason}
                  </div>
                </div>
              ))}
              {tri && !(tri.items[k] || []).length ? <div style={mute}>{L("Nic tady není.", "Nothing here.")}</div> : null}
            </div>
            {k === "red" && red.length ? (
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 10 }}>
                <button style={btn} disabled={!!busy} onClick={() => secure(red, "police")}>
                  {busy === "police" ? "…" : L("Podnět pro Policii (§ 158 tr. ř.)", "Police notice (§ 158)")}
                </button>
                <button style={btn} disabled={!!busy} onClick={() => secure(red, "misdemeanor")}>
                  {busy === "misdemeanor" ? "…" : L("Oznámení přestupku (§ 7 z. 251/2016)", "Misdemeanour notice (§ 7)")}
                </button>
              </div>
            ) : null}
          </div>
        ))}
      </div>

      {legal ? (
        <div style={box}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
            <h2 style={h2}>{legal.kind === "police" ? L("Podnět k prošetření — koncept", "Police notice — draft") : L("Oznámení přestupku — koncept", "Misdemeanour notice — draft")}</h2>
            <div style={{ display: "flex", gap: 6 }}>
              <button style={btn} onClick={() => navigator.clipboard?.writeText(legal.text)}>{L("Kopírovat", "Copy")}</button>
              <button style={btn} onClick={() => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([legal.text], { type: "text/plain" })); a.download = `${legal.kind}-podnet.txt`; a.click(); }}>{L("Stáhnout", "Download")}</button>
              <button style={btn} onClick={() => setLegal(null)}>✕</button>
            </div>
          </div>
          <div style={{ ...mute, marginBottom: 8 }}>{L("Koncept — vždy rozhoduje a podepisuje člověk. Každý záznam má otisk SHA-256.", "Draft — a person always decides and signs. Every record has a SHA-256 fingerprint.")}</div>
          <pre style={{ whiteSpace: "pre-wrap", fontSize: 12.5, background: "var(--bg)", padding: 12, borderRadius: 8, maxHeight: 420, overflow: "auto" }}>{legal.text}</pre>
        </div>
      ) : null}

      <div style={box}>
        <h2 style={h2}>{L("Rychlost komentářů", "Comment velocity")} <span style={mute}>({L("po", "per")} {vel?.bucket_minutes || 15} min)</span></h2>
        <div style={{ display: "flex", alignItems: "flex-end", gap: 2, height: 90 }}>
          {(vel?.buckets || []).map((b, i) => {
            const spike = vel?.spikes.some((s) => s.start === b.start);
            return <div key={i} title={`${new Date(b.start).toLocaleString()} · ${b.count}`} style={{ flex: 1, minWidth: 3, height: `${(b.count / max) * 100}%`, background: spike ? "var(--red)" : "var(--acct)", borderRadius: 2 }} />;
          })}
          {vel && !vel.buckets.length ? <div style={mute}>{L("Zatím žádné komentáře.", "No comments yet.")}</div> : null}
        </div>
        {vel?.copy_paste.length ? (
          <div style={{ marginTop: 10 }}>
            <div style={{ ...mute, fontWeight: 600 }}>{L("Kopírované texty (stejné znění, různí autoři):", "Copy-pasted texts (same wording, different authors):")}</div>
            {vel.copy_paste.map((c, i) => <div key={i} style={{ fontSize: 13 }}>{c.authors}× „{c.text.slice(0, 140)}“</div>)}
          </div>
        ) : null}
      </div>

      <div style={box}>
        <h2 style={h2}>{L("Fakta na pravou míru — veřejný widget", "Fact-check — public widget")}</h2>
        <div style={mute}>{L("Ověřená fakta obce jako stránka pro web obce (vložit přes iframe):", "The town's verified facts as a page for the municipal website (embed via iframe):")}</div>
        <code style={{ display: "block", fontSize: 12, background: "var(--bg)", padding: 8, borderRadius: 8, margin: "8px 0", overflowWrap: "anywhere" }}>
          {`<iframe src="${location.origin}${API}/public/fact-check" style="width:100%;height:600px;border:0"></iframe>`}
        </code>
        <a href={`${API}/public/fact-check`} target="_blank" rel="noreferrer" style={{ color: "var(--acc)", fontSize: 13 }}>{L("Otevřít náhled", "Open preview")} ↗</a>
      </div>

      {sur && sur.n ? (
        <div style={box}>
          <h2 style={h2}>{L(`Proč to děláme: průzkum mezi starosty (N = ${sur.n})`, `Why: survey of mayors (N = ${sur.n})`)}</h2>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(260px,1fr))", gap: 14 }}>
            {sur.questions.map((q) => (
              <div key={q.label}>
                <div style={{ fontWeight: 600, fontSize: 13.5, marginBottom: 6 }}>{q.label}</div>
                {q.answers.map((a) => (
                  <div key={a.answer} style={{ marginBottom: 5 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5 }}>
                      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: "80%" }}>{a.answer}</span>
                      <b>{a.pct} %</b>
                    </div>
                    <div style={{ height: 6, background: "var(--line2)", borderRadius: 3 }}>
                      <div style={{ width: `${a.pct}%`, height: 6, background: "var(--acc)", borderRadius: 3 }} />
                    </div>
                  </div>
                ))}
              </div>
            ))}
          </div>
          <div style={{ ...mute, marginTop: 8 }}>{sur.source}</div>
        </div>
      ) : null}
    </div>
  );
}


/** Team Gama's full app (Strážce starosty) inside MayorDesk: its own login, same palette. */
export function ShieldFrame() {
  // Point this at your own shielded deployment; the public release has none.
  return <iframe title="Strážce starosty" src="/app/" style={{ width: "100%", height: "calc(100vh - 120px)", border: 0, borderRadius: 12, background: "var(--panel)" }} />;
}
