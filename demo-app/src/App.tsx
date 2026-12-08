import { useState } from "react";
import ShieldPage from "./ShieldPage";

export default function App() {
  const [lang, setLang] = useState<"cs" | "en">("en");
  const cs = lang === "cs";
  return (
    <main className="page">
      <header className="hero">
        <div>
          <div className="eyebrow">MAYORSHIELD · STRÁZCE STAROSTY</div>
          <h1>{cs ? "Přehled o reakcích. Rozhodnutí zůstává na člověku." : "Understand the conversation. Keep human judgment."}</h1>
          <p className="lede">{cs
            ? "Třídění komentářů, signály kampaní, důkazní exporty a veřejné ověřování faktů — vše s fiktivními daty."
            : "Comment triage, campaign signals, evidence exports and fact checks—with deliberately fictional data."}</p>
        </div>
        <div className="hero-meta">
          <span className="local-dot"></span><span>{cs ? "Lokální ukázka" : "Local-only demonstration"}</span>
          <div className="language" role="group" aria-label="Language">
            <button type="button" className={!cs ? "selected" : ""} onClick={() => setLang("en")}>EN</button>
            <button type="button" className={cs ? "selected" : ""} onClick={() => setLang("cs")}>CS</button>
          </div>
        </div>
      </header>

      <section className="notice" aria-label="Demo notice">
        <strong>{cs ? "Fiktivní ukázka produktu" : "A synthetic product walkthrough"}</strong>
        <p>{cs
          ? "Obec, komentáře, autoři a statistiky jsou smyšlené. Žádný živý účet, databáze, AI poskytovatel nebo skutečný průzkum není připojen."
          : "The town, comments, people and statistics are invented. No live social account, database, AI provider or real mayor survey is connected."}</p>
        <div className="what-to-try">
          <span>{cs ? "1. Porovnejte kategorie" : "1. Compare review tiers"}</span>
          <span>{cs ? "2. Najděte skok v aktivitě" : "2. Find the activity spike"}</span>
          <span>{cs ? "3. Vytvořte návrh exportu" : "3. Generate a draft export"}</span>
          <span>{cs ? "4. Otevřete ověřená fakta" : "4. Open the fact-check widget"}</span>
        </div>
      </section>

      <section className="mini-grid" aria-label="Technical overview">
        <div><small>TRIAGE</small><b>{cs ? "Kontext, ne černá listina" : "Context, not a blacklist"}</b></div>
        <div><small>VELOCITY</small><b>{cs ? "Průměr + 2 směrodatné odchylky" : "Mean + 2 standard deviations"}</b></div>
        <div><small>EVIDENCE</small><b>{cs ? "Otisky SHA-256" : "SHA-256 fingerprints"}</b></div>
        <div><small>HUMAN REVIEW</small><b>{cs ? "Koncepty, ne automatické oznámení" : "Drafts, not automatic reports"}</b></div>
      </section>

      <ShieldPage lang={lang} />

      <footer>
        {cs ? "Ukázkový kód z projektu MayorShield/Strazce. Ne právní rada ani ostrý monitoring." : "An isolated Strazce/MayorShield release. Not legal advice or a production monitoring service. All narrative data is synthetic."}
      </footer>
    </main>
  );
}
