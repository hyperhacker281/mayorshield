// MayorDesk – state and rules (queue, piles, drafts, number check, locks).
// Same logic as design/wireframes/mayordesk-wireframe-v2.0.html on the docs-design branch.
// Mail: sample letters, or the inbox / Act 106 backend when LIVE_MAIL (see mailLive.ts).
// Facebook: sample comments, or the social-media backend when LIVE (see live.ts).
import type { DuplicateList, InboxSummary, MailboxStatus } from "../services/inboxLive";
import type { Campaigns, EarlyThreats, FacebookStatus, Summary, TownPack } from "../services/socialLive";
import { CATS, CL, FACTS, MAIL, PAGE, SCAT, SOC, TODAY } from "./data";
import { isClosed, LIVE } from "./live";
import { LIVE_MAIL } from "./mailLive";
import { commentsLabel } from "./plural";
import type { Claim, Fact, Mail, Soc } from "./types";

export type Lang = "cs" | "en";
export type View = "dash" | "mail" | "fb" | "shield" | "done" | "facts" | "settings";
/** Views that show a list of items that open in place. */
export const LIST_VIEWS: View[] = ["mail", "fb"];
/** Tabs of 106 / E-maily and Sociální sítě (wireframe v4.1). */
export type MailTab = "inbox" | "p11a" | "dup" | "sent" | "spam";
export type FbTab = "risk" | "com" | "all";
export const MAIL_TABS: MailTab[] = ["inbox", "p11a", "dup", "sent", "spam"];
export type Sev = "high" | "mid" | "low";
const SEV_ORD: Record<Sev, number> = { high: 0, mid: 1, low: 2 };
export type Pile = "today" | "this_week" | "can_wait" | "done";
export type ItemType = "mail" | "soc" | "claim" | "warn";
export type Item = { key: string; type: ItemType; o: Mail | Soc | Claim | EarlyThreats; pile: Pile; rank: number };
export type Toast = {
  id: number;
  label: string;
  sub: string;
  secs: number;
  t0: number;
  committed?: boolean;
  tc?: number;
  err?: boolean;
  /** a plain message, never "sending" */
  info?: boolean;
  onCommit?: () => void | Promise<string | void>;
  onUndo?: () => void;
};
export type ProofEntry = { key: string; t: string; h: string };

/** What the screens show. Sample data at first; live.ts / mailLive.ts replace the live parts. */
export const store = {
  mail: LIVE_MAIL ? ([] as Mail[]) : MAIL,
  soc: LIVE ? ([] as Soc[]) : SOC,
  claims: LIVE ? ([] as Claim[]) : CL,
  facts: LIVE || LIVE_MAIL ? ([] as Fact[]) : FACTS,
  pack: null as TownPack | null,
  warn: null as EarlyThreats | null,
  camp: null as Campaigns | null,
  summary: null as Summary | null,
  fb: null as FacebookStatus | null,
  mailbox: null as MailboxStatus | null,
  inboxSummary: null as InboxSummary | null,
  duplicates: null as DuplicateList | null,
  /** server health: null = not checked yet */
  apiOk: null as boolean | null,
  /** goes up on every reload, so lists that fetch on their own load again */
  ver: 0,
  /** null = loaded (or sample data), "loading" = first load, otherwise the error text */
  status: (LIVE || LIVE_MAIL ? "loading" : null) as string | null,
};

export function initialState() {
  return {
    view: "dash" as View,
    sel: null as string | null,
    open: false,
    /** mail / fbt = the open tab; sev = Vše / Vysoká / Střední / Nízká; done = Vyřízeno / Spisy / Záznam; q = raw queue tab */
    filter: { mail: "inbox", fbt: "com", done: "items", q: "all", sev: "all" } as Record<string, string>,
    /** comment open in the "Všechny komentáře" list */
    selQ: null as string | null,
    shut: { this_week: true, can_wait: true } as Record<string, boolean>,
    done: {} as Record<string, boolean>,
    typed: {} as Record<string, boolean>,
    txt: {} as Record<string, string>,
    edit: {} as Record<string, boolean>,
    tone: {} as Record<string, "neutral" | "warm" | "brief">,
    ed: { c4: true } as Record<string, boolean>,
    d11: {} as Record<string, "continue" | "start">,
    why: {} as Record<string, boolean>,
    man: {} as Record<string, string>,
    mkFact: {} as Record<string, boolean>,
    dlOk: {} as Record<string, boolean>,
    proof: [] as ProofEntry[],
    escalated: {} as Record<string, boolean>,
    busy: {} as Record<string, boolean | string>,
    newFacts: [] as Fact[],
    minutes: 0,
    aiItems: 0,
    toasts: [] as Toast[],
    tseq: 0,
    fq: "",
    fh: {} as Record<string, boolean>,
    role: "mayor" as "mayor" | "clerk",
    big: false,
    pal: false,
    palQ: "",
    palI: 0,
    pulse: null as View | null,
    bump: false,
    nf: { title: "Hřiště u školy – cena", text: "", src: "" },
    log: [
      ...(LIVE_MAIL ? [] : ([["14. 11. 08:02", "Systém", "Pošta načtena: 7 e-mailů (ukázka)"], ["14. 11. 08:03", "Systém", "Roztříděno: Dnes 2 · Tento týden 3 · Může počkat 2"]] as [string, string, string][])),
      ...(LIVE ? [] : [["14. 11. 08:05", "Systém", "Sociální útok: 23 nových komentářů, 2 naléhavé (simulace)" as string]]),
      ...(LIVE_MAIL ? [] : ([["13. 11. 16:40", "Úřednice", "Schválila odpověď 106/2026/029 – odesláno (ukázka)"], ["10. 11. 09:05", "Úřednice", "Schválila odpověď 106/2026/027 – odesláno (ukázka)"]] as [string, string, string][])),
    ] as [string, string, string][],
  };
}
export type State = ReturnType<typeof initialState>;

/** Must match municipal-backend approvals.UNDO_SECONDS (5) for e-mail / bulk, or undo calls fail. */
export const UNDO: Record<string, number> = { email: 5, bulk: 5, fb: 10, hide: 5, fact: 5, decision: 10, proof: 5 };
export const RATE = 300;
export const AI_ITEM = 0.02;
export const PILE_ORDER: Pile[] = ["today", "this_week", "can_wait"];

const RANK: Record<string, number> = {
  m1: 1, s1: 2, s2: 3, m4: 4, m2: 5, c1: 6, m3: 7, c4: 8, m8: 9, c6: 10, c5: 11, s5: 12, s7: 13, c3: 14, c2: 15, s6: 16,
  m5: 50, m6: 51, m7: 60, s3: 70, s4: 71,
};
const SOC_PILE: Record<string, Pile> = { urgent: "today", review: "this_week", all: "can_wait" };

/** Every item with its pile, most urgent first. */
export function ALL(): Item[] {
  const out: Item[] = [];
  store.mail.forEach((m) => out.push({ key: m.id, type: "mail", o: m, pile: m.pile as Pile, rank: RANK[m.id] ?? 99 }));
  store.soc.forEach((s, i) =>
    out.push({ key: s.id, type: "soc", o: s, pile: s.live?.done ? "done" : SOC_PILE[s.tab] ?? "this_week", rank: RANK[s.id] ?? (s.tab === "urgent" ? 2 : s.tab === "review" ? 30 : 70) + i / 100 }),
  );
  store.claims.forEach((c, i) =>
    out.push({
      key: c.id,
      type: "claim",
      o: c,
      pile: isClosed(c) ? "done" : c.n() >= (c.live ? 3 : 5) ? "this_week" : "can_wait",
      rank: RANK[c.id] ?? 20 - Math.min(c.n(), 15) + i / 100,
    }),
  );
  const w = store.warn;
  if (w && w.signals.length) out.push({ key: "warn", type: "warn", o: w, pile: w.critical > 0 ? "today" : "this_week", rank: 3.5 });
  return out.sort((a, b) => a.rank - b.rank);
}
export const IT = (k: string | null) => ALL().find((i) => i.key === k);
export const M = (id: string) => store.mail.find((m) => m.id === id)!;
export { PAGE, TODAY };

const CONF: Record<string, [string, string]> = { low: ["nízká", "low"], medium: ["střední", "medium"], high: ["vysoká", "high"] };

/** Everything that depends on the current state and language. */
export function model(S: State, lang: Lang) {
  const L = (cs: string, en: string) => (lang === "cs" ? cs : en);
  // the sample letters cite the sample facts (F1–F17), also when Facebook runs on the backend's fact pack
  const F = (id: string) => store.facts.find((f) => f.id === id) || S.newFacts.find((f) => f.id === id) || FACTS.find((f) => f.id === id);
  const conf = (c: string) => (CONF[c] ? L(CONF[c][0], CONF[c][1]) : c);
  const isDone = (it: Item) => it.pile === "done" || !!S.done[it.key];

  // ---------- number check (like POST /facts/check-draft) ----------
  function nums(t: string) {
    t = t
      .replace(/https?:\/\/\S+|stonarov\.cz\/\S+/g, "")
      .replace(/\[\d+\]/g, "")
      .replace(/§\s*\d+[a-z]?/g, "")
      .replace(/\d+\/\d+(\/\d+)?/g, "");
    return (t.match(/\d+(?:[  ]\d{3})*(?:,\d+)?/g) || []).map((x) => x.replace(/[  ]/g, ""));
  }
  function unsupported(draft: string, fids: string[]) {
    const ok = new Set(fids.flatMap((id) => nums(F(id)?.x ?? "")));
    return [...new Set(nums(draft).filter((n) => !ok.has(n)))];
  }

  // ---------- drafts ----------
  const mailFids = (m: Mail) => m.dfids || (m.qs || []).map((q) => q.fid).filter((x): x is string => !!x);
  function mailDraft(m: Mail): string {
    if (S.txt[m.id] != null) return S.txt[m.id];
    if (m.draft) return m.draft;
    if (!m.qs) return "";
    const fids = mailFids(m);
    const lines = m.qs.map((q) => {
      let a: string;
      if (q.fid) a = q.a + " [" + (fids.indexOf(q.fid) + 1) + "]";
      else if (q.f === "uncertain")
        a = "Prosíme o upřesnění, jaké výdaje máte na mysli (období, druh výdajů). Lhůta pro vyřízení této části běží až od upřesnění.";
      else if (m.id === "m8") a = "Údaj připravuje účetní městyse, zašleme jej v zákonné lhůtě.";
      else a = (S.man[m.id + "." + q.n] || "").trim() || "[doplňte odpověď]";
      return q.n + ") " + q.t + "\n" + a;
    });
    return "Dobrý den,\nk Vaší žádosti č. " + m.ref + " ze dne " + m.recv + " sdělujeme:\n\n" + lines.join("\n\n") + "\n\nS pozdravem\nÚřad městyse Stonařov";
  }
  const claimFids = (c: Claim) => (c.missing && !c.live ? S.newFacts.filter((f) => f.claim === c.id).map((f) => f.id) : c.fids);
  function claimDraft(c: Claim): string {
    if (S.txt[c.id] != null) return S.txt[c.id];
    if (c.live) return c.live.draft?.text ?? "";
    if (c.missing) {
      const f = S.newFacts.find((x) => x.claim === c.id);
      return f ? "Dobrý den, " + f.x.charAt(0).toLowerCase() + f.x.slice(1).replace(/\.$/, "") + " [1]. Městys Stonařov" : "";
    }
    if (c.edited && S.ed[c.id]) return c.edited;
    return c.d[S.tone[c.id] || "neutral"] || c.d.neutral || "";
  }
  /** Live draft edited here but not yet checked by the backend. */
  const unsaved = (c: Claim) => !!c.live?.draft && S.txt[c.id] != null && S.txt[c.id] !== c.live.draft.text;
  function blockedClaim(c: Claim) {
    if (c.live) {
      const d = c.live.draft;
      if (!d || unsaved(c)) return [];
      return d.number_check_passed && d.status !== "blocked" ? [] : d.blocked_numbers.length ? d.blocked_numbers : ["?"];
    }
    const d = claimDraft(c);
    return d ? unsupported(d, claimFids(c)) : [];
  }
  function blockedNums(it: Item): string[] | null {
    if (it.type === "claim") {
      const b = blockedClaim(it.o as Claim);
      return b.length ? b : null;
    }
    if (it.type === "mail") {
      const m = it.o as Mail;
      if (m.nocheck) return null;
      if (m.dfids && S.txt[m.id] == null) {
        const b = unsupported(mailDraft(m), mailFids(m));
        return b.length ? b : null;
      }
      if (S.txt[m.id] != null) {
        const t = S.txt[m.id];
        delete S.txt[m.id];
        const base = new Set([...nums(mailDraft(m)), ...mailFids(m).flatMap((id) => nums(F(id)?.x ?? ""))]);
        S.txt[m.id] = t;
        const b = [...new Set(nums(t).filter((n) => !base.has(n)))];
        return b.length ? b : null;
      }
    }
    return null;
  }

  // ---------- queue ----------
  const left15 = (m: Mail) => (m.daysLeft != null ? m.daysLeft : m.due ? 15 - (m.el || 0) : null);
  /** pill tones: red | amb | grn | acc | "" ; the first pill is the one a row shows */
  type Meta = { ic: string; icn: string; title: string; from: string; time: string; why: string; pills: [string, string][]; min: number };
  function meta(it: Item): Meta {
    if (it.type === "mail") {
      const o = it.o as Mail;
      const p: [string, string][] = [];
      const l = left15(o);
      const threat = (o.live?.triggerSpans || []).some((s) => s.label === "threat" || s.label === "family");
      if (threat) p.push([L("výhrůžka – neodpovídejte", "threat – do not reply"), "red"]);
      if (o.live?.blockedReason) p.push([L("odpověď zablokována", "reply blocked"), "red"]);
      if (o.ind && o.ind.length && o.w11left === 0) p.push([L("§ 11a končí dnes", "§ 11a ends today"), "red"]);
      else if (o.ind && (o.w11left ?? 0) > 0) p.push([L("§ 11a za " + o.w11left + " dny", "§ 11a in " + o.w11left + " days"), "amb"]);
      if (l != null) p.push([L("lhůta " + l + " dní", "due in " + l + " days"), l <= 3 ? "red" : l <= 6 ? "amb" : ""]);
      if (o.src === "paper" && !S.dlOk[o.id]) p.push([L("potvrdit lhůtu", "confirm deadline"), "amb"]);
      if (o.live?.severity === "high") p.push([L("vysoká naléhavost", "high urgency"), "red"]);
      else if (o.live?.severity === "medium") p.push([L("střední naléhavost", "medium urgency"), "amb"]);
      const eid = o.live?.emailId;
      const dupN = eid && store.duplicates?.groups.find((g) => g.emails.some((e) => e.id === eid))?.count;
      if (dupN && dupN > 1) p.push([L("opakování " + dupN + "×", "repeat " + dupN + "×"), "amb"]);
      const catLabel = CATS[o.cat] ? L(CATS[o.cat][0], CATS[o.cat][1]) : o.cat;
      p.push([catLabel, o.cat === "info_request" ? "acc" : ""]);
      const ic = threat ? "alert" : o.ind && o.ind.length ? "law" : "mail";
      return {
        ic,
        icn: ic,
        title: o.subj,
        from: "E-mail · " + o.from,
        time: o.recv,
        why: L(o.why[0], o.why[1]),
        pills: p,
        min: o.cat === "info_request" ? 40 : o.cat === "follow_up" ? 10 : o.cat === "spam" ? 1 : 3,
      };
    }
    if (it.type === "soc") {
      const o = it.o as Soc;
      const c = SCAT[o.cat] || ["Napodobenina stránky", "Lookalike page", "red"];
      const red = o.cat === "threat" || o.cat === "private_info";
      return {
        ic: red ? "alert" : "fb",
        icn: red ? "alert" : "fb",
        title: o.kind === "page" ? o.who : "„" + o.x.slice(0, 70) + (o.x.length > 70 ? "…" : "") + "“",
        from: L("Sociální útok", "Social media attack") + " · " + o.who,
        time: o.time,
        why: o.why,
        pills: [[L(c[0], c[1]), red ? "red" : c[2] === "yellow" ? "amb" : ""]],
        min: red ? 8 : 3,
      };
    }
    if (it.type === "warn") {
      const o = it.o as EarlyThreats;
      return {
        ic: "shield",
        icn: o.critical ? "alert" : "law",
        title: L("Včasné varování – sociální útok", "Early warning – social media attack"),
        from: L("Sociální útok", "Social media attack") + " · " + o.town_name,
        time: "",
        why: o.headline,
        pills: [
          ...(o.critical ? ([[L(o.critical + " vážné", o.critical + " critical"), "red"]] as [string, string][]) : []),
          ...(o.rising ? ([[L(o.rising + " sílí", o.rising + " rising"), "amb"]] as [string, string][]) : []),
        ],
        min: 15,
      };
    }
    const o = it.o as Claim;
    const n = o.n();
    const blocked = blockedClaim(o).length > 0;
    return {
      ic: "claim",
      icn: "claim",
      title: o.title,
      from: L("Sociální útok", "Social media attack") + " · " + commentsLabel(n, lang),
      time: "",
      why: o.missing
        ? o.live
          ? L("Chybí odpověď z faktů – AI ji zatím nepřipravila.", "No fact-based reply yet.")
          : L("Chybí fakt – AI nemá z čeho odpovědět.", "Fact missing – nothing to answer from.")
        : o.fair
          ? L("Zčásti pravdivé – odpověď to přizná.", "Partly true – the reply admits it.")
          : blocked
            ? L("Návrh obsahuje číslo, které není ve faktech.", "The draft has a number that is in no fact.")
            : L("Jedna odpověď z faktů pro všechny komentáře.", "One fact-based reply for all comments."),
      pills: [
        ...(blocked ? ([[L("zablokováno", "blocked"), "red"]] as [string, string][]) : []),
        ...(o.missing ? ([o.live ? [L("chybí odpověď", "no reply yet"), "amb"] : [L("chybí fakt", "fact missing"), "amb"]] as [string, string][]) : []),
        ...(o.fair ? ([[L("zčásti pravda", "partly true"), "amb"]] as [string, string][]) : []),
        [commentsLabel(n, lang), "vio"],
      ],
      min: Math.min(60, n * 4),
    };
  }
  // ---------- tabs and severity (wireframe v4.1) ----------
  const isThreatMail = (m: Mail) => (m.live?.triggerSpans || []).some((s) => s.label === "threat" || s.label === "family");
  /** Repeated question: the same e-mail sent more than once (GET /inbox/duplicates). Live mail only uses that
   * list – an e-mail answered from published facts is a normal request with a ready reply, so it stays in Doručené. */
  function isDupMail(m: Mail) {
    const eid = m.live?.emailId;
    const g = eid ? store.duplicates?.groups.find((x) => x.emails.some((e) => e.id === eid)) : undefined;
    if (g && g.count > 1) return true;
    if (m.live) return false;
    return !!m.qs?.length && m.qs.every((q) => q.f === "already_answered");
  }
  /** Which tab of 106 / E-maily an open e-mail belongs to. */
  function mailTab(m: Mail): MailTab {
    if (m.cat === "spam") return "spam";
    if (isThreatMail(m)) return "inbox";
    if ((m.ind || []).some((x) => x.side === "for")) return "p11a";
    if (isDupMail(m)) return "dup";
    return "inbox";
  }
  /** Which tab of Sociální sítě an item belongs to: pages and early warnings are risks, the rest are comments. */
  function fbTab(it: Item): FbTab {
    if (it.type === "warn") return "risk";
    if (it.type === "soc" && (it.o as Soc).kind === "page") return "risk";
    return "com";
  }
  const isUrgentSoc = (it: Item) => it.type === "soc" && ((it.o as Soc).cat === "threat" || (it.o as Soc).cat === "private_info");
  /** Severity tag and the one-line reason shown on every row. */
  function sev(it: Item): { k: Sev; msg: string } {
    const m = meta(it);
    const fromPills = (): Sev => (m.pills.some((p) => p[1] === "red") ? "high" : m.pills.some((p) => p[1] === "amb") ? "mid" : "low");
    if (it.type === "mail") {
      const o = it.o as Mail;
      const s = o.live?.severity;
      const k: Sev = s === "high" ? "high" : s === "medium" ? "mid" : s === "low" ? "low" : fromPills();
      return { k, msg: o.live?.severityReason || m.why };
    }
    if (it.type === "soc") {
      const c = (it.o as Soc).cat;
      return { k: c === "threat" || c === "private_info" ? "high" : c === "personal_insult" || c === "lookalike" ? "mid" : "low", msg: m.why };
    }
    if (it.type === "warn") {
      const w = it.o as EarlyThreats;
      return { k: w.critical ? "high" : w.rising ? "mid" : "low", msg: m.why };
    }
    const c = it.o as Claim;
    return { k: m.pills.some((p) => p[1] === "red") ? "high" : c.n() >= 10 ? "mid" : fromPills(), msg: m.why };
  }
  const bySev = (l: Item[]) => [...l].sort((a, b) => SEV_ORD[sev(a).k] - SEV_ORD[sev(b).k] || a.rank - b.rank);
  /** Every item of one tab, before the severity filter. */
  function tabItems(view: View, tab: string, pile?: Pile): Item[] {
    const all = ALL();
    if (view === "done") return all.filter((i) => isDone(i) && i.type !== "warn");
    if (view === "mail") {
      if (tab === "sent") return all.filter((i) => i.type === "mail" && isDone(i));
      return bySev(all.filter((i) => i.type === "mail" && !isDone(i) && (!pile || i.pile === pile) && mailTab(i.o as Mail) === tab));
    }
    if (view === "fb") return bySev(all.filter((i) => i.type !== "mail" && !isDone(i) && (!pile || i.pile === pile) && fbTab(i) === tab));
    return [];
  }
  const curTab = (view: View) => (view === "mail" ? S.filter.mail : view === "fb" ? S.filter.fbt : "");
  /** The rows the open tab shows, after the severity filter. */
  function listFor(view: View, pile?: Pile): Item[] {
    const l = tabItems(view, curTab(view), pile);
    if (view === "done" || (view === "mail" && S.filter.mail === "sent") || !S.filter.sev || S.filter.sev === "all") return l;
    return l.filter((i) => sev(i).k === S.filter.sev);
  }
  /** Rows in the order the list shows them (for J/K and "next"). */
  function visible(view: View): Item[] {
    return listFor(view);
  }
  function counts() {
    const open = ALL().filter((i) => !isDone(i));
    const mail = open.filter((i) => i.type === "mail");
    const fb = open.filter((i) => i.type !== "mail");
    const mailThreats = mail.filter((i) => isThreatMail(i.o as Mail)).length;
    const socUrgent = fb.filter(isUrgentSoc).length;
    return {
      mail: mail.length,
      fb: fb.length,
      mailThreats,
      socUrgent,
      urgent: mailThreats + socUrgent,
      done: ALL().filter((i) => isDone(i) && i.type !== "warn").length,
      facts: store.facts.length + S.newFacts.length,
    };
  }
  function locks(it: Item): string[] {
    const r: string[] = [];
    if (it.type === "mail") {
      const o = it.o as Mail;
      const threat = (o.live?.triggerSpans || []).some((s) => s.label === "threat" || s.label === "family");
      if (threat) r.push(L("Na výhrůžku se neodpovídá. Stáhněte záznam pro policii.", "Do not reply to a threat. Download the evidence for the police."));
      if (o.live?.blockedReason) r.push(o.live.blockedReason);
      if (o.src === "paper" && !S.dlOk[o.id]) r.push(L("Potvrďte datum doručení dopisu.", "Confirm the letter's delivery date."));
      const needs11a = (o.ind || []).some((x) => x.side === "for" && (o.live?.indicatorStatus?.[x.id] || "suggested") !== "rejected");
      // live § 11a: the three ready letters are shown in the card itself, nothing here to unlock
      if (needs11a && !S.d11[o.id] && !o.live) r.push(L("Nejdřív rozhodněte o § 11a.", "Decide on § 11a first."));
      if (S.d11[o.id] === "start" && o.live && !(S.man[o.id + ".refuse"] || "").trim())
        r.push(L("K odmítnutí je potřeba poznámka.", "A note is required for a refusal."));
      (o.qs || []).forEach((q) => {
        // live drafts already cover open questions; only the sample m8 skips the fill-in lock
        if (q.f === "outstanding" && !q.fid && !o.live && o.id !== "m8" && !(S.man[o.id + "." + q.n] || "").trim())
          r.push(L("Doplňte odpověď na otázku " + q.n + ".", "Fill in the answer to question " + q.n + "."));
      });
    }
    if (it.type === "claim") {
      const o = it.o as Claim;
      if (o.live && !o.live.draft) r.push(L("Nejdřív nechte AI připravit odpověď.", "Let the AI prepare a reply first."));
      else if (!o.live && o.missing && !S.newFacts.some((f) => f.claim === o.id)) r.push(L("Nejdřív doplňte a zveřejněte fakt.", "Add and publish the fact first."));
    }
    return r;
  }
  function primary(it: Item): [string, string] | null {
    if (isDone(it)) return null;
    if (it.type === "mail") {
      const o = it.o as Mail;
      const threat = (o.live?.triggerSpans || []).some((s) => s.label === "threat" || s.label === "family");
      if (threat) return null;
      if (o.live?.blockedReason) return null;
      if (o.cat === "spam") return [L("Přesunout do spamu", "Move to spam"), "email"];
      if (o.cat === "other") return [L("Označit jako vyřízené", "Mark as handled"), "email"];
      if (S.d11[o.id] === "start") {
        if (o.live && !(S.man[o.id + ".refuse"] || "").trim()) return null;
        return [L("Schválit návrh rozhodnutí", "Approve the draft decision"), "decision"];
      }
      if (o.id === "m8") return [L("Odeslat odpověď a žádost o upřesnění", "Send reply and request clarification"), "email"];
      if (o.live && !o.live.approvalId && !o.draft) return null;
      return [L("Schválit a odeslat", "Approve and send"), "email"];
    }
    if (it.type === "warn") return [L("Připravit spisy důkazů", "Prepare evidence files"), "proof"];
    if (it.type === "soc") {
      const o = it.o as Soc;
      if (o.cat === "criticism" || o.cat === "rude_political" || !o.acts.length) return [L("Ponechat, označit jako přečtené", "Keep it, mark as read"), "fb"];
      if (o.kind === "page") return [L("Uložit důkaz a nahlásit stránku", "Save proof and report page"), "fb"];
      if (o.acts.includes("hide")) return [o.cat === "spam" ? L("Skrýt spam", "Hide spam") : L("Skrýt a uložit důkaz", "Hide and save proof"), "hide"];
      return [L("Uložit do spisu důkazů", "Save to proof file"), "fb"];
    }
    const o = it.o as Claim;
    return [L("Schválit jednou · odpovědět na ", "Approve once · reply to ") + commentsLabel(o.n(), lang), "bulk"];
  }

  return {
    L, F, conf, isDone, nums, unsupported, mailFids, mailDraft, claimFids, claimDraft, unsaved, blockedClaim, blockedNums, left15, meta,
    listFor, visible, counts, locks, primary, sev, mailTab, fbTab, tabItems, isThreatMail, isUrgentSoc,
  };
}
export type Model = ReturnType<typeof model>;

export function hash(k: string) {
  let h = 0;
  for (const ch of k + "stonarov") h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return (h.toString(16) + "a3f9c2e1b7d4").slice(0, 12) + "…";
}
export const nowT = () => {
  const d = new Date();
  return `${d.getDate()}. ${d.getMonth() + 1}. ` + String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
};
export const esc = (t: string) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
export const fmt = (n: string) => (/^\d{4,}$/.test(n) && n.length > 4 ? n.replace(/\B(?=(\d{3})+(?!\d))/g, " ") : n);
export function markNums(draft: string, bad: string[]) {
  let h = esc(draft);
  bad.forEach((n) => {
    if (!/\d/.test(n)) return;
    const re = new RegExp(n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/(\d)(?=(\d{3})+$)/g, "$1[ \\u00a0]?"), "g");
    h = h.replace(re, (m) => `<mark>${m}</mark>`);
  });
  return h;
}
export function hm(min: number) {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return (h ? h + " h " : "") + m + " min";
}
export function kc(n: number, d = 0) {
  return n.toLocaleString("cs-CZ", { minimumFractionDigits: d, maximumFractionDigits: d }) + " Kč";
}
