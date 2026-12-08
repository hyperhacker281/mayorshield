// MayorDesk – wireframe D38 layout ("Linear / Superhuman"), decluttered:
// four places in the sidebar (Dnes · Hotovo · Fakta · Nastavení), one list with Vše / Pošta / Facebook,
// piles Tento týden and Může počkat folded away, and one decision per card in the open item.
// Mail: sample letters, or inbox / Act 106 when LIVE_MAIL. Facebook: sample or social backend when LIVE.
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { useI18n } from "../i18n";
import * as inbox from "../services/inboxLive";
import * as api from "../services/socialLive";
import { COV, FIND, SCAT, W } from "./data";
import Ico from "./icons";
import { ShieldFrame } from "./Shield";
import { applied, facebookOpenUrl, isDemoFacebookUrl, LIVE, loadLive, when } from "./live";
import { DUP_MAIL_COUNT, DUP_STACKS } from "./dupDemo";
import { LIVE_MAIL, loadMailLive } from "./mailLive";
import { commentsLabel } from "./plural";
import {
  AI_ITEM,
  ALL,
  IT,
  M,
  PAGE,
  RATE,
  TODAY,
  UNDO,
  esc,
  fmt,
  hash,
  hm,
  initialState,
  kc,
  markNums,
  model,
  nowT,
  store,
  type Item,
  type FbTab,
  LIST_VIEWS,
  MAIL_TABS,
  type Model,
  type Sev,
  type State,
  type View,
} from "./model";
import type { Claim, Fact, Mail, Soc } from "./types";
import "./v2.css";

function errText(e: unknown, fallback: string): string {
  const ax = e as { response?: { data?: { detail?: unknown } }; message?: string };
  const d = ax?.response?.data?.detail;
  if (typeof d === "string") return d;
  if (Array.isArray(d)) return d.map((x) => (x as { msg?: string }).msg ?? "").join("; ");
  return ax?.message || fallback;
}

/** Keep the first copy of each fact; office/social APIs reuse titles with different ids. */
function mergeFactsByTitle(primary: Fact[], extra: Fact[]): Fact[] {
  const out = [...primary];
  const ids = new Set(primary.map((f) => f.id));
  const titles = new Set(primary.map((f) => f.t.trim().toLowerCase()));
  for (const f of extra) {
    const title = f.t.trim().toLowerCase();
    if (ids.has(f.id) || titles.has(title)) continue;
    ids.add(f.id);
    titles.add(title);
    out.push(f);
  }
  return out.map((f, i) => ({ ...f, n: i + 1 }));
}

export default function V2App() {
  const { lang, setLang } = useI18n();
  const S = useRef<State>(initialState()).current;
  const [, setTick] = useState(0);
  const render = () => setTick((t) => t + 1);
  const root = useRef<HTMLDivElement>(null);
  const md = model(S, lang);
  const { L } = md;

  // ---------- live data (Facebook + Act 106 Pošta) ----------
  async function reload() {
    if (!LIVE && !LIVE_MAIL) return;
    try {
      const [soc, mail] = await Promise.all([LIVE ? loadLive() : Promise.resolve(null), LIVE_MAIL ? loadMailLive() : Promise.resolve(null)]);
      if (soc) Object.assign(store, soc);
      if (mail) {
        store.mail = mail.mail;
        store.mailbox = mail.mailbox;
        store.inboxSummary = mail.inboxSummary;
        store.duplicates = mail.duplicates;
        // Social pack + Act 106 /facts are the same Stonařov set with different UUIDs.
        // Dedupe by title so the Facts page does not show 67×2 = 134 rows.
        if (!LIVE) store.facts = mail.officeFacts;
        else store.facts = mergeFactsByTitle(store.facts, mail.officeFacts);
        if (store.ver === 0) {
          const n = mail.mail.filter((m) => m.pile !== "done").length;
          S.log.unshift([nowT(), "Systém", L("Pošta načtena: " + n + " e-mailů", "Mail loaded: " + n + " emails")]);
        }
      }
      store.status = null;
      store.apiOk = true;
    } catch (e) {
      store.status = errText(e, L("Server neodpovídá.", "The server does not answer."));
      store.apiOk = await api.health();
    }
    store.ver++;
    render();
  }
  const reloadRef = useRef(reload);
  reloadRef.current = reload;
  // backend sentences follow Accept-Language, so load again after the CS/EN switch
  useEffect(() => {
    reloadRef.current();
  }, [lang]);
  // After HMR / partial loads, backfill duplicates without waiting for a full reload.
  const dupsTried = useRef(false);
  useEffect(() => {
    if (!LIVE_MAIL || store.duplicates || dupsTried.current || store.status === "loading") return;
    dupsTried.current = true;
    void inbox
      .listDuplicates()
      .then((d) => {
        if (!d) return;
        store.duplicates = d;
        store.ver++;
        render();
      })
      .catch(() => undefined);
  });
  // server health every 8 s; a server that comes back reloads the data
  useEffect(() => {
    if (!LIVE && !LIVE_MAIL) return;
    const iv = window.setInterval(async () => {
      const ok = await api.health();
      if (ok === store.apiOk) return;
      store.apiOk = ok;
      if (ok && store.status) void reloadRef.current();
      else render();
    }, 8000);
    return () => window.clearInterval(iv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---------- actions ----------
  const who = () => (S.role === "mayor" ? L("Starostka", "Mayor") : L("Úřednice", "Clerk"));
  const log = (t: string) => S.log.unshift([nowT(), who(), t]);

  function toast(label: string, sub: string, secs: number, onCommit?: () => void | Promise<string | void>, onUndo?: () => void) {
    const id = ++S.tseq;
    S.toasts.push({ id, label, sub, secs, t0: Date.now(), onCommit, onUndo });
    // at most 3 on screen: drop finished ones first; a still-pending one is never dropped,
    // its undo window just ends now (the next tick sends it)
    while (S.toasts.length > 3) {
      const old = S.toasts.find((x) => x.committed && !x.err) ?? S.toasts.find((x) => x.committed);
      if (old) {
        S.toasts = S.toasts.filter((x) => x !== old);
        continue;
      }
      S.toasts[0].t0 = 0;
      break;
    }
  }
  /** A plain message toast (no undo), e.g. the result of loading comments. */
  function note(label: string, sub: string) {
    const id = ++S.tseq;
    S.toasts.push({ id, label, sub, secs: 0, t0: Date.now(), committed: true, tc: Date.now() + 3500, info: true });
    render();
  }
  function fail(label: string, e: unknown) {
    const id = ++S.tseq;
    S.toasts.push({ id, label, sub: errText(e, L("Nepodařilo se.", "It failed.")), secs: 0, t0: Date.now(), committed: true, tc: Date.now() + 4000, err: true });
    render();
  }
  // toasts tick: run the action after the undo window, then fade out
  useEffect(() => {
    const iv = setInterval(() => {
      if (!S.toasts.length) return;
      const t = Date.now();
      S.toasts.forEach((x) => {
        if (!x.committed && t - x.t0 >= x.secs * 1000) {
          x.committed = true;
          x.tc = t;
          const r = x.onCommit?.();
          if (r && typeof (r as Promise<unknown>).then === "function") {
            x.tc = t + 60000; // keep it on screen until the server answers
            (r as Promise<string | void>)
              .then((sub) => {
                if (sub) x.sub = sub;
                x.tc = Date.now();
                reloadRef.current();
              })
              .catch((e) => {
                x.err = true;
                x.sub = errText(e, L("Nepodařilo se – položka je zpět v seznamu.", "It failed – the item is back in the list."));
                x.tc = Date.now() + 4000;
                x.onUndo?.();
                reloadRef.current();
              });
          }
        }
      });
      S.toasts = S.toasts.filter((x) => !(x.committed && t - (x.tc ?? 0) > 2500));
      render();
    }, 200);
    return () => clearInterval(iv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function next(fromKey: string) {
    const l = md.visible(S.view);
    const i = l.findIndex((x) => x.key === fromKey);
    const n = l.slice(i + 1).find((x) => x.key !== fromKey) || l.slice(0, Math.max(0, i)).reverse()[0];
    S.sel = n ? n.key : null;
  }
  function credit(it: Item, sign = 1) {
    S.minutes += sign * md.meta(it).min;
    S.aiItems += sign;
    if (sign > 0) S.bump = true;
  }
  function publishFact(t: string, x: string, src: "mail" | "fb", claim?: string) {
    const n = store.facts.length + S.newFacts.length + 1;
    const f: Fact = { id: "F" + n, n, t, x, u: "fakta/f" + n, from: TODAY, v: 1, used: (src === "mail" ? [1, 0] : [0, 1]) as [number, number], isNew: true, claim };
    S.newFacts.push(f);
    log(L("Zveřejněn nový fakt č. ", "Published new fact no. ") + n + " – " + t);
    flyFact(t);
    if (LIVE_MAIL && src === "mail") {
      void inbox
        .createFact({ title: t, text: x, source: "MayorDesk", checked_by: who() })
        .then((saved) => {
          f.id = saved.id;
          f.n = saved.number;
          f.url = saved.source_url;
          f.source = saved.source;
          render();
        })
        .catch((e) => fail(L("Fakt se nepodařilo uložit", "The fact could not be saved"), e));
    }
    return f;
  }
  function flyFact(t: string) {
    const r = root.current;
    if (!r) return;
    const src = r.querySelector(".btn.pri") || r.querySelector(".toast") || r;
    const dst = r.querySelector('[data-nav="facts"]');
    if (!dst) return;
    const a = src.getBoundingClientRect();
    const b = dst.getBoundingClientRect();
    const el = document.createElement("div");
    el.className = "fly";
    el.textContent = L("Nový fakt: ", "New fact: ") + t.slice(0, 40);
    el.style.left = a.left + "px";
    el.style.top = a.top + "px";
    r.appendChild(el);
    requestAnimationFrame(() => {
      el.style.transform = `translate(${b.left - a.left}px,${b.top - a.top}px) scale(.4)`;
      el.style.opacity = ".2";
    });
    setTimeout(() => {
      el.remove();
      S.pulse = "facts";
      render();
      setTimeout(() => {
        S.pulse = null;
        render();
      }, 2600);
    }, 950);
  }

  /** Saves an edited live draft; the backend checks the numbers again. false = still blocked. */
  async function saveDraft(c: Claim): Promise<boolean> {
    const d = c.live?.draft;
    if (!d || !md.unsaved(c)) return true;
    S.busy[c.id] = true;
    render();
    try {
      const nd = await api.editDraft(d.id, S.txt[c.id]);
      c.live!.draft = nd;
      c.d = { [nd.tone]: nd.text };
      delete S.txt[c.id];
      return nd.number_check_passed && nd.status !== "blocked";
    } catch (e) {
      fail(L("Úpravu se nepodařilo uložit", "The edit was not saved"), e);
      return false;
    } finally {
      S.busy[c.id] = false;
      render();
    }
  }

  /** What really happens on the backend once the undo window is over (null = sample data only). */
  function liveCommit(it: Item, kind: string): (() => Promise<string>) | null {
    if (it.type === "soc") {
      const s = it.o as Soc;
      if (!s.live) return null;
      const id = s.live.commentId;
      const title = L("Komentář: ", "Comment: ") + s.x.slice(0, 60);
      if (kind === "keep")
        return async () => {
          await api.decide(id, "dismiss", undefined, "Ponecháno – přečteno");
          return L("Ponecháno, označeno jako přečtené", "Kept, marked as read");
        };
      if (kind === "hide")
        return async () => {
          const r = await api.hide(id, "Schváleno v MayorDesk");
          let proof = "";
          if (s.cat !== "spam") {
            await api.createProof(title, [id]);
            proof = " · " + L("důkaz uložen", "proof saved");
          }
          return (r.live ? L("Skryto na sociální síti", "Hidden on the social network") : L("Skryto (simulace – sociální síť není připojená)", "Hidden (simulated – social network not connected)")) + proof;
        };
      if (kind === "proof")
        return async () => {
          await api.createProof(title, [id]);
          await api.decide(id, "dismiss", undefined, "Uloženo do spisu důkazů");
          return L("Uloženo do spisu důkazů", "Saved to the proof file");
        };
      if (kind === "escalate")
        return async () => {
          await api.createProof(title, [id]);
          await api.decide(id, "escalate", undefined, "Předáno k řešení");
          return L("Předáno k řešení · důkaz uložen", "Escalated · proof saved");
        };
      if (kind === "dismiss")
        return async () => {
          await api.decide(id, "dismiss");
          return L("Ponecháno", "Kept");
        };
    }
    if (it.type === "claim") {
      const c = it.o as Claim;
      const d = c.live?.draft;
      if (!d) return null;
      if (kind === "dismiss")
        return async () => {
          await api.dismissDraft(d.id);
          return L("Návrh zahozen, bez odpovědi", "Draft dropped, no reply");
        };
      return async () => {
        const r = await api.approveAndApply(d.id);
        if (c.live) applied.set(c.live.groupId, r);
        return (
          L("Odpověď u ", "Reply under ") + commentsLabel(r.applied_count, lang) +
          (r.facebook_live ? "" : L(" (simulace – sociální síť není připojená)", " (simulated – social network not connected)"))
        );
      };
    }
    if (it.type === "warn")
      return async () => {
        const r = await api.earlyThreats(true);
        return L("Připraveno spisů důkazů: " + r.proof_ids.length, "Evidence files prepared: " + r.proof_ids.length);
      };
    if (it.type === "mail") {
      const m = it.o as Mail;
      if (!m.live) return null;
      const eid = m.live.emailId;
      if (kind === "decision")
        return async () => {
          if (m.live!.requestId) await inbox.misuseDecide(m.live!.requestId, "refuse", S.man[m.id + ".refuse"] || undefined);
          return L("Rozhodnutí o odmítnutí schváleno", "Refusal decision approved");
        };
      if (kind === "reject")
        return async () => {
          if (m.live!.approvalId) await inbox.rejectCard(m.live!.approvalId);
          else await inbox.patchEmail(eid, { pile: "done" });
          return L("Návrh zamítnut", "Draft rejected");
        };
      if (m.cat === "spam" || m.cat === "other")
        return async () => {
          await inbox.patchEmail(eid, { pile: "done", ...(m.cat === "spam" ? { category: "spam" } : {}) });
          return m.cat === "spam" ? L("Přesunuto do spamu", "Moved to spam") : L("Označeno jako vyřízené", "Marked as handled");
        };
      // Approve immediately (checkpoint: SCHVÁLENO + 5 s undo via /approvals/{id}/undo).
      return async () => {
        let approvalId = m.live!.approvalId;
        if (!approvalId) {
          const card = await inbox.draftReply(eid);
          approvalId = card.id;
          m.live!.approvalId = card.id;
          m.draft = card.final_text || card.draft;
        }
        const text = S.txt[m.id] ?? m.draft ?? undefined;
        const card = await inbox.approveCard(approvalId, text);
        m.live!.approvalId = card.id;
        return card.status === "approved"
          ? m.live!.sendEnabled
            ? L("Odpověď odeslána e-mailem", "Reply sent by e-mail")
            : L("Schváleno (odesílání e-mailu je vypnuté)", "Approved (e-mail sending is off)")
          : L("Schváleno", "Approved");
      };
    }
    return null;
  }

  /** Marks an item done now, does the real work after the undo window. */
  function closeWithUndo(it: Item, label: string, secs: number, kind: string, logText: string) {
    const key = it.key;
    next(key);
    S.done[key] = true;
    credit(it);
    const commit = liveCommit(it, kind);
    render();
    toast(
      label,
      (LIVE || LIVE_MAIL) && commit ? L("Hotovo · zapsáno do historie", "Done · logged") : L("Hotovo (ukázka) · zapsáno do historie", "Done (demo) · logged"),
      secs,
      () => {
        log(logText);
        return commit ? commit() : undefined;
      },
      () => {
        delete S.done[key];
        credit(it, -1);
        S.sel = key;
      },
    );
  }

  async function approve() {
    const it = IT(S.sel);
    if (!it) return;
    const p = md.primary(it);
    if (!p || md.locks(it).length || md.blockedNums(it) || S.busy[it.key]) return;
    if (it.type === "claim" && (it.o as Claim).live && md.unsaved(it.o as Claim)) {
      if (!(await saveDraft(it.o as Claim))) return; // the number check failed: stay on the item
    }
    const key = it.key;
    const label = p[0];
    const newFacts: { t: string; x: string }[] = [];
    if (it.type === "mail")
      ((it.o as Mail).qs || []).forEach((q) => {
        const k = (it.o as Mail).id + "." + q.n;
        if (!q.fid && q.f === "outstanding" && (S.man[k] || "").trim() && S.mkFact[k] !== false) newFacts.push({ t: q.t.replace(/\?$/, ""), x: S.man[k].trim() });
      });
    next(key);
    S.done[key] = true;
    credit(it);
    const o = it.o;
    const soc = it.type === "soc" ? (o as Soc) : null;
    const kind = soc ? (p[1] === "hide" ? "hide" : soc.cat === "criticism" || soc.cat === "rude_political" || !soc.acts.length ? "keep" : "proof") : "approve";
    const commit = liveCommit(it, kind);
    const desc =
      it.type === "mail"
        ? (o as Mail).cat === "spam"
          ? L("Přesunuto do spamu", "Moved to spam")
          : L("Odpověď pro ", "Reply to ") + (o as Mail).from
        : it.type === "claim"
          ? L("Odpověď na ", "Reply to ") + commentsLabel((o as Claim).n(), lang)
          : label;
    const mailLive = it.type === "mail" ? (o as Mail).live : null;
    const sub =
      it.type === "mail"
        ? commit
          ? L("Schváleno · 5 s na vrácení", "Approved · 5 s to undo")
          : L("Odesláno (ukázka) · zapsáno do historie", "Sent (demo) · logged")
        : commit
          ? L("Hotovo · zapsáno do historie", "Done · logged")
          : L("Zveřejněno (simulace) · zapsáno do historie", "Published (simulated) · logged");
    if (soc && !soc.live && (soc.acts.includes("proof") || soc.acts.includes("hide"))) S.proof.push({ key, t: nowT(), h: hash(key) });
    render();
    const made = newFacts.map((f) => publishFact(f.t, f.x, "mail"));
    // Mail: approve now, undo calls the backend (BACKEND_CHECKPOINT). Other items keep undo-then-commit.
    if (it.type === "mail" && commit) {
      void (async () => {
        try {
          const result = await commit();
          log(label + " – " + (o as Mail).subj);
          toast(
            desc,
            typeof result === "string" ? result : sub,
            UNDO.email,
            undefined,
            () => {
              const aid = (o as Mail).live?.approvalId;
              if (aid) void inbox.undoCard(aid).catch(() => undefined);
              S.newFacts = S.newFacts.filter((f) => !made.includes(f));
              delete S.done[key];
              credit(it, -1);
              S.sel = key;
              void reload();
            },
          );
          render();
        } catch (e) {
          delete S.done[key];
          credit(it, -1);
          S.sel = key;
          fail(L("Schválení se nepodařilo", "Approve failed"), e);
        }
      })();
      return;
    }
    toast(
      desc,
      sub,
      UNDO[p[1]],
      () => {
        log(label + " – " + (it.type === "mail" ? (o as Mail).subj : md.meta(it).title));
        return commit ? commit() : undefined;
      },
      () => {
        S.newFacts = S.newFacts.filter((f) => !made.includes(f));
        delete S.done[key];
        credit(it, -1);
        S.sel = key;
        if (soc) S.proof = S.proof.filter((x) => x.key !== key);
        if (mailLive?.approvalId) void inbox.undoCard(mailLive.approvalId).catch(() => undefined);
      },
    );
  }
  function undoLast(id?: number) {
    const x = id ? S.toasts.find((t) => t.id === id) : [...S.toasts].reverse().find((t) => !t.committed);
    if (!x || x.committed) return;
    x.onUndo?.();
    S.toasts = S.toasts.filter((t) => t !== x);
    log(L("Vráceno: ", "Undone: ") + x.label);
    render();
  }
  function go(view: View, key?: string, tab?: string) {
    if (view !== S.view || tab) S.filter.sev = "all";
    S.view = view;
    if (tab && view === "mail") S.filter.mail = tab;
    if (tab && view === "fb") S.filter.fbt = tab;
    if (tab && view === "done") S.filter.done = tab;
    S.open = !!key;
    S.sel = key ?? null;
    S.pal = false;
    render();
    window.scrollTo({ top: 0 });
  }
  /** Opens an item in place, in the tab it belongs to. */
  function select(key: string) {
    const it = IT(key);
    if (!it) return;
    if (it.type === "mail" && md.isDone(it) && !(S.view === "done" && S.filter.done === "items")) {
      S.view = "mail";
      S.filter.mail = "sent";
    } else if (md.isDone(it)) {
      if (S.view !== "done" && !(S.view === "mail" && S.filter.mail === "sent")) {
        S.view = "done";
        S.filter.done = "items";
      }
    } else if (it.type === "mail") {
      S.view = "mail";
      S.filter.mail = md.mailTab(it.o as Mail);
    } else {
      S.view = "fb";
      S.filter.fbt = md.fbTab(it);
    }
    if (!md.listFor(S.view).some((x) => x.key === key)) S.filter.sev = "all";
    S.sel = key;
    S.open = true;
    S.pal = false;
    render();
  }
  /** A row header click: open the item, or fold it when it is already open. */
  function toggle(key: string) {
    if (S.sel === key && S.open) {
      S.open = false;
      render();
      return;
    }
    select(key);
  }
  async function toggleEdit() {
    const k = S.sel;
    if (!k) return;
    if (S.edit[k]) {
      S.edit[k] = false;
      const it = IT(k);
      if (it?.type === "claim" && (it.o as Claim).live) await saveDraft(it.o as Claim);
    } else {
      S.edit[k] = true;
      S.typed[k] = true;
    }
    render();
    if (S.edit[k]) setTimeout(() => root.current?.querySelector<HTMLTextAreaElement>("textarea.ed")?.focus(), 0);
  }

  // ---------- search ----------
  type PalRes = { g: string; t: string; s: string; run: () => void };
  function palResults(): PalRes[] {
    const q = S.palQ.toLowerCase().trim();
    const its = ALL()
      .filter((i) => i.type !== "warn" && (!q || (md.meta(i).title + " " + md.meta(i).from + " " + md.meta(i).why).toLowerCase().includes(q)))
      .slice(0, 6)
      .map((i) => ({ g: L("Pošta a sociální útok", "Mail and social media attack"), t: md.meta(i).title, s: md.meta(i).from, run: () => select(i.key) }));
    const fs = [...S.newFacts, ...store.facts]
      .filter((f) => !q || (f.t + " " + f.x).toLowerCase().includes(q))
      .slice(0, 6)
      .map((f) => ({
        g: L("Fakta", "Facts"),
        t: L("Fakt ", "Fact ") + f.n + " · " + f.t,
        s: f.x.slice(0, 90) + "…",
        run: () => {
          S.fq = f.t;
          go("facts");
        },
      }));
    return [...its, ...fs];
  }

  // ---------- keyboard: Ctrl K search · J/K move · A approve · E edit · U undo ----------
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => undefined);
  keyRef.current = (e: KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      S.pal = !S.pal;
      S.palQ = "";
      S.palI = 0;
      render();
      return;
    }
    if (S.pal) {
      const r = palResults();
      if (e.key === "Escape") S.pal = false;
      else if (e.key === "ArrowDown") {
        e.preventDefault();
        S.palI = Math.min(r.length - 1, S.palI + 1);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        S.palI = Math.max(0, S.palI - 1);
      } else if (e.key === "Enter") r[S.palI]?.run();
      render();
      return;
    }
    const tg = e.target as HTMLElement;
    if (/INPUT|TEXTAREA|SELECT/.test(tg.tagName) || e.ctrlKey || e.metaKey || e.altKey) return;
    const l = LIST_VIEWS.includes(S.view) || (S.view === "done" && S.filter.done === "items") ? md.visible(S.view) : [];
    const i = l.findIndex((x) => x.key === S.sel);
    if (e.key === "j" || e.key === "ArrowDown") {
      if (l[i + 1]) {
        S.sel = l[i + 1].key;
        render();
      }
      e.preventDefault();
    } else if (e.key === "k" || e.key === "ArrowUp") {
      if (l[i - 1]) {
        S.sel = l[i - 1].key;
        render();
      }
      e.preventDefault();
    } else if (e.key === "a") void approve();
    else if (e.key === "e") {
      if (root.current?.querySelector('[data-act="edit"]')) void toggleEdit();
    } else if (e.key === "u") undoLast();
  };
  useEffect(() => {
    const h = (e: KeyboardEvent) => keyRef.current(e);
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  const c = md.counts();
  const ctx: Ctx = { S, md, render, approve, toggleEdit, select, toggle, go, log, publishFact, undoLast, reload, closeWithUndo, fail, note, toast, saveDraft, setLang, lang };

  return (
    <div ref={root} className={`md2 ${S.big ? "big" : ""}`} lang={lang}>
      <div className="app">
        <header className="topbar">
          <div className="topin">
            <div className="crest">
              <svg width="30" height="35" viewBox="0 0 38 44" aria-hidden="true">
                <path d="M3 3h32v18c0 11-8 18-16 21C11 39 3 32 3 21z" fill="var(--accs)" stroke="var(--acc)" strokeWidth="2" />
                <path d="M12 30l7-16 7 16" fill="none" stroke="var(--acc)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <div>
                <b>Městys Stonařov</b>
                <small>MayorDesk</small>
              </div>
            </div>
            <nav className="navs" aria-label={L("Hlavní menu", "Main menu")}>
              <Nav ctx={ctx} v="dash" i="today" t={["Přehled", "Dashboard"]} />
              <Nav ctx={ctx} v="mail" i="mail" t={["106 / E-maily", "106 / E-mails"]} n={c.mail} tone={c.mailThreats ? "hot" : c.mail ? "attn" : ""} />
              <Nav ctx={ctx} v="fb" i="fb" t={["Sociální sítě", "Social media"]} n={c.fb} tone={c.socUrgent ? "hot" : c.fb ? "attn" : ""} />
              <Nav ctx={ctx} v="shield" i="shield" t={["Strážce", "Shield"]} />
              <Nav ctx={ctx} v="facts" i="facts" t={["Fakta", "Facts"]} n={c.facts} />
            </nav>
            <span className="sp" />
            <button
              type="button"
              className="kbar"
              aria-keyshortcuts="Control+K"
              title={L("Hledat (Ctrl K)", "Search (Ctrl K)")}
              onClick={() => {
                S.pal = true;
                S.palQ = "";
                S.palI = 0;
                render();
              }}
            >
              <Ico n="search" s={16} />
              <span>{L("Hledat…", "Search…")}</span>
            </button>
            <Nav ctx={ctx} v="done" i="check" t={["Hotovo", "Done"]} n={c.done} />
            <Nav ctx={ctx} v="settings" i="settings" t={["Nastavení", "Settings"]} />
            <div className="lang" role="group" aria-label={L("Jazyk", "Language")} translate="no">
              {(["en", "cs"] as const).map((x) => (
                <button key={x} type="button" className={lang === x ? "on" : ""} aria-pressed={lang === x} onClick={() => setLang(x)}>
                  {x.toUpperCase()}
                </button>
              ))}
            </div>
          </div>
        </header>
        <main className="main">
          <Body ctx={ctx} />
        </main>
      </div>
      <Toasts ctx={ctx} />
      {S.pal ? <Palette ctx={ctx} results={palResults()} /> : null}
    </div>
  );
}

// =============================================================================================

type Ctx = {
  S: State;
  md: Model;
  render: () => void;
  approve: () => Promise<void>;
  toggleEdit: () => Promise<void>;
  select: (key: string) => void;
  toggle: (key: string) => void;
  go: (view: View, key?: string, tab?: string) => void;
  log: (t: string) => void;
  publishFact: (t: string, x: string, src: "mail" | "fb", claim?: string) => unknown;
  undoLast: (id?: number) => void;
  reload: () => Promise<void>;
  closeWithUndo: (it: Item, label: string, secs: number, kind: string, logText: string) => void;
  fail: (label: string, e: unknown) => void;
  note: (label: string, sub: string) => void;
  toast: (label: string, sub: string, secs: number, onCommit?: () => void | Promise<string | void>, onUndo?: () => void) => void;
  saveDraft: (c: Claim) => Promise<boolean>;
  setLang: (l: "cs" | "en") => void;
  lang: "cs" | "en";
};

function Nav({ ctx, v, i, t, n, tone }: { ctx: Ctx; v: View; i: string; t: [string, string]; n?: number; tone?: string }) {
  const { S } = ctx;
  const label = ctx.md.L(t[0], t[1]);
  const on = S.view === v;
  return (
    <button type="button" className={`nav ${on ? "on" : ""} ${S.pulse === v ? "pulse" : ""}`} data-nav={v} aria-label={label} aria-current={on ? "page" : undefined} onClick={() => ctx.go(v)}>
      <Ico n={i} s={17} />
      <span className="nl">
        <Both ctx={ctx} t={t} />
      </span>
      {n ? <span className={`n ${tone || ""}`}>{n}</span> : null}
    </button>
  );
}

/** A label that always takes the width of its longer language, so switching CS / EN moves nothing. */
function Both({ ctx, t }: { ctx: Ctx; t: [string, string] }) {
  const cs = ctx.lang === "cs";
  return (
    <span className="both">
      <span aria-hidden={!cs} className={cs ? "" : "ghost"}>
        {t[0]}
      </span>
      <span aria-hidden={cs} className={cs ? "ghost" : ""}>
        {t[1]}
      </span>
    </span>
  );
}

const SEV_LABEL: Record<Sev, [string, string, string]> = {
  high: ["🔴", "Vysoká", "High"],
  mid: ["🟠", "Střední", "Medium"],
  low: ["🟢", "Nízká", "Low"],
};

/** Page title with its crumb, and the tab bar of the open section. */
function Head({ ctx, crumb, title, tabs }: { ctx: Ctx; crumb?: string; title: string; tabs?: { k: string; t: [string, string]; n?: number; tone?: string }[] }) {
  const { S, md } = ctx;
  const cur = S.view === "mail" ? S.filter.mail : S.view === "fb" ? S.filter.fbt : S.filter.done;
  return (
    <>
      <div className="head">
        <div>
          {crumb ? <div className="hcrumb">{crumb}</div> : null}
          <h1>{title}</h1>
        </div>
      </div>
      {tabs ? (
        <div className="tabs" role="tablist" aria-label={md.L("Záložky", "Tabs")}>
          {tabs.map((t) => (
            <button key={t.k} type="button" role="tab" aria-selected={cur === t.k} className={`tab ${cur === t.k ? "on" : ""}`} onClick={() => ctx.go(S.view, undefined, t.k)}>
              <Both ctx={ctx} t={t.t} />
              {t.n ? <span className={`n ${t.tone || ""}`}>{t.n}</span> : null}
            </button>
          ))}
          {S.view === "mail" && LIVE_MAIL ? <MailRefresh ctx={ctx} /> : null}
        </div>
      ) : null}
    </>
  );
}

/** Refresh button in the Pošta tab bar: analyses new e-mails (POST /inbox/sync), then reloads the list. */
function MailRefresh({ ctx }: { ctx: Ctx }) {
  const { S, md, render } = ctx;
  const { L } = md;
  const busy = !!S.busy.mail;
  const waiting = store.mailbox?.waiting ?? 0;
  async function run() {
    S.busy.mail = true;
    render();
    try {
      const r = await inbox.syncInbox();
      ctx.note(
        r.new ? L("Nové e-maily: " + r.new, "New e-mails: " + r.new) : L("Žádné nové e-maily", "No new e-mails"),
        r.new ? L("Roztříděno a připraveny odpovědi.", "Sorted and replies drafted.") : "",
      );
      ctx.log(L("Analýza e-mailů", "E-mail analysis"));
      await ctx.reload();
    } catch (e) {
      ctx.fail(L("Analýza selhala", "Analysis failed"), e);
    } finally {
      S.busy.mail = false;
      render();
    }
  }
  const label = busy ? L("Analyzuji…", "Analysing…") : L("Analyzovat", "Analyse") + (waiting ? ` (${waiting})` : "");
  return (
    <button type="button" className="btn mrefresh" disabled={busy} onClick={() => void run()} title={L("Načíst a roztřídit nové e-maily", "Fetch and sort new e-mails")}>
      <svg className={busy ? "spin" : ""} width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M21 12a9 9 0 1 1-2.64-6.36" />
        <path d="M21 3v6h-6" />
      </svg>
      {label}
    </button>
  );
}

/** Duplicity (prototype): one stack per topic, side by side. Click a stack → its e-mails and one reply for all. */
function DupStacks({ ctx }: { ctx: Ctx }) {
  const { L } = ctx.md;
  const [open, setOpen] = useState<string | null>(null);
  const st = DUP_STACKS.find((s) => s.id === open) || null;
  return (
    <div className="dupwrap">
      <p className="lead">
        {L(
          "Více lidí se ptá na totéž. Jedna odpověď z faktů – každý ji dostane jako vlastní e-mail se svým číslem žádosti.",
          "Several people ask the same thing. One fact-based reply – each person gets it as their own e-mail with their own request number.",
        )}
      </p>
      <div className="stacks">
        {DUP_STACKS.map((s) => (
          <button key={s.id} type="button" className={`stack ${open === s.id ? "on" : ""}`} aria-expanded={open === s.id} onClick={() => setOpen(open === s.id ? null : s.id)}>
            <span className="stn">
              <Ico n="mail" s={15} />
              {L(s.mails.length + " e-maily", s.mails.length + " e-mails")}
            </span>
            <b className="stt">{L(s.title[0], s.title[1])}</b>
            <span className="stf">{s.sources.map((x) => L("Fakt č. ", "Fact no. ") + x.n).join(" · ")}</span>
            <span className="stp">{s.mails.map((m) => m.name).join(" · ")}</span>
          </button>
        ))}
      </div>
      {st ? <DupStackOpen key={st.id} ctx={ctx} st={st} /> : null}
    </div>
  );
}

function DupStackOpen({ ctx, st }: { ctx: Ctx; st: (typeof DUP_STACKS)[number] }) {
  const { L } = ctx.md;
  // `text` is what is being typed out: the ready reply first, then each AI revision
  const [text, setText] = useState(L(st.reply[0], st.reply[1]));
  const [shown, setShown] = useState(0);
  const [val, setVal] = useState(text);
  const [editing, setEditing] = useState(false);
  const [sent, setSent] = useState(false);
  const [openMail, setOpenMail] = useState<string | null>(null);
  const [instr, setInstr] = useState("");
  const [aiBusy, setAiBusy] = useState(false);
  const [badNums, setBadNums] = useState<string[]>([]);
  useEffect(() => {
    setShown(0);
    const step = Math.max(3, Math.ceil(text.length / 70));
    let i = 0;
    const iv = setInterval(() => {
      i += step;
      setShown(Math.min(i, text.length));
      if (i >= text.length) {
        clearInterval(iv);
        setVal(text);
      }
    }, 25);
    return () => clearInterval(iv);
  }, [text]);
  const done = shown >= text.length;
  const n = st.mails.length;
  async function aiEdit() {
    if (!instr.trim()) return;
    setAiBusy(true);
    setEditing(false);
    try {
      const r = await inbox.reviseText(instr.trim(), val, st.sources.map((s) => s.n));
      setBadNums(r.ok ? [] : r.unsupported.map((u) => u.text || "").filter(Boolean));
      setText(r.text);
      setInstr("");
      ctx.log(L("Duplicity: úprava AI – ", "Duplicates: AI edit – ") + instr.trim());
    } catch (e) {
      ctx.fail(L("Úprava AI selhala", "AI edit failed"), e);
    } finally {
      setAiBusy(false);
    }
  }
  return (
    <div className="stackopen">
      <h3 className="qh">{L(st.title[0], st.title[1])}</h3>
      <div className="stmails">
        {st.mails.map((m) => (
          <div key={m.ref} className="stmail">
            <button type="button" className="stmh" aria-expanded={openMail === m.ref} onClick={() => setOpenMail(openMail === m.ref ? null : m.ref)}>
              {/* not the "rt" class: on this page .rt also means "row text, take the free space" */}
              <span className="chev" style={{ transform: openMail === m.ref ? "rotate(-90deg)" : "rotate(180deg)" }}>
                <Ico n="back" s={12} />
              </span>
              <b>{m.name}</b>
              <span className="fine">{m.subj}</span>
              <span className="sp" />
              <span className="fine">
                {m.ref} · {m.recv}
              </span>
            </button>
            {openMail === m.ref ? <pre className="omb">{m.body}</pre> : null}
          </div>
        ))}
      </div>
      <div className="draftbox" style={{ marginTop: 12 }}>
        <div className="dh">
          <span className="ai">
            <Ico n="spark" s={15} />
            {L("Připravila AI", "Prepared by AI")}
          </span>
          <span className="to">· {L("jedna odpověď pro " + n + " lidi", "one reply for " + n + " people")}</span>
        </div>
        {editing ? (
          <textarea className="ed" value={val} aria-label={L("Text odpovědi", "Reply text")} onChange={(e) => setVal(e.target.value)} />
        ) : (
          <div className={`draft ${done ? "" : "caret"}`} style={{ whiteSpace: "pre-wrap" }}>
            {done ? val : text.slice(0, shown)}
          </div>
        )}
        {done ? (
          <div className="df">
            <span>{L("Zdroje", "Sources")}:</span>
            {st.sources.map((s, i) => (
              <a key={s.n} className="fchip" href={s.url} target="_blank" rel="noreferrer">
                [{i + 1}] {L("fakt", "fact")} {s.n} · {s.title}
              </a>
            ))}
          </div>
        ) : null}
        {done && badNums.length && !sent ? (
          <div className="blocked">
            <b>{L("Odeslání zablokováno.", "Sending blocked.")}</b>{" "}
            {L("Číslo " + badNums.join(", ") + " není v žádném faktu. Upravte text, nebo požádejte AI znovu.", "The number " + badNums.join(", ") + " is in no fact. Edit the text, or ask the AI again.")}
          </div>
        ) : null}
        {done && !sent ? (
          <div className="aiedit">
            <Ico n="spark" s={15} />
            <input
              className="inp"
              value={instr}
              disabled={aiBusy}
              placeholder={L("Upravit pomocí AI – např. zkrať odpověď, napiš to vlídněji…", "Edit with AI – e.g. make it shorter, write it more warmly…")}
              aria-label={L("Pokyn pro AI", "Instruction for the AI")}
              onChange={(e) => setInstr(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void aiEdit();
              }}
            />
            <button type="button" className="btn" disabled={aiBusy || instr.trim().length < 2} onClick={() => void aiEdit()}>
              {aiBusy ? L("AI píše…", "AI is writing…") : L("Upravit pomocí AI", "Edit with AI")}
            </button>
          </div>
        ) : null}
        {done ? (
          sent ? (
            <Reason tone="grn">{L("Odesláno " + n + " lidem, každému zvlášť (jen ukázka).", "Sent to " + n + " people, each separately (demo only).")}</Reason>
          ) : (
            <div className="btnrow l11acts">
              <span className="fine">{L("Adresy ostatních nikdo neuvidí.", "Nobody sees the other addresses.")}</span>
              <span className="sp" />
              <button type="button" className="btn" onClick={() => setEditing((x) => !x)}>
                {editing ? L("Hotovo", "Done") : L("Upravit", "Edit")}
              </button>
              <button
                type="button"
                className="btn pri"
                disabled={badNums.length > 0 || aiBusy}
                onClick={() => {
                  setEditing(false);
                  setSent(true);
                  ctx.log(L("Duplicity: odpověď všem (" + n + ") – ", "Duplicates: reply to all (" + n + ") – ") + st.title[0]);
                  ctx.toast(L("Odpovědět všem", "Reply to all"), L("Odesláno " + n + " lidem (jen ukázka)", "Sent to " + n + " people (demo only)"), 5, undefined, () => setSent(false));
                }}
              >
                {L("Odpovědět všem (" + n + ")", "Reply to all (" + n + ")")}
              </button>
            </div>
          )
        ) : null}
      </div>
    </div>
  );
}

/** Vše / Vysoká / Střední / Nízká, with counts. */
function SevChips({ ctx, items }: { ctx: Ctx; items: Item[] }) {
  const { S, md, render } = ctx;
  const c = (k: Sev) => items.filter((x) => md.sev(x).k === k).length;
  const chip = (k: string, label: ReactNode) => (
    <button
      key={k}
      type="button"
      className={`chip ${S.filter.sev === k ? "on" : ""}`}
      aria-pressed={S.filter.sev === k}
      onClick={() => {
        S.filter.sev = k;
        S.open = false;
        render();
      }}
    >
      {label}
    </button>
  );
  return (
    <div className="filters">
      {chip("all", <><Both ctx={ctx} t={["Vše", "All"]} /> ({items.length})</>)}
      {(["high", "mid", "low"] as Sev[]).map((k) => chip(k, <>{SEV_LABEL[k][0]} <Both ctx={ctx} t={[SEV_LABEL[k][1], SEV_LABEL[k][2]]} /> ({c(k)})</>))}
    </div>
  );
}

/** Přehled: the past 24 hours across e-mail and social media. */
function Dashboard({ ctx }: { ctx: Ctx }) {
  const { S, md } = ctx;
  const { L } = md;
  const c = md.counts();
  const tab = (v: View, t: string) => md.tabItems(v, t).length;
  const socOpen = ALL().filter((i) => i.type !== "mail" && !md.isDone(i));
  const claims = socOpen.filter((i) => i.type === "claim").length;
  const counted = socOpen.filter((i) => i.type === "soc" && ((i.o as Soc).cat === "criticism" || (i.o as Soc).cat === "rude_political")).length;
  const highRisk = md.tabItems("fb", "risk").filter((i) => md.sev(i).k === "high").length;
  const stat = (n: number, label: string, v: View, t: string, tone?: string) => (
    <button type="button" className={`tile ${tone || ""}`} onClick={() => ctx.go(v, undefined, t)}>
      <b>{n}</b>
      <span>{label}</span>
    </button>
  );
  const threatsLabel = c.urgent === 1 ? L("výhrůžka nebo zveřejněné osobní údaje", "threat or posted personal data") : L("výhrůžky nebo zveřejněné osobní údaje", "threats or posted personal data");
  return (
    <>
      {store.status === "loading" ? (
        <p className="lead">{L("Načítám…", "Loading…")}</p>
      ) : store.status ? (
        <p className="lead err">
          {L("Data se nepodařilo načíst.", "Data could not be loaded.")}{" "}
          <button type="button" className="lnk" onClick={() => void ctx.reload()}>
            {L("Zkusit znovu", "Try again")}
          </button>
        </p>
      ) : null}
      {c.urgent ? (
        <button type="button" className="alertbar" onClick={() => (c.mailThreats ? ctx.go("mail", undefined, "inbox") : ctx.go("fb", undefined, "com"))}>
          <Ico n="alert" s={18} />
          <span>
            {c.urgent} {threatsLabel} – {L("podívejte se nejdřív", "look at these first")}
          </span>
          <span className="go">{L("Otevřít →", "Open →")}</span>
        </button>
      ) : null}
      <div
        className="saved"
        title={L("Odhad času, který dnes AI ušetřila (300 Kč za hodinu práce úředníka)", "Estimated time the AI saved today (300 CZK per clerk hour)")}
      >
        <Ico n="spark" s={14} />
        <span>
          {L("Ušetřeno", "Saved")} <b>{hm(S.minutes)}</b>
        </span>
        <span className="sep">·</span>
        <span>≈ {kc(Math.round((S.minutes / 60) * RATE))}</span>
        <span className="sep">·</span>
        <span>AI {kc(S.aiItems * AI_ITEM, 2)}</span>
      </div>
      <h2 className="sec">{L("E-maily a žádosti podle zákona 106", "E-mails and Act 106 requests")}</h2>
      {LIVE_MAIL && store.inboxSummary ? <p className="lead">{store.inboxSummary.headline}</p> : null}
      <div className="grid">
        {stat(tab("mail", "inbox"), L("Doručené čekají na odpověď", "Inbox waiting for a reply"), "mail", "inbox", c.mailThreats ? "hot" : "")}
        {stat(tab("mail", "p11a"), L("§ 11a – rozhodnout", "§ 11a – decide"), "mail", "p11a", "warn")}
        {stat(tab("mail", "dup"), L("Duplicity – odpověď už existuje", "Duplicates – already answered"), "mail", "dup")}
        {stat(tab("mail", "sent"), L("Odesláno", "Sent"), "mail", "sent", "ok")}
      </div>
      <h2 className="sec">{L("Sociální sítě", "Social media")}</h2>
      {LIVE && store.summary ? <p className="lead">{store.summary.headline}</p> : null}
      <div className="grid">
        {stat(c.socUrgent, L("Výhrůžky a osobní údaje", "Threats and personal data"), "fb", "com", c.socUrgent ? "hot" : "ok")}
        {stat(claims, L("Opakovaná nepravdivá tvrzení", "Repeated false claims"), "fb", "com")}
        {stat(highRisk, L("Vysoké riziko", "High risk"), "fb", "risk", highRisk ? "hot" : "")}
        {stat(counted, L("Kritika – jen započítaná, neskrývá se", "Criticism – counted, never hidden"), "fb", "com")}
      </div>
    </>
  );
}

// ---------- body ----------
const MAIL_TAB_L: Record<string, [string, string]> = {
  inbox: ["Doručené", "Inbox"],
  p11a: ["§ 11a", "§ 11a"],
  dup: ["Duplicity", "Duplicates"],
  sent: ["Odesláno", "Sent"],
  spam: ["Spam", "Spam"],
};
const FB_TAB_L: Record<string, [string, string]> = {
  risk: ["Budoucí rizika", "Future risks"],
  com: ["Komentáře", "Comments"],
  all: ["Všechny komentáře", "All comments"],
};
const DONE_TAB_L: Record<string, [string, string]> = {
  items: ["Vyřízeno", "Handled"],
  proofs: ["Spisy důkazů", "Evidence files"],
  log: ["Záznam", "Record"],
};

function Body({ ctx }: { ctx: Ctx }) {
  const { S, md } = ctx;
  const { L } = md;
  const c = md.counts();
  let head: ReactNode = null;
  let body: ReactNode = null;
  if (S.view === "dash") {
    head = <Head ctx={ctx} crumb={L("Posledních 24 hodin", "Past 24 hours")} title={L("Přehled", "Dashboard")} />;
    body = <Dashboard ctx={ctx} />;
  } else if (S.view === "mail") {
    const tabs = MAIL_TABS.map((t) => {
      const n = md.tabItems("mail", t).length;
      const tone = t === "inbox" && c.mailThreats ? "hot" : (t === "inbox" || t === "p11a" || t === "dup") && n ? "attn" : "";
      return { k: t, t: MAIL_TAB_L[t], n, tone };
    });
    // Duplicity on live mail: prototype placeholder – stacks of people asking about the same fact (dupDemo.ts)
    if (LIVE_MAIL) tabs.forEach((t) => t.k === "dup" && Object.assign(t, { n: DUP_MAIL_COUNT, tone: "attn" }));
    head = <Head ctx={ctx} crumb={L("106 / E-maily", "106 / E-mails")} title={L(MAIL_TAB_L[S.filter.mail][0], MAIL_TAB_L[S.filter.mail][1])} tabs={tabs} />;
    body = LIVE_MAIL && S.filter.mail === "dup" ? <DupStacks ctx={ctx} /> : <TabList ctx={ctx} />;
  } else if (S.view === "fb") {
    const keys: FbTab[] = LIVE ? ["risk", "com", "all"] : ["risk", "com"];
    const tabs = keys.map((t) => {
      const l = t === "all" ? [] : md.tabItems("fb", t);
      const hot = t === "risk" ? l.some((i) => md.sev(i).k === "high") : l.some(md.isUrgentSoc);
      return { k: t, t: FB_TAB_L[t], n: l.length, tone: hot ? "hot" : l.length ? "attn" : "" };
    });
    head = <Head ctx={ctx} crumb={L("Sociální sítě", "Social media") + " · " + (store.pack?.town_name || PAGE)} title={L(FB_TAB_L[S.filter.fbt][0], FB_TAB_L[S.filter.fbt][1])} tabs={tabs} />;
    body = <TabList ctx={ctx} />;
  } else if (S.view === "done") {
    const tabs = ["items", "proofs", "log"].map((t) => ({ k: t, t: DONE_TAB_L[t], n: t === "items" ? c.done : undefined }));
    head = <Head ctx={ctx} crumb={L("Hotovo", "Done")} title={L(DONE_TAB_L[S.filter.done][0], DONE_TAB_L[S.filter.done][1])} tabs={tabs} />;
    body = S.filter.done === "items" ? <DoneList ctx={ctx} /> : <DonePage ctx={ctx} />;
  } else if (S.view === "shield") {
    head = <Head ctx={ctx} crumb={L("Strážce starosty · sledování skupin, maskování, vhledy, důkazy", "Mayor's shield · group monitoring, masking, insights, evidence")} title={L("Strážce", "Shield")} />;
    body = <ShieldFrame />;
  } else if (S.view === "facts") {
    head = <Head ctx={ctx} crumb={L("Z těchto faktů AI píše odpovědi", "The AI writes replies from these facts")} title={L("Fakta", "Facts")} />;
    body = <FactsPage ctx={ctx} />;
  } else {
    head = <Head ctx={ctx} title={L("Nastavení", "Settings")} />;
    body = <SettingsPage ctx={ctx} />;
  }
  return (
    <>
      {head}
      <div className="body" key={S.view + ":" + (S.view === "mail" ? S.filter.mail : S.view === "fb" ? S.filter.fbt : S.view === "done" ? S.filter.done : "")}>
        {body}
      </div>
    </>
  );
}

function Chips({ ctx, k, opts }: { ctx: Ctx; k: string; opts: [string, string, string][] }) {
  const { S, md, render } = ctx;
  return (
    <div className="filters">
      {opts.map(([v, cs, en]) => (
        <button
          key={v}
          type="button"
          className={`chip ${S.filter[k] === v ? "on" : ""}`}
          aria-pressed={S.filter[k] === v}
          onClick={() => {
            S.filter[k] = v;
            S.sel = null;
            render();
          }}
        >
          {md.L(cs, en)}
        </button>
      ))}
    </div>
  );
}

function dayShort(iso: string) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.getDate()}. ${d.getMonth() + 1}.`;
}

function DuplicatesBox({ ctx }: { ctx: Ctx }) {
  const { md, select } = ctx;
  const { L } = md;
  const d = store.duplicates;
  if (!d?.total_groups) return null;
  const copyLabel =
    d.total_duplicates === 1
      ? L("1 kopie", "1 copy")
      : d.total_duplicates < 5
        ? L(d.total_duplicates + " kopie", d.total_duplicates + " copies")
        : L(d.total_duplicates + " kopií", d.total_duplicates + " copies");
  const groupLabel =
    d.total_groups === 1 ? L("1 skupině", "1 group") : L(d.total_groups + " skupinách", d.total_groups + " groups");
  return (
    <details className="dups" open>
      <summary>
        <b>
          {L("Opakované e-maily: ", "Repeated e-mails: ")}
          {copyLabel}
          {L(" ve ", " in ")}
          {groupLabel}
        </b>
        <span className="fine"> – {L("stejný dotaz poslaný víckrát", "the same question sent more than once")}</span>
      </summary>
      {d.groups.map((g) => (
        <div className="dupg" key={g.id}>
          <div className="dupt">{g.subject}</div>
          <div className="fine">
            {g.count}×{" "}
            {g.same_sender
              ? L("od ", "from ") + (g.emails[0]?.from_name || g.senders[0]) + " <" + g.senders[0] + ">"
              : L("od " + g.senders.length + " různých lidí", "from " + g.senders.length + " different people")}
            {" · "}
            {dayShort(g.first_received)} – {dayShort(g.last_received)}
            {" · "}
            <span className={`pill ${g.answered ? "grn" : "amb"}`}>
              {g.answered ? L("už jsme odpověděli", "we already answered") : L("zatím bez odpovědi", "no reply yet")}
            </span>
          </div>
          <ol className="dupol">
            {g.emails.map((e) => (
              <li key={e.id}>
                <button type="button" className="lnk" onClick={() => select("m:" + e.id)}>
                  {when(e.received_at) || dayShort(e.received_at)} – {e.subject}
                  {e.request_reference ? L(" (žádost č. ", " (request no. ") + e.request_reference + ")" : ""}
                </button>{" "}
                <span className="fine">{L("shoda ", "match ") + Math.round(e.similarity * 100) + " %"}</span>
              </li>
            ))}
          </ol>
        </div>
      ))}
      <p className="fine" style={{ marginBottom: 0 }}>
        {L(
          "Opakování samo nic nerozhoduje. Jestli jde o zneužití práva, posoudí člověk v části § 11a.",
          "Repetition alone decides nothing. Whether it is an abuse of the right is decided by a person under § 11a.",
        )}
      </p>
    </details>
  );
}

const LEAD: Record<string, [string, string]> = {
  inbox: [
    "Nové žádosti a pošta. U každé je připravená odpověď z ověřených faktů – stačí ji zkontrolovat a odeslat.",
    "New requests and mail. Each has a reply ready from verified facts – check it and send it.",
  ],
  p11a: [
    "Žádosti, které mohou zneužívat právo na informace (§ 11a). AI jen upozorňuje – rozhodujete vy, do 7 dnů od přijetí.",
    "Requests that may abuse the right to information (§ 11a). The AI only points them out – you decide, within 7 days of receipt.",
  ],
  dup: [
    "Na tyto otázky už úřad odpověděl nebo je odpověď zveřejněná. AI připravila odpověď s odkazem na fakt a zdroj.",
    "The office has already answered these questions or the answer is published. The AI prepared a reply linking the fact and its source.",
  ],
  sent: ["Co úřad odeslal a vyřídil. Každá odpověď šla až po kliknutí člověka.", "What the office sent and handled. Every reply went out only after a person clicked."],
  spam: ["Reklama a podvody. Nic se neodesílá.", "Ads and scams. Nothing is sent."],
  risk: [
    "Stránky a skupiny, kde se může útok rozjet. AI sleduje jen veřejné příspěvky a čísla – nikdy nepojmenovává lidi za účty.",
    "Pages and groups where an attack may start. The AI only watches public posts and numbers – it never names the people behind accounts.",
  ],
  com: [
    "Seřazeno podle závažnosti. Kritiku a hrubé politické názory neskrýváme.",
    "Sorted by severity. Criticism and rude political opinions are never hidden.",
  ],
  all: ["Každý komentář, který server má, s tím, co o něm ví.", "Every comment the server holds, with what it knows about it."],
};
const EMPTY: Record<string, [string, string]> = {
  inbox: ["Doručené jsou vyřízené", "The inbox is done"],
  p11a: ["Žádné žádosti k posouzení", "No requests to assess"],
  dup: ["Žádné duplicity", "No duplicates"],
  sent: ["Zatím nic neodešlo", "Nothing sent yet"],
  spam: ["Spam je prázdný", "Spam is empty"],
  risk: ["Žádné riziko", "No risk"],
  com: ["Komentáře jsou vyřízené", "Comments are done"],
};

/** One tab of 106 / E-maily or Sociální sítě: lead, extra panels, severity chips and the rows. */
function TabList({ ctx }: { ctx: Ctx }) {
  const { S, md } = ctx;
  const { L } = md;
  const v = S.view;
  const tab = v === "mail" ? S.filter.mail : S.filter.fbt;
  const all = md.tabItems(v, tab);
  const rows = md.listFor(v);
  const live = v === "mail" ? LIVE_MAIL : LIVE;
  return (
    <>
      <p className="lead">{L(LEAD[tab][0], LEAD[tab][1])}</p>
      {live ? (
        store.status === "loading" ? (
          <p className="lnote">{v === "mail" ? L("Načítám poštu…", "Loading mail…") : L("Načítám sociální sítě…", "Loading social media…")}</p>
        ) : store.status ? (
          <p className="lnote err">
            {L("Data se nepodařilo načíst.", "Data could not be loaded.")}{" "}
            <button type="button" className="lnk" onClick={() => void ctx.reload()}>
              {L("Zkusit znovu", "Try again")}
            </button>
          </p>
        ) : v === "mail" && tab === "inbox" && store.inboxSummary ? (
          <p className="lnote">{store.inboxSummary.headline}</p>
        ) : null
      ) : null}
      {v === "mail" && tab === "dup" && LIVE_MAIL ? <DuplicatesBox ctx={ctx} /> : null}
      {v === "fb" && LIVE && tab !== "risk" ? <FbHead ctx={ctx} /> : null}
      {v === "fb" && tab === "all" ? (
        <QueueList ctx={ctx} />
      ) : (
        <>
          {all.length && tab !== "sent" ? <SevChips ctx={ctx} items={all} /> : null}
          <div className="rows">
            {rows.map((it) => (
              <Row key={it.key} ctx={ctx} it={it} />
            ))}
            {!all.length ? (
              S.busy.flood && v === "fb" ? (
                <div className="lempty">
                  <b>{L("Třídím komentáře…", "Sorting comments…")}</b>
                  {typeof S.busy.flood === "string" ? S.busy.flood : L("Nahrávám ranní příval – chvíli strpení.", "Loading the morning flood – one moment.")}
                </div>
              ) : (
                <div className="lempty">
                  <b>✓ {L(EMPTY[tab][0], EMPTY[tab][1])}</b>
                  {L("Nic se neodeslalo bez vašeho kliknutí.", "Nothing was sent without your click.")}
                </div>
              )
            ) : !rows.length ? (
              <p className="fine">{L("V tomto filtru nic není.", "Nothing in this filter.")}</p>
            ) : null}
          </div>
        </>
      )}
    </>
  );
}

// ---------- Facebook view: numbers, demo steps and the raw review queue (as on the social-media demo page) ----------
function Stat({ label, value, hot }: { label: string; value: number | string; hot?: boolean }) {
  return (
    <div className={`stat ${hot ? "hot" : ""}`}>
      <span>{label}</span>
      <b>{value}</b>
    </div>
  );
}

function FbHead({ ctx }: { ctx: Ctx }) {
  const { S, md, render } = ctx;
  const { L } = md;
  const sm = store.summary;
  const claimItems = ALL().filter((i) => i.type === "claim");
  const waiting = claimItems.filter((i) => (i.o as Claim).live?.draft && !md.isDone(i)).length;
  const sent = claimItems.filter((i) => md.isDone(i)).length;
  async function flood() {
    S.busy.flood = L("Třídím komentáře… připravuji příval", "Sorting comments… preparing the flood");
    render();
    try {
      const r = await api.replay("stonarov_comments.json");
      S.busy.flood = L("Třídím komentáře… " + r.inserted + " / " + (r.inserted + r.duplicates), "Sorting comments… " + r.inserted + " / " + (r.inserted + r.duplicates));
      render();
      ctx.log(L("Nahrány ukázkové komentáře: ", "Demo comments loaded: ") + r.inserted);
      ctx.note(L("Nahráno komentářů: " + r.inserted + " (už známé: " + r.duplicates + ")", "Comments loaded: " + r.inserted + " (already known: " + r.duplicates + ")"), r.notes || "");
      await ctx.reload();
    } catch (e) {
      ctx.fail(L("Komentáře se nepodařilo nahrát", "The comments could not be loaded"), e);
    } finally {
      S.busy.flood = false;
      render();
    }
  }
  const flooding = !!S.busy.flood;
  return (
    <div className="fbhead">
      {flooding ? <p className="lnote">{typeof S.busy.flood === "string" ? S.busy.flood : L("Třídím komentáře…", "Sorting comments…")}</p> : sm ? <p className="lnote">{sm.headline}</p> : null}
      {!flooding ? (
        <div className="stats">
          <Stat label={L("Komentáře", "Comments")} value={sm?.total_comments ?? "–"} />
          <Stat label={L("Naléhavé", "Urgent")} value={sm?.urgent ?? "–"} hot={!!sm?.urgent} />
          <Stat label={L("Ke kontrole", "To review")} value={sm?.needs_review ?? "–"} />
          <Stat label={L("Návrhy", "Drafts")} value={sm?.replies_ready ?? "–"} />
        </div>
      ) : null}
      {!flooding ? (
        <div className="fine" style={{ marginTop: 6 }}>
          {L("Odpovědi: ", "Replies: ") + waiting + L(" čeká · ", " waiting · ") + sent + L(" odesláno", " sent")}
        </div>
      ) : null}
      {/* UX-06: demo steps stay in Nastavení, not on the mayor Facebook desk */}
      <div className="btnrow" style={{ marginTop: 10 }}>
        <button type="button" className={`btn ${sm?.total_comments ? "" : "pri"}`} disabled={flooding} onClick={() => void flood()}>
          <Ico n="spark" s={15} />
          {flooding ? L("Třídím komentáře…", "Sorting comments…") : L("Simulovat ranní příval komentářů", "Simulate the morning flood")}
        </button>
        <span className="demo">{L("vymyšlené komentáře, skutečná fakta", "invented comments, real facts")}</span>
      </div>
    </div>
  );
}

const STATUS: Record<string, [string, string]> = { new: ["nový", "new"], classified: ["roztříděno", "sorted"], needs_review: ["ke kontrole", "to review"], done: ["vyřízeno", "handled"] };
const QTABS: [string, string, string][] = [
  ["urgent", "Naléhavé", "Urgent"],
  ["review", "K posouzení", "To review"],
  ["all", "Vše", "All"],
];
/** The last raw queue the list loaded (the detail pane reads from it). */
let rawQueue: api.QueueItem[] = [];

/** Every comment the backend holds (GET /queue?tab=urgent|review|all), like the demo page's review queue. */
function QueueList({ ctx }: { ctx: Ctx }) {
  const { S, md, render } = ctx;
  const { L } = md;
  const [items, setItems] = useState<api.QueueItem[] | null>(null);
  const [err, setErr] = useState("");
  const tab = S.filter.q;
  useEffect(() => {
    let alive = true;
    api
      .queue(tab as "urgent" | "review" | "all")
      .then((x) => {
        if (!alive) return;
        rawQueue = x;
        setItems(x);
        setErr("");
        if (!x.some((q) => q.comment.id === S.selQ)) S.selQ = x[0]?.comment.id ?? null;
        render();
      })
      .catch((e) => alive && setErr(errText(e, "")));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, store.ver, ctx.lang]);
  return (
    <>
      <Chips ctx={ctx} k="q" opts={QTABS} />
      <div className="rows">
        {err ? <div className="lempty">{err}</div> : null}
        {items == null && !err ? <div className="lempty">{L("Načítám…", "Loading…")}</div> : null}
        {items && !items.length ? <div className="lempty">{L("Fronta je prázdná – nejdřív nahrajte komentáře.", "The queue is empty – load comments first.")}</div> : null}
        {(items || []).map((q) => {
          const c = q.classification;
          const red = !!c && (c.urgent || c.category === "threat" || c.category === "private_info");
          const sel = S.selQ === q.comment.id;
          const open = sel && S.open;
          return (
            <div key={q.comment.id} className={`item ${red ? "danger" : ""} ${open ? "open" : ""}`}>
            <button
              type="button"
              className={`row ${sel ? "sel" : ""}`}
              aria-expanded={open}
              aria-current={sel ? "true" : undefined}
              onClick={() => {
                S.open = !open;
                S.selQ = q.comment.id;
                render();
              }}
            >
              <span className={`chev ${open ? "dn" : "rt"}`}>
                <Ico n="back" s={14} />
              </span>
              <span className={`ic ${red ? "alert" : "fb"}`}>
                <Ico n={red ? "alert" : "fb"} s={16} />
              </span>
              <span className="rt">
                <span className="ttl">{q.comment.author_name || L("Účet", "Account")}</span>
                <span className="why">{q.comment.text}</span>
                <span className="pills" style={{ marginTop: 2 }}>
                  {c ? (
                    <span className={`pill ${red ? "red" : c.category === "false_or_repeated_claim" ? "amb" : ""}`}>{SCAT[c.category] ? L(SCAT[c.category][0], SCAT[c.category][1]) : c.category}</span>
                  ) : (
                    <span className="pill">{L("neroztříděno", "unsorted")}</span>
                  )}
                  <span className={`pill ${q.comment.status === "done" ? "grn" : ""}`}>{STATUS[q.comment.status] ? L(STATUS[q.comment.status][0], STATUS[q.comment.status][1]) : q.comment.status}</span>
                </span>
              </span>
            </button>
            {open ? (
              <div className="exp">
                <QueueDetail ctx={ctx} />
              </div>
            ) : null}
            </div>
          );
        })}
      </div>
    </>
  );
}

/** What the backend lets a person do with a comment (allowed_actions), as verbs. */
const ALLOWED: Record<string, [string, string]> = {
  hide: ["skrýt", "hide"],
  dismiss: ["ponechat", "keep"],
  change_category: ["přeřadit", "re-sort"],
  escalate: ["předat k řešení", "escalate"],
  approve: ["schválit odpověď", "approve a reply"],
  edit: ["upravit", "edit"],
  reply: ["odpovědět", "reply"],
};

const SUGGEST: Record<string, [string, string]> = {
  none: ["nic nedělat", "do nothing"],
  reply: ["odpovědět z faktů", "reply from facts"],
  hide_with_approval: ["skrýt po schválení", "hide after approval"],
  escalate: ["předat k řešení", "escalate"],
  proof_file: ["uložit důkaz", "save proof"],
};

/** One comment from the raw queue, with everything the backend says about it. */
function QueueDetail({ ctx }: { ctx: Ctx }) {
  const { S, md, render } = ctx;
  const { L } = md;
  const q = rawQueue.find((x) => x.comment.id === S.selQ);
  if (!q)
    return (
      <div className="empty fade-in">
        <div>{L("Vyberte komentář vlevo.", "Pick a comment on the left.")}</div>
      </div>
    );
  const c = q.classification;
  const red = !!c && (c.urgent || c.category === "threat" || c.category === "private_info");
  const span = c?.trigger_spans?.[0];
  const all = ALL();
  const task = all.find((i) => i.key === "c:" + q.comment.id) ?? (q.claim_group_id ? all.find((i) => i.key === "g:" + q.claim_group_id) : undefined);
  return (
    <div className="dwrap fade-in" key={q.comment.id}>
      <button
        type="button"
        className="btn ghost back"
        onClick={() => {
          S.open = false;
          render();
        }}
      >
        <Ico n="back" s={16} />
        {L("Zpět", "Back")}
      </button>
      <div className="crumb">
        <span className={`ic sm ${red ? "alert" : "fb"}`}>
          <Ico n={red ? "alert" : "fb"} s={14} />
        </span>
        <span>{L("Sociální útok", "Social media attack")} · {q.comment.page_name}</span>
        {c?.urgent ? <span className="pill red">{L("naléhavé", "urgent")}</span> : null}
      </div>
      <h2 className="dt">„{q.comment.text.length > 90 ? q.comment.text.slice(0, 90) + "…" : q.comment.text}“</h2>
      {c ? <Reason tone={red ? "red" : c.category === "criticism" || c.category === "rude_political" ? "grn" : "amb"}>{c.reason}</Reason> : null}
      <div className="card">
        <div className="comment">
          <div className="ch">
            <b>{q.comment.author_name || L("Účet", "Account")}</b>
            <span>·</span>
            <span>{q.comment.page_name}</span>
            <span className="sp" />
            <span>{when(q.comment.created_at ?? q.comment.captured_at)}</span>
          </div>
          <div>{span ? <Marked x={q.comment.text} span={q.comment.text.slice(span.start, span.end)} /> : q.comment.text}</div>
        </div>
        <div className="qs" style={{ marginTop: 10 }}>
          {c ? <span className={`pill ${red ? "red" : ""}`}>{SCAT[c.category] ? L(SCAT[c.category][0], SCAT[c.category][1]) : c.category}</span> : null}
          {c ? (
            <span className="pill">
              {L("jistota", "confidence")}: {md.conf(c.confidence)}
            </span>
          ) : null}
          <span className={`pill ${q.comment.status === "done" ? "grn" : ""}`}>{STATUS[q.comment.status] ? L(STATUS[q.comment.status][0], STATUS[q.comment.status][1]) : q.comment.status}</span>
          {facebookOpenUrl(q.comment) ? (
            <a className="fref" href={facebookOpenUrl(q.comment)!} target="_blank" rel="noopener noreferrer">
              <Ico n="link" s={12} /> {L("otevřít příspěvek", "open the post")}
            </a>
          ) : q.comment.post_url || q.comment.permalink ? (
            <span className="pill" title={L("Ukázková data – na Facebooku tento příspěvek neexistuje.", "Demo data – this post does not exist on Facebook.")}>
              {L("ukázkový příspěvek", "demo post")}
            </span>
          ) : null}
        </div>
        {c ? (
          <More ctx={ctx} k={"q." + q.comment.id} label={L("Co o tom ví server", "What the server knows")}>
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              <li>
                {L("Navrhovaný krok", "Suggested step")}: {SUGGEST[c.suggested_action] ? L(SUGGEST[c.suggested_action][0], SUGGEST[c.suggested_action][1]) : c.suggested_action}
              </li>
              <li>
                {L("Povolené kroky", "Allowed steps")}: {c.allowed_actions.map((a) => (ALLOWED[a] ? L(ALLOWED[a][0], ALLOWED[a][1]) : a)).join(", ") || "—"}
              </li>
              {c.rule_hits?.length ? (
                <li>
                  {L("Pravidla", "Rules")}: {c.rule_hits.join(", ")}
                </li>
              ) : null}
              {c.model ? (
                <li>
                  {L("Model", "Model")}: {c.model}
                </li>
              ) : null}
              {q.claim_group_id ? <li>{L("Patří do skupiny opakovaného tvrzení", "Belongs to a repeated-claim group")}</li> : null}
            </ul>
          </More>
        ) : null}
      </div>
      {task ? (
        <div className="acts">
          <button type="button" className="btn pri" onClick={() => ctx.select(task.key)}>
            {task.type === "claim"
              ? L("Otevřít odpověď pro celou skupinu", "Open the reply for the whole group")
              : md.isDone(task)
                ? L("Otevřít v Hotovo", "Open in Done")
                : L("Rozhodnout o komentáři", "Decide on this comment")}
          </button>
        </div>
      ) : null}
    </div>
  );
}

function DoneList({ ctx }: { ctx: Ctx }) {
  const { md } = ctx;
  const { L } = md;
  const l = md.listFor("done");
  return (
    <>
      <p className="lead">{L("Všechno, co jste dnes vyřídili. Otevřete položku a uvidíte, co se s ní stalo.", "Everything handled today. Open an item to see what happened to it.")}</p>
      <div className="rows">
        {l.length ? (
          l.map((it) => <Row key={it.key} ctx={ctx} it={it} />)
        ) : (
          <div className="lempty">
            <b>{L("Zatím nic vyřízeno", "Nothing handled yet")}</b>
            {L("Nic se neodeslalo bez vašeho kliknutí.", "Nothing was sent without your click.")}
          </div>
        )}
      </div>
    </>
  );
}

/** One item: a row with severity that opens in place with the whole decision. */
function Row({ ctx, it }: { ctx: Ctx; it: Item }) {
  const { S, md } = ctx;
  const { L } = md;
  const m = md.meta(it);
  const ref = useRef<HTMLDivElement>(null);
  const sel = S.sel === it.key;
  const open = sel && S.open;
  const done = md.isDone(it);
  const sv = md.sev(it);
  useEffect(() => {
    if (sel) ref.current?.scrollIntoView({ block: open ? "start" : "nearest" });
  }, [sel, open]);
  const tag = done ? ([L("hotovo", "done"), "grn"] as [string, string]) : m.pills.find((p) => p[1] !== "red" && p[1] !== "amb") || m.pills[0];
  const edge = done ? "" : sv.k === "high" ? "danger" : sv.k === "mid" ? "warn" : "";
  return (
    <div ref={ref} className={`item ${edge} ${sel ? "sel" : ""} ${open ? "open" : ""}`}>
      <button type="button" className="row" aria-expanded={open} aria-current={sel ? "true" : undefined} onClick={() => ctx.toggle(it.key)}>
        <span className={`chev ${open ? "dn" : "rt"}`}>
          <Ico n="back" s={14} />
        </span>
        <span className={`ic ${m.icn}`}>
          <Ico n={m.ic} s={16} />
        </span>
        {it.type === "mail" ? (
          <>
            {/* E-mail row in two lines: title / reason · sender on the left, severity / tag · time on the right */}
            <span className="rt">
              <b className="ttl">{m.title}</b>
              <span className="msub">
                {done ? null : <span className="msg">{sv.msg}</span>}
                <span className="who">{m.from}</span>
              </span>
            </span>
            <span className="mside">
              {done ? null : (
                <span className={`st ${sv.k}`}>
                  {SEV_LABEL[sv.k][0]} {L(SEV_LABEL[sv.k][1] + " závažnost", SEV_LABEL[sv.k][2] + " severity")}
                </span>
              )}
              <span className="mside2">
                {tag ? <span className={`pill ${tag[1]}`}>{tag[0]}</span> : null}
                {m.time ? <span className="rmeta">{m.time}</span> : null}
              </span>
            </span>
          </>
        ) : (
          <>
        <span className="rt">
          <b className="ttl">{m.title}</b>
          {done ? null : (
            <span className="sev">
              <span className={`st ${sv.k}`}>
                {SEV_LABEL[sv.k][0]} {L(SEV_LABEL[sv.k][1] + " závažnost", SEV_LABEL[sv.k][2] + " severity")}
              </span>
              <span className="msg">{sv.msg}</span>
            </span>
          )}
          <span className="who">{m.from}</span>
        </span>
        {tag ? <span className={`pill ${tag[1]}`}>{tag[0]}</span> : null}
        {m.time ? <span className="rmeta">{m.time}</span> : null}
          </>
        )}
      </button>
      {open ? (
        <div className="exp">
          <Detail key={it.key} ctx={ctx} it={it} />
        </div>
      ) : null}
    </div>
  );
}

// ---------- detail ----------
function Reason({ tone, children }: { tone?: string; children: ReactNode }) {
  return (
    <div className={`reason ${tone || ""}`}>
      <Ico n={tone === "red" ? "alert" : tone === "grn" ? "check" : "spark"} />
      <div>{children}</div>
    </div>
  );
}

/** A "› Proč?" style switch that shows extra detail only on request. */
function More({ ctx, k, label, children }: { ctx: Ctx; k: string; label: string; children: ReactNode }) {
  const { S, render } = ctx;
  const open = !!S.why[k];
  return (
    <>
      <button
        type="button"
        className="more"
        aria-expanded={open}
        onClick={() => {
          S.why[k] = !open;
          render();
        }}
      >
        <span className={`chev ${open ? "dn" : "rt"}`}>
          <Ico n="back" s={15} />
        </span>
        {label}
      </button>
      {open ? <div className="morebody fade-in">{children}</div> : null}
    </>
  );
}

function FChip({ ctx, fid, i, lit }: { ctx: Ctx; fid: string; i?: number; lit?: boolean }) {
  const { md, S } = ctx;
  const f = md.F(fid);
  if (!f) return null;
  const label = (i != null ? "[" + (i + 1) + "] " : "") + md.L("fakt", "fact") + " " + f.n + " · " + f.t;
  // a sample fact the Fakta page does not list (live mode): open its source on stonarov.cz instead
  if (!store.facts.includes(f) && !S.newFacts.includes(f) && f.u)
    return (
      <a className={`fref ${lit ? "lit" : ""}`} title={f.x} href={W + f.u} target="_blank" rel="noopener noreferrer">
        {label}
      </a>
    );
  return (
    <button
      type="button"
      className={`fref ${lit ? "lit" : ""}`}
      title={f.x}
      onClick={() => {
        S.fq = f.t;
        ctx.go("facts");
      }}
    >
      {i != null ? "[" + (i + 1) + "] " : ""}
      {md.L("fakt", "fact")} {f.n} · {f.t}
    </button>
  );
}

function Detail({ ctx, it }: { ctx: Ctx; it: Item }) {
  const { S, md, render } = ctx;
  const { L } = md;
  const m = md.meta(it);
  const done = md.isDone(it);
  const red = m.pills.find((p) => p[1] === "red");
  return (
    <div className="dwrap fade-in">
      <button
        type="button"
        className="btn ghost back"
        onClick={() => {
          S.open = false;
          render();
        }}
      >
        <Ico n="back" s={16} />
        {L("Zpět", "Back")}
      </button>
      <div className="crumb">
        <span className={`ic sm ${m.icn}`}>
          <Ico n={m.ic} s={14} />
        </span>
        <span>{m.from}</span>
        {done ? <span className="pill grn">{L("hotovo", "done")}</span> : red ? <span className="pill red">{red[0]}</span> : null}
      </div>
      <h2 className="dt">{m.title}</h2>
      {it.type === "mail" ? (
        <MailDetail ctx={ctx} m={it.o as Mail} />
      ) : it.type === "soc" ? (
        <SocDetail ctx={ctx} s={it.o as Soc} done={done} />
      ) : it.type === "warn" ? (
        <WarnDetail ctx={ctx} w={it.o as api.EarlyThreats} />
      ) : (
        <ClaimDetail ctx={ctx} c={it.o as Claim} done={done} />
      )}
      {done && it.type !== "mail" ? (
        <Reason tone="grn">
          {it.type === "soc"
            ? (() => {
                const s = it.o as Soc;
                const hide = s.acts.includes("hide") || s.cat === "threat" || s.cat === "private_info" || s.cat === "spam";
                return hide
                  ? L("Skryto a uloženo jako důkaz · ", "Hidden and saved as proof · ") + nowT()
                  : L("Vyřízeno · ", "Handled · ") + nowT();
              })()
            : it.type === "claim"
              ? L("Schválena jedna odpověď pro skupinu · ", "One reply approved for the group · ") + nowT()
              : L("Vyřízeno · ", "Handled · ") + nowT()}
        </Reason>
      ) : null}
      <Acts ctx={ctx} it={it} />
    </div>
  );
}

function highlightBody(body: string, spans?: { start: number; end: number; label?: string }[]) {
  if (!spans?.length || !body) return body;
  const sorted = [...spans].sort((a, b) => a.start - b.start);
  const parts: ReactNode[] = [];
  let at = 0;
  sorted.forEach((s, i) => {
    if (s.start > at) parts.push(body.slice(at, s.start));
    parts.push(<mark key={i}>{body.slice(s.start, s.end)}</mark>);
    at = s.end;
  });
  if (at < body.length) parts.push(body.slice(at));
  return parts;
}

type Pick11 = "provide" | "refuse" | "clarify";

/** The three § 11a letters, ready beforehand (prototype). A person still checks them; a lawyer checks a refusal. */
function letter11a(m: Mail, pick: Pick11, L: (cs: string, en: string) => string): string {
  const ref = m.ref || "";
  m = { ...m, recv: m.recv.replace(/\s+\d{1,2}:\d{2}$/, "") }; // a letter cites the day, not the minute
  const office = L("Úřad městyse Stonařov", "Stonařov Municipal Office");
  if (pick === "provide")
    return L(
      `Dobrý den,\n\nk Vaší žádosti č. ${ref} ze dne ${m.recv} ve věci „${m.subj}“ Vám sdělujeme, že ji vyřídíme běžným postupem podle zákona č. 106/1999 Sb. Požadované informace Vám poskytneme v zákonné lhůtě${m.due ? ", nejpozději do " + m.due : ""}.\n\nS pozdravem\n${office}`,
      `Hello,\n\nregarding your request no. ${ref} of ${m.recv} ("${m.subj}"), we will handle it in the usual way under Act No. 106/1999 Coll. You will receive the requested information within the legal deadline${m.due ? ", at the latest by " + m.due : ""}.\n\nKind regards\n${office}`,
    );
  if (pick === "clarify")
    return L(
      `Dobrý den,\n\nk Vaší žádosti č. ${ref} ze dne ${m.recv} ve věci „${m.subj}“ Vás podle § 14 odst. 5 písm. b) zákona č. 106/1999 Sb. žádáme o upřesnění. Ze žádosti není zřejmé, jaké konkrétní informace požadujete.\n\nUpřesněte prosím:\n– jakého období se žádost týká,\n– o jaké konkrétní dokumenty nebo údaje máte zájem.\n\nPokud žádost do 30 dnů od doručení této výzvy neupřesníte, bude podle zákona odmítnuta.\n\nS pozdravem\n${office}`,
      `Hello,\n\nregarding your request no. ${ref} of ${m.recv} ("${m.subj}"), under Section 14(5)(b) of Act No. 106/1999 Coll. we ask you to clarify it. It is not clear which specific information you are asking for.\n\nPlease tell us:\n– which period the request covers,\n– which specific documents or data you want.\n\nIf you do not clarify the request within 30 days of receiving this letter, it will be refused under the law.\n\nKind regards\n${office}`,
    );
  const reasons = (m.ind || []).filter((x) => x.side === "for").map((x) => "– " + x.t);
  return L(
    `ROZHODNUTÍ\n\n${office} jako povinný subjekt podle zákona č. 106/1999 Sb. rozhodl o žádosti č. ${ref} ze dne ${m.recv}, kterou podal(a) ${m.from}, takto:\n\nŽádost se podle § 11a zákona č. 106/1999 Sb. odmítá.\n\nOdůvodnění:\n${reasons.join("\n") || "– [úřad doplní]"}\nÚřad posoudil všechny okolnosti žádosti. Samotný tón žádosti nebyl důvodem k odmítnutí.\n\nPoučení:\nProti tomuto rozhodnutí lze podat odvolání do 15 dnů ode dne jeho doručení, a to prostřednictvím ${office.replace("Úřad", "Úřadu")}.\n\n[Návrh – před odesláním jej musí zkontrolovat právník.]`,
    `DECISION\n\n${office}, as the obliged body under Act No. 106/1999 Coll., has decided on request no. ${ref} of ${m.recv}, filed by ${m.from}, as follows:\n\nThe request is refused under Section 11a of Act No. 106/1999 Coll.\n\nReasons:\n${reasons.join("\n") || "– [the office will add]"}\nThe office considered all circumstances of the request. The tone of the request alone was not a reason for the refusal.\n\nRight to appeal:\nAn appeal against this decision may be filed within 15 days of its delivery, through ${office}.\n\n[Draft – a lawyer must check it before it is sent.]`,
  );
}

/** One § 11a letter that types itself out like the AI drafts do, with edit / reject / approve and the lawyer PDF.
 * Prototype: approve and reject only change what the screen shows (with a 5 s undo); nothing is sent. */
function Letter11a({ ctx, text, to, pick, requestId }: { ctx: Ctx; text: string; to: string; pick: Pick11; requestId?: string | null }) {
  const { L } = ctx.md;
  const [shown, setShown] = useState(0);
  const [val, setVal] = useState(text);
  const [editing, setEditing] = useState(false);
  const [status, setStatus] = useState<"draft" | "sent" | "rejected">("draft");
  useEffect(() => {
    const step = Math.max(3, Math.ceil(text.length / 70));
    let i = 0;
    const iv = setInterval(() => {
      i += step;
      setShown(Math.min(i, text.length));
      if (i >= text.length) clearInterval(iv);
    }, 25);
    return () => clearInterval(iv);
  }, [text]);
  const done = shown >= text.length;
  const title = pick === "provide" ? L("Odpověď žadateli", "Reply to the requester") : pick === "clarify" ? L("Žádost o upřesnění", "Request for clarification") : L("Návrh rozhodnutí o odmítnutí", "Draft refusal decision");
  return (
    <div className="draftbox" style={{ marginTop: 12 }}>
      <div className="dh">
        <span className="ai">
          <Ico n="spark" s={15} />
          {L("Připravila AI", "Prepared by AI")}
        </span>
        <span className="to">
          · {title} · {to}
        </span>
      </div>
      {editing ? (
        <textarea className="ed" value={val} aria-label={L("Text dopisu", "Letter text")} onChange={(e) => setVal(e.target.value)} />
      ) : (
        <div className={`draft ${done ? "" : "caret"}`} style={{ whiteSpace: "pre-wrap" }}>
          {done ? val : text.slice(0, shown)}
        </div>
      )}
      {done ? (
        status === "draft" ? (
          <div className="btnrow l11acts">
            {requestId ? (
              <button
                type="button"
                className="btn"
                onClick={() =>
                  void inbox
                    .misusePdf(requestId)
                    .then(() => ctx.note(L("PDF staženo", "PDF downloaded"), L("Podklad pro právníka", "For the lawyer")))
                    .catch((e) => ctx.fail(L("PDF se nepodařilo stáhnout", "PDF download failed"), e))
                }
              >
                <Ico n="doc" s={15} />
                {L("Stáhnout PDF pro právníka", "Download PDF for the lawyer")}
              </button>
            ) : null}
            <span className="sp" />
            <button type="button" className="btn" onClick={() => setEditing((x) => !x)}>
              {editing ? L("Hotovo", "Done") : L("Upravit", "Edit")}
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                setEditing(false);
                setStatus("rejected");
                ctx.log(L("§ 11a: návrh zamítnut", "§ 11a: draft rejected"));
                ctx.toast(L("Zamítnuto", "Rejected"), L("Návrh se nepoužije", "The draft is not used"), 5, undefined, () => setStatus("draft"));
              }}
            >
              {L("Zamítnout", "Reject")}
            </button>
            <button
              type="button"
              className="btn pri"
              onClick={() => {
                setEditing(false);
                setStatus("sent");
                ctx.log(L("§ 11a: schváleno a odesláno – ", "§ 11a: approved and sent – ") + to);
                ctx.toast(L("Schváleno", "Approved"), L("Odesláno (jen ukázka)", "Sent (demo only)"), 5, undefined, () => setStatus("draft"));
              }}
            >
              {L("Schválit a odeslat", "Approve and send")}
            </button>
          </div>
        ) : (
          <Reason tone={status === "sent" ? "grn" : "amb"}>
            {status === "sent" ? L("Schváleno – odesláno (jen ukázka).", "Approved – sent (demo only).") : L("Návrh zamítnut – nic se neodeslalo.", "Draft rejected – nothing was sent.")}
          </Reason>
        )
      ) : null}
    </div>
  );
}

function MailDetail({ ctx, m }: { ctx: Ctx; m: Mail }) {
  const { S, md, render, log } = ctx;
  const { L } = md;
  const d = S.d11[m.id];
  const fids = md.mailFids(m);
  const l = md.left15(m);
  const missing = (m.qs || []).filter((q) => !q.fid && q.f === "outstanding" && m.id !== "m8" && !(m.live && m.draft));
  const threat = (m.live?.triggerSpans || []).some((s) => s.label === "threat" || s.label === "family");
  const blocked = !!m.live?.blockedReason;
  const [revInstr, setRevInstr] = useState("");
  const [pick11, setPick11] = useState<Pick11 | null>(null);
  const open11 = !!m.ind?.some((x) => x.side === "for" && (m.live?.indicatorStatus?.[x.id] || "suggested") !== "rejected");
  return (
    <>
      <div className="meta">
        {[m.ref, m.live?.fromEmail, L("přijato ", "received ") + m.recv, m.due ? L("odpovědět do " + m.due + (l != null ? " (zbývá " + l + " dní)" : ""), "reply by " + m.due + (l != null ? " (" + l + " days left)" : "")) : null]
          .filter(Boolean)
          .join(" · ")}
        {m.link ? (
          <>
            {" · "}
            <button type="button" className="lnk" onClick={() => ctx.select(m.link!)}>
              {L("souvisí s: ", "related: ") + M(m.link).subj}
            </button>
          </>
        ) : null}
      </div>
      {threat ? <Reason tone="red">{L("Výhrůžka nebo soukromé údaje – neodpovídejte. E-mail nechte jako důkaz.", "Threat or private data – do not reply. Keep the e-mail as evidence.")}</Reason> : null}
      {blocked ? <Reason tone="red">{m.live!.blockedReason}</Reason> : null}
      {/* Live mail: the row header already shows the reason (severity_reason), so the grey box would repeat it. */}
      {m.live ? null : <Reason tone={m.ind && m.ind.length && m.w11left === 0 ? "red" : ""}>{L(m.why[0], m.why[1])}</Reason>}
      {m.live?.markers?.length ? (
        <div className="fine">
          {m.live.markers.map((x) => x.label + ": " + x.text).join(" · ")}
          {" · "}
          {L("Samotný tón není důvod k odmítnutí.", "Tone alone is never a reason to refuse.")}
        </div>
      ) : null}
      {m.body && m.live ? (
        <div className="origmail">
          <div className="omh">
            <Ico n="mail" s={15} />
            <b>{L("Původní e-mail", "Original e-mail")}</b>
            <span className="fine">· {m.from}</span>
          </div>
          <pre className="omb">{highlightBody(m.body, m.live.triggerSpans)}</pre>
        </div>
      ) : null}
      {threat && m.live ? (
        <div className="btnrow">
          <button
            type="button"
            className="btn"
            onClick={() =>
              void inbox
                .evidencePdf(m.live!.emailId)
                .then(() => ctx.note(L("PDF staženo", "PDF downloaded"), L("Záznam pro policii", "Evidence for the police")))
                .catch((e) => ctx.fail(L("PDF se nepodařilo stáhnout", "PDF download failed"), e))
            }
          >
            <Ico n="doc" s={15} />
            {L("Stáhnout záznam pro policii (PDF)", "Download evidence for the police (PDF)")}
          </button>
        </div>
      ) : null}
      {m.src === "paper" ? (
        <div className="card">
          <h3 className="qh">{L("Sedí datum doručení?", "Is the delivery date right?")}</h3>
          <div>
            {L("Dopis z podatelny zapsaný ručně. Doručeno", "Paper letter entered by hand. Delivered")} <b>12. 11. 2026</b> – {L("od toho běží lhůty.", "deadlines run from this date.")}
          </div>
          <label className="chk">
            <input
              type="checkbox"
              checked={!!S.dlOk[m.id]}
              onChange={(e) => {
                S.dlOk[m.id] = e.target.checked;
                if (e.target.checked) log(L("Potvrzeno datum doručení dopisu ", "Delivery date confirmed for ") + m.ref);
                render();
              }}
            />{" "}
            {L("Ano, souhlasí s razítkem podatelny", "Yes, it matches the registry stamp")}
          </label>
        </div>
      ) : null}
      {m.ind && m.ind.some((x) => x.side === "for" && (m.live?.indicatorStatus?.[x.id] || "suggested") !== "rejected") ? (
        <div className="card">
          <h3 className="qh">{L("Je to zneužití práva na informace (§ 11a)?", "Is this an abuse of the right to information (§ 11a)?")}</h3>
          <div>{m.live?.notice || L("Doporučujeme odpovědět běžně – převažují důvody proti.", "We recommend answering normally – the reasons against prevail.")}</div>
          {m.live && !m.live.canRefuse ? <div className="fine">{L("7 dní uplynulo – lze jen odpovědět.", "The 7 days have passed – you can only answer.")}</div> : null}
          {m.live ? (
            <>
              {/* Prototype: the three letters are ready beforehand; a click only "types" the chosen one. */}
              <div className="btnrow">
                {(
                  [
                    ["provide", L("Odpovědět běžně", "Answer normally")],
                    ["refuse", L("Připravit odmítnutí", "Prepare a refusal")],
                    ["clarify", L("Požádat o upřesnění", "Ask for clarification")],
                  ] as const
                ).map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    className={`btn ${pick11 === k ? "pri" : ""}`}
                    aria-pressed={pick11 === k}
                    onClick={() => {
                      setPick11(k);
                      log(L("§ 11a: ", "§ 11a: ") + label);
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {pick11 ? <Letter11a key={pick11} ctx={ctx} text={letter11a(m, pick11, L)} to={m.from} pick={pick11} requestId={m.live.requestId} /> : null}
            </>
          ) : (
            <div className="btnrow">
              {(
                [
                  ["continue", L("Odpovědět běžně", "Answer normally")],
                  ["start", L("Připravit odmítnutí", "Prepare a refusal")],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  className={`btn ${d === k ? "pri" : ""}`}
                  aria-pressed={d === k}
                  onClick={() => {
                    S.d11[m.id] = k;
                    log(k === "start" ? L("§ 11a: připravit rozhodnutí o odmítnutí", "§ 11a: prepare refusal decision") : L("§ 11a: odpovědět běžně", "§ 11a: answer normally"));
                    render();
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          <More ctx={ctx} k={m.id + ".11a"} label={L("Proč?", "Why?")}>
            <div className="ind">
              <div>
                <div className="hd" style={{ color: "var(--amb)" }}>
                  {L("Svědčí pro § 11a", "Points to § 11a")}
                </div>
                <ul>
                  {m.ind
                    .filter((x) => x.side === "for")
                    .map((x) => {
                      const st = m.live?.indicatorStatus?.[x.id] || "suggested";
                      return (
                        <li key={x.id}>
                          {x.t} {x.lb ? <span className="pill amb">{x.lb}</span> : null}
                          {x.x ? <div className="fine">„{x.x}“</div> : null}
                          {m.live?.requestId && st === "suggested" ? (
                            <div className="btnrow" style={{ marginTop: 4 }}>
                              <button
                                type="button"
                                className="btn"
                                onClick={() =>
                                  void inbox
                                    .patchMisuse(m.live!.requestId!, [{ id: x.id, status: "confirmed" }])
                                    .then(() => ctx.reload())
                                    .catch((e) => ctx.fail(L("Uložení se nepodařilo", "Save failed"), e))
                                }
                              >
                                {L("Ano, je to důvod", "Yes, it is a reason")}
                              </button>
                              <button
                                type="button"
                                className="btn"
                                onClick={() =>
                                  void inbox
                                    .patchMisuse(m.live!.requestId!, [{ id: x.id, status: "rejected" }])
                                    .then(() => ctx.reload())
                                    .catch((e) => ctx.fail(L("Uložení se nepodařilo", "Save failed"), e))
                                }
                              >
                                {L("Ne, není to důvod", "No, it is not")}
                              </button>
                            </div>
                          ) : st !== "suggested" ? (
                            <span className="pill">{st === "confirmed" ? L("potvrzeno", "confirmed") : L("zamítnuto", "rejected")}</span>
                          ) : null}
                        </li>
                      );
                    })}
                </ul>
              </div>
              <div>
                <div className="hd" style={{ color: "var(--grn)" }}>
                  {L("Svědčí proti", "Points against")}
                </div>
                <ul>
                  {m.ind
                    .filter((x) => x.side === "against")
                    .map((x) => (
                      <li key={x.id}>{x.t}</li>
                    ))}
                </ul>
              </div>
            </div>
            <div className="fine">{L("AI žádost nikdy sama neodmítne. Rozhoduje člověk.", "The AI never refuses a request by itself. A person decides.")}</div>
            {m.live?.law?.length ? (
              <More ctx={ctx} k={m.id + ".law"} label={L("Co přesně říká zákon", "What the law says exactly")}>
                <ul>
                  {m.live.law.map((x, i) => (
                    <li key={i}>
                      <b>{x.legal_basis}</b>
                      <div className="fine">{x.text}</div>
                    </li>
                  ))}
                </ul>
              </More>
            ) : null}
          </More>
          {m.live?.decision?.letter ? (
            <div className="draftbox" style={{ marginTop: 10 }}>
              <div className="dh">
                <span className="ai">
                  <Ico n="law" s={15} />
                  {L("Dopis / rozhodnutí", "Letter / decision")}
                </span>
              </div>
              <div className="draft">{m.live.decision.letter}</div>
              <div className="fine">{L("Právník to musí zkontrolovat.", "A lawyer must check it.")}</div>
              <button
                type="button"
                className="btn"
                onClick={() =>
                  void inbox
                    .misusePdf(m.live!.requestId!)
                    .then(() => ctx.note(L("PDF staženo", "PDF downloaded"), "§ 11a"))
                    .catch((e) => ctx.fail(L("PDF se nepodařilo stáhnout", "PDF download failed"), e))
                }
              >
                {L("Stáhnout PDF pro právníka", "Download PDF for the lawyer")}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
      {missing.length && d !== "start" && !(m.live && open11) ? (
        <div className="card">
          <h3 className="qh">{missing.length === 1 ? L("Na jednu otázku chybí odpověď", "One question has no answer") : L("Na " + missing.length + " otázky chybí odpověď", missing.length + " questions have no answer")}</h3>
          {missing.map((q) => {
            const k = m.id + "." + q.n;
            return (
              <div key={q.n} className="stack" style={{ marginTop: 4 }}>
                <div>{q.t}</div>
                <textarea
                  className="inp"
                  value={S.man[k] || ""}
                  aria-label={L("Odpověď na otázku ", "Answer to question ") + q.n}
                  placeholder={L("Napište odpověď, např.: Vedení strávilo jednáním s investorem v roce 2026 celkem 12 hodin.", "Write the answer, e.g.: Leadership spent 12 hours in 2026 meeting the investor.")}
                  onChange={(e) => {
                    S.man[k] = e.target.value;
                    render();
                  }}
                />
                <label className="chk">
                  <input
                    type="checkbox"
                    checked={S.mkFact[k] !== false}
                    onChange={(e) => {
                      S.mkFact[k] = e.target.checked;
                      render();
                    }}
                  />{" "}
                  {L("Uložit jako veřejný fakt – příště odpovíme sami", "Save as a public fact – next time we answer by ourselves")}
                </label>
              </div>
            );
          })}
        </div>
      ) : null}
      {d === "start" ? (
        <div className="draftbox">
          <div className="dh">
            <span className="ai">
              <Ico n="law" s={15} />
              {L("Návrh rozhodnutí", "Draft decision")}
            </span>
            <span className="sp" />
            {!m.live ? <span className="demo">{L("ukázka", "demo")}</span> : null}
          </div>
          <div className="draft">
            {m.live?.decision?.letter ||
              `Rozhodnutí o odmítnutí žádosti č. ${m.ref}\npodle § 11a odst. 1 písm. b) zákona č. 106/1999 Sb.\n\nOdůvodnění: [úřad doplní]\nPoučení o odvolání: [standardní text]`}
          </div>
          {m.live?.requestId ? (
            <div className="btnrow">
              <button
                type="button"
                className="btn"
                disabled={!m.live.canRefuse}
                onClick={() =>
                  void inbox
                    .misuseDecide(m.live!.requestId!, "refuse_part", S.man[m.id + ".refuse"] || undefined)
                    .then(() => ctx.reload())
                    .catch((e) => ctx.fail(L("§ 11a se nepodařilo uložit", "§ 11a could not be saved"), e))
                }
              >
                {L("Odmítnout část", "Refuse in part")}
              </button>
            </div>
          ) : null}
        </div>
      ) : threat || (m.live && open11) ? null : m.cat === "info_request" || m.cat === "follow_up" ? (
        <>
          {!m.draft && m.live && !m.live.approvalId ? (
            <div className="card">
              <button
                type="button"
                className="btn pri"
                disabled={!!S.busy[m.id]}
                onClick={() => {
                  S.busy[m.id] = true;
                  render();
                  void inbox
                    .draftReply(m.live!.emailId)
                    .then(() => ctx.reload())
                    .catch((e) => ctx.fail(L("Návrh se nepodařilo připravit", "Draft failed"), e))
                    .finally(() => {
                      S.busy[m.id] = false;
                      render();
                    });
                }}
              >
                {L("Připravit odpověď", "Prepare a reply")}
              </button>
            </div>
          ) : (
            <DraftBox ctx={ctx} k={m.id} text={md.mailDraft(m)} fids={fids} to={m.from} />
          )}
          {m.live?.evidence?.length ? (
            <div className="card flat">
              <h3 className="qh">{L("Zdroje odpovědi", "Reply sources")}</h3>
              <ul>
                {m.live.evidence.map((e, i) => (
                  <li key={i}>
                    <b>{e.label || L("Zdroj", "Source")}</b>
                    {e.excerpt ? <div className="fine">{e.excerpt}</div> : null}
                    {e.url ? (
                      <a className="fref" href={e.url.startsWith("http") ? e.url : undefined} onClick={(ev) => {
                        if (e.url?.startsWith("/facts/")) {
                          ev.preventDefault();
                          ctx.go("facts");
                        }
                      }}>
                        {e.url}
                      </a>
                    ) : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {/* not after the reply went out (Odesláno): there is nothing left to edit */}
          {m.live?.approvalId && !blocked && !["sent", "sent_demo", "approved"].includes(m.live.replyStatus || "") && m.pile !== "done" ? (
            <div className="card">
              <h3 className="qh">{L("Upravit pomocí AI", "Edit with AI")}</h3>
              <input className="inp" value={revInstr} placeholder={L("Např. zkrať odpověď", "E.g. make the reply shorter")} onChange={(e) => setRevInstr(e.target.value)} />
              <button
                type="button"
                className="btn"
                disabled={!revInstr.trim() || !!S.busy[m.id + ".rev"]}
                onClick={() => {
                  S.busy[m.id + ".rev"] = true;
                  render();
                  void inbox
                    .reviseCard(m.live!.approvalId!, revInstr.trim(), S.txt[m.id] ?? m.draft)
                    .then((r) => {
                      S.txt[m.id] = r.text;
                      if (!r.ok) ctx.note(L("Číslo není ve faktech", "A number is not in the facts"), r.unsupported.map((u) => u.text || "").join(", "));
                      else ctx.note(L("Návrh upraven", "Draft revised"), "");
                      render();
                    })
                    .catch((e) => ctx.fail(L("Úprava AI selhala", "AI revise failed"), e))
                    .finally(() => {
                      S.busy[m.id + ".rev"] = false;
                      render();
                    });
                }}
              >
                {L("Upravit návrh", "Revise draft")}
              </button>
            </div>
          ) : null}
        </>
      ) : m.cat === "spam" ? (
        <Reason tone="amb">{L("Reklama, není potřeba nic dělat.", "Advert – nothing to do.")}</Reason>
      ) : null}
      <div className="card flat">
        <More ctx={ctx} k={m.id + ".qs"} label={m.qs ? L("Co žádá a odpovědi z faktů", "What they ask and fact-based answers") : L("Co žádá", "What they ask")}>
          <p style={{ marginTop: 0 }}>{m.sum}</p>
          {(m.qs || []).map((q) => {
            const fd = FIND[q.f] || FIND.outstanding;
            const cv = COV[q.c] || COV.no_source;
            return (
              <div className="q" key={q.n}>
                <span className="num">{q.n}</span>
                <div>
                  <div className="qt">{q.t}</div>
                  <div className="qs">
                    <span className={`pill ${fd[2] === "green" ? "grn" : fd[2] === "yellow" ? "amb" : "blu"}`}>{L(fd[0], fd[1])}</span>
                    <span className="pill">{L(cv[0], cv[1])}</span>
                    {q.fid ? <FChip ctx={ctx} fid={q.fid} i={fids.indexOf(q.fid)} /> : null}
                  </div>
                  {q.fid || q.a ? <div className="qa">{q.a}</div> : null}
                  {!q.fid && m.id === "m8" && q.f === "outstanding" ? <div className="qa">{L("Údaj má účetní. Vytvořen úkol: „Čerpání k 31. 10. 2026“.", 'The accountant holds it. Task created: "Spending at 31 Oct 2026".')}</div> : null}
                  {q.f === "uncertain" ? <div className="qa">{L("Otázka je nejasná – do odpovědi se přidá žádost o upřesnění.", "The question is unclear – a clarification request is added to the reply.")}</div> : null}
                </div>
              </div>
            );
          })}
        </More>
      </div>
      {m.live?.replyStatus === "sent_demo" ? <Reason tone="grn">{L("Odesláno (jen ukázka).", "Sent (demo only).")}</Reason> : null}
      {m.live?.replyStatus === "sent" ? <Reason tone="grn">{L("Odesláno e-mailem.", "Sent by e-mail.")}</Reason> : null}
      {m.live?.replyStatus === "approved" ? <Reason tone="grn">{L("Schváleno.", "Approved.")}</Reason> : null}
      {m.pile === "done" && !m.live?.replyStatus ? <Reason tone="grn">{L("Vyřízeno. ", "Handled. ") + m.sum}</Reason> : null}
    </>
  );
}

function Marked({ x, span }: { x: string; span?: string }) {
  if (!span) return <>{x}</>;
  const i = x.indexOf(span);
  if (i < 0) return <>{x}</>;
  return (
    <>
      {x.slice(0, i)}
      <mark>{span}</mark>
      {x.slice(i + span.length)}
    </>
  );
}

function SocDetail({ ctx, s, done }: { ctx: Ctx; s: Soc; done: boolean }) {
  const { S, md, render } = ctx;
  const { L } = md;
  const red = s.cat === "threat" || s.cat === "private_info" || s.kind === "page";
  const crit = s.cat === "criticism" || s.cat === "rude_political";
  const pf = S.proof.filter((p) => p.key === s.id);
  const [cat, setCat] = useState(s.cat);
  return (
    <>
      <Reason tone={red ? "red" : crit ? "grn" : "amb"}>
        {s.why}
        {crit ? " " + L("Kritika i hrubý politický názor zůstávají viditelné.", "Criticism and rude political opinions stay visible.") : ""}
      </Reason>
      <div className="card">
        <div className="comment">
          <div className="ch">
            <b>{s.who}</b>
            <span>·</span>
            <span>
              {s.live
                ? L("pod příspěvkem stránky", "under a post on") + " " + (s.live.pageName || s.post)
                : L("pod příspěvkem", "under post") + " „" + s.post + "“"}
            </span>
            <span className="sp" />
            <span>{s.time}</span>
          </div>
          <div>
            <Marked x={s.x} span={s.span} />
          </div>
        </div>
        <div className="qs" style={{ marginTop: 10 }}>
          <span className={`pill ${red ? "red" : ""}`}>{SCAT[s.cat] ? L(SCAT[s.cat][0], SCAT[s.cat][1]) : L("Napodobenina stránky", "Lookalike page")}</span>
          {s.conf && s.conf !== "—" ? (
            <span className="pill">
              {L("jistota", "confidence")}: {md.conf(s.conf)}
            </span>
          ) : null}
          {s.fid ? <FChip ctx={ctx} fid={s.fid} /> : null}
          {s.live?.postUrl ? (
            <a className="fref" href={s.live.postUrl} target="_blank" rel="noopener noreferrer">
              <Ico n="link" s={12} /> {L("otevřít příspěvek", "open the post")}
            </a>
          ) : s.live?.demoPost ? (
            <span className="pill" title={L("Ukázková data – na Facebooku tento příspěvek neexistuje.", "Demo data – this post does not exist on Facebook.")}>
              {L("ukázkový příspěvek", "demo post")}
            </span>
          ) : null}
        </div>
        {s.live && !done ? (
          <More ctx={ctx} k={s.id + ".cat"} label={L("Zařazeno špatně?", "Sorted wrongly?")}>
            <div className="btnrow" style={{ marginTop: 0 }}>
              <select className="inp" style={{ maxWidth: 280 }} value={cat} aria-label={L("Kategorie", "Category")} onChange={(e) => setCat(e.target.value)}>
                {api.CATEGORIES.map((k) => (
                  <option key={k} value={k}>
                    {L(SCAT[k][0], SCAT[k][1])}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="btn"
                disabled={cat === s.cat || !!S.busy[s.id]}
                onClick={async () => {
                  S.busy[s.id] = true;
                  render();
                  try {
                    await api.decide(s.live!.commentId, "change_category", cat as api.SocialCategory);
                    ctx.log(L("Změněna kategorie komentáře na ", "Changed comment category to ") + L(SCAT[cat][0], SCAT[cat][1]));
                    await ctx.reload();
                  } catch (e) {
                    ctx.fail(L("Kategorii se nepodařilo změnit", "The category was not changed"), e);
                  } finally {
                    S.busy[s.id] = false;
                    render();
                  }
                }}
              >
                {L("Přeřadit", "Re-sort")}
              </button>
            </div>
          </More>
        ) : null}
      </div>
      {pf.length ? (
        <div className="card">
          <h3>
            <Ico n="shield" s={14} />
            {L("Spis důkazů", "Proof file")}
          </h3>
          {pf.map((p) => (
            <div key={p.h} style={{ fontSize: 14 }}>
              {p.t} · {L("snímek, text, odkaz, čas", "screenshot, text, link, time")}
            </div>
          ))}
        </div>
      ) : null}
    </>
  );
}

function ClaimDetail({ ctx, c, done }: { ctx: Ctx; c: Claim; done: boolean }) {
  const { S, md, render } = ctx;
  const { L } = md;
  const n = c.n();
  const fids = md.claimFids(c);
  const d = md.claimDraft(c);
  const busy = !!S.busy[c.id];

  async function makeDraft(tone: api.Tone) {
    if (!c.live) return;
    S.busy[c.id] = true;
    render();
    try {
      const nd = await api.redraft(c.live.groupId, tone);
      // Keep prior tone variants so switching back is instant if reload is slow.
      c.d = { ...c.d, [nd.tone]: nd.text };
      c.live.draft = nd;
      c.fids = nd.fact_proofs.map((p) => p.fact_id);
      c.missing = false;
      delete S.txt[c.id];
      S.typed[c.id] = false;
      S.tone[c.id] = tone;
      ctx.log(L("AI připravila odpověď: ", "AI drafted a reply: ") + c.title);
      render();
      await ctx.reload();
      // Reload rebuilds claims from the newest draft — restore sibling tone texts we already fetched.
      const again = store.claims.find((x) => x.id === c.id);
      if (again) {
        again.d = { ...c.d, ...again.d, [nd.tone]: nd.text };
        S.tone[again.id] = tone;
      }
    } catch (e) {
      ctx.fail(L("Odpověď se nepodařilo připravit", "The reply could not be drafted"), e);
    } finally {
      S.busy[c.id] = false;
      render();
    }
  }

  return (
    <>
      <Reason tone={c.missing || c.fair ? "amb" : ""}>
        {c.missing
          ? c.live
            ? L("K tomuto tvrzení zatím není odpověď. AI ji připraví jen z ověřených faktů obce.", "No reply for this claim yet. The AI drafts one only from the town's checked facts.")
            : L("Žádný fakt neříká, kolik hřiště stálo. AI si čísla nevymýšlí – doplňte fakt a odpověď se připraví sama.", "No fact says what the playground cost. The AI never invents numbers – add the fact and the reply is prepared.")
          : c.fair
            ? L("Tvrzení je zčásti pravdivé. Odpověď to otevřeně přizná a doplní celý kontext.", "The claim is partly true. The reply admits it and gives the full context.")
            : L("Stejné tvrzení se opakuje v " + n + " komentářích. Stačí schválit jednu odpověď z faktů.", "The same claim repeats in " + n + " comments. Approve one fact-based reply.")}
      </Reason>
      <div className="card">
        <h3 className="qh">{L("Co lidé píšou", "What people write")}</h3>
        <div className="stack">
          {c.samples.slice(0, 3).map((x, si) => (
            <div key={si} className="comment">
              <div className="ch">
                <b>{x[0]}</b>
              </div>
              <div>{x[1]}</div>
            </div>
          ))}
        </div>
        {n > Math.min(3, c.samples.length) ? (
          <div className="fine">
            + {n - Math.min(3, c.samples.length)} {L("dalších podobných", "more like these")}
          </div>
        ) : null}
      </div>
      {c.live && c.missing && !done ? (
        <div className="card">
          <h3 className="qh">{L("Připravit odpověď z faktů?", "Draft a fact-based reply?")}</h3>
          <div className="btnrow" style={{ marginTop: 0 }}>
            <button type="button" className="btn" disabled={busy} onClick={() => void makeDraft("neutral")}>
              <Ico n="spark" s={15} />
              {busy ? L("Připravuji…", "Drafting…") : L("Připravit odpověď", "Draft a reply")}
            </button>
          </div>
        </div>
      ) : null}
      {!c.live && c.missing && !S.newFacts.some((f) => f.claim === c.id) ? (
        <div className="card">
          <h3 className="qh">{L("Doplňte fakt", "Add a fact")}</h3>
          <div className="stack">
            <input
              className="inp"
              value={S.nf.title}
              aria-label={L("Název", "Title")}
              onChange={(e) => {
                S.nf.title = e.target.value;
                render();
              }}
            />
            <textarea
              className="inp"
              value={S.nf.text}
              placeholder={L("Např. Hřiště u školy stálo … Kč, z toho dotace …", "E.g. The school playground cost … CZK, of which subsidy …")}
              aria-label={L("Text faktu", "Fact text")}
              onChange={(e) => {
                S.nf.text = e.target.value;
                render();
              }}
            />
            <input
              className="inp"
              value={S.nf.src}
              placeholder={L("Zdroj (odkaz na usnesení, smlouvu…)", "Source (link to resolution, contract…)")}
              aria-label={L("Zdroj", "Source")}
              onChange={(e) => {
                S.nf.src = e.target.value;
                render();
              }}
            />
            <div>
              <button
                type="button"
                className="btn"
                disabled={!S.nf.text.trim()}
                onClick={() => {
                  ctx.publishFact(S.nf.title.trim() || c.title, S.nf.text.trim().replace(/\.?$/, "."), "fb", c.id);
                  S.typed[c.id] = false;
                  render();
                }}
              >
                {L("Zveřejnit fakt", "Publish fact")}
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {d ? (
        <DraftBox
          ctx={ctx}
          k={c.id}
          text={d}
          fids={fids}
          to={L("veřejná odpověď na ", "public reply to ") + commentsLabel(n, ctx.lang)}
          tones={done ? null : c.live ? ["neutral", "warm", "brief"] : !c.missing && c.d.warm ? (Object.keys(c.d) as api.Tone[]) : null}
          tone={c.live ? (c.live.draft?.tone ?? "neutral") : undefined}
          onTone={c.live ? (t) => void makeDraft(t) : undefined}
          onRestore={c.live ? () => void makeDraft(c.live!.draft?.tone ?? "neutral") : undefined}
          busy={busy}
        />
      ) : null}
      {c.live?.draft ? <DraftFacts ctx={ctx} c={c} done={done} onRegenerate={() => void makeDraft(c.live!.draft?.tone ?? "neutral")} busy={busy} /> : null}
      {c.live && applied.get(c.live.groupId) ? <AppliedCard ctx={ctx} r={applied.get(c.live.groupId)!} /> : null}
      {c.live && !done ? <DraftHistory ctx={ctx} c={c} /> : null}
    </>
  );
}

const DSTATUS: Record<string, [string, string]> = {
  draft: ["koncept", "draft"],
  blocked: ["zablokováno", "blocked"],
  pending_approval: ["čeká na schválení", "waiting for approval"],
  approved: ["odesláno", "sent"],
  rejected: ["zahozeno", "dropped"],
};

/** Number check, model and state of the live draft, a fresh draft on request, and every source in full. */
function DraftFacts({ ctx, c, done, onRegenerate, busy }: { ctx: Ctx; c: Claim; done: boolean; onRegenerate: () => void; busy: boolean }) {
  const { md } = ctx;
  const { L } = md;
  const d = c.live!.draft!;
  const ok = d.number_check_passed && d.status !== "blocked";
  const editing = !!ctx.S.edit[c.id] || ctx.S.txt[c.id] != null;
  return (
    <div className="card flat">
      <div className="dstat" style={{ border: 0, padding: 0 }}>
        <span className={editing ? "" : ok ? "ok" : "bad"}>
          {editing
            ? L("Zkontroluji po uložení", "I’ll check after you save")
            : ok
              ? L("Čísla v pořádku", "Numbers OK")
              : L("Čísla zablokována", "Numbers blocked")}
        </span>
        <span>·</span>
        <span>{DSTATUS[d.status] ? L(DSTATUS[d.status][0], DSTATUS[d.status][1]) : d.status}</span>
        <span className="sp" />
        {!done ? (
          <button type="button" className="btn" style={{ height: 32 }} disabled={busy} onClick={onRegenerate}>
            <Ico n="spark" s={14} />
            {L("Nový návrh", "Regenerate")}
          </button>
        ) : null}
      </div>
      {d.fact_proofs.length ? (
        <More ctx={ctx} k={c.id + ".src"} label={L("Zdroje", "Sources") + " (" + d.fact_proofs.length + ")"}>
          <ul className="srclist" style={{ margin: 0, paddingLeft: 18 }}>
            {d.fact_proofs.map((f, i) => (
              <li key={i}>
                <b>
                  {f.document_ref ? f.document_ref + " · " : ""}
                  {f.title}
                </b>
                <div className="st">{f.statement}</div>
                {f.source_url ? (
                  <a href={f.source_url} target="_blank" rel="noopener noreferrer">
                    {L("Otevřít na stonarov.cz", "Open on stonarov.cz")}
                  </a>
                ) : null}
              </li>
            ))}
          </ul>
        </More>
      ) : null}
    </div>
  );
}

const SEND: Record<string, [string, string]> = {
  sent_demo: ["simulace", "simulated"],
  sent_live: ["odesláno (sociální útok)", "posted (social media attack)"],
  skipped_no_target: ["přeskočeno (není kam)", "skipped (no target)"],
  failed: ["selhalo", "failed"],
  recorded: ["zapsáno", "recorded"],
};

/** What happened under each comment after the group reply was approved. */
function AppliedCard({ ctx, r }: { ctx: Ctx; r: api.ApplyResult }) {
  const { L } = ctx.md;
  return (
    <div className="card">
      <h3 className="qh">
        {r.facebook_live
          ? L("Odesláno živě · sociální útok · ", "Posted LIVE · social media attack · ") + commentsLabel(r.applied_count, ctx.lang)
          : L("Použito u ", "Applied to ") + commentsLabel(r.applied_count, ctx.lang) + L(" (simulace)", " (simulated)")}
      </h3>
      <div className="fine" style={{ marginTop: 0 }}>
        {r.notes}
        {r.skipped_count ? " · " + L("přeskočeno: ", "skipped: ") + r.skipped_count : ""}
      </div>
      <ul className="sendlog">
        {r.applied.map((a) => (
          <li key={a.comment_id}>
            <b>{a.author_name || L("Účet", "Account")}</b> · {SEND[a.send_status] ? L(SEND[a.send_status][0], SEND[a.send_status][1]) : a.send_status}
            {a.graph_id ? " · " + a.graph_id : ""}
            {a.detail ? " – " + a.detail : ""}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Earlier drafts of one claim group (GET /drafts?claim_group_id=…), only on request. */
function DraftHistory({ ctx, c }: { ctx: Ctx; c: Claim }) {
  const { md, S } = ctx;
  const { L } = md;
  const [list, setList] = useState<api.ReplyDraft[] | null>(null);
  const open = !!S.why[c.id + ".hist"];
  useEffect(() => {
    if (open && c.live) api.drafts(c.live.groupId).then(setList).catch(() => setList([]));
  }, [open, c.live, c.live?.draft?.id]);
  const status: Record<string, [string, string]> = {
    draft: ["koncept", "draft"],
    blocked: ["zablokováno", "blocked"],
    pending_approval: ["čeká na schválení", "waiting for approval"],
    approved: ["odesláno", "sent"],
    rejected: ["zahozeno", "dropped"],
  };
  return (
    <div className="card flat">
      <More ctx={ctx} k={c.id + ".hist"} label={L("Dřívější návrhy", "Earlier drafts")}>
        {list == null ? (
          <div className="fine">{L("Načítám…", "Loading…")}</div>
        ) : (
          <div className="stack">
            {list.map((d) => (
              <div key={d.id} className="comment">
                <div className="ch">
                  <b>{when(d.created_at)}</b>
                  <span>· {{ neutral: L("věcně", "neutral"), warm: L("vlídně", "warm"), brief: L("stručně", "brief") }[d.tone]}</span>
                  <span className="sp" />
                  <span className={`pill ${d.status === "blocked" ? "red" : d.status === "approved" ? "grn" : ""}`}>{L(status[d.status][0], status[d.status][1])}</span>
                </div>
                <div>{d.text}</div>
              </div>
            ))}
          </div>
        )}
      </More>
    </div>
  );
}

const SEV: Record<string, [string, string, string]> = { critical: ["vážné", "critical", "red"], rising: ["sílí", "rising", "amb"], watch: ["sledovat", "watch", ""] };

const KIND: Record<string, [string, string]> = {
  unofficial_page: ["neoficiální stránka", "unofficial page"],
  direct_danger: ["přímé nebezpečí", "direct danger"],
  mayor_target: ["míří na vedení", "targets leadership"],
  escalation_path: ["sílící tón", "escalating tone"],
  campaign_cluster: ["Možný koordinovaný vzor", "Possible coordinated pattern"],
};
const REC: Record<string, [string, string]> = {
  monitor: ["sledovat", "monitor"],
  prepare_proof: ["připravit důkazy", "prepare proof"],
  escalate_hide: ["předat a skrýt", "escalate and hide"],
  draft_fact_reply: ["odpovědět z faktů", "reply from facts"],
};

function WarnDetail({ ctx, w }: { ctx: Ctx; w: api.EarlyThreats }) {
  const { S, md, render } = ctx;
  const { L } = md;
  async function rescan() {
    S.busy.rescan = true;
    render();
    try {
      store.warn = await api.earlyThreats();
      store.camp = null;
      ctx.log(L("Nově prověřeno včasné varování", "Early warning scanned again"));
    } catch (e) {
      ctx.fail(L("Prověření se nepodařilo", "The scan failed"), e);
    } finally {
      S.busy.rescan = false;
      render();
    }
  }
  return (
    <>
      <div className="meta">
        {L("prověřeno komentářů", "comments scanned")}: {w.comments_scanned} · {when(w.scanned_at)}{" "}
        <button type="button" className="lnk" disabled={!!S.busy.rescan} onClick={() => void rescan()}>
          {S.busy.rescan ? L("prověřuji…", "scanning…") : L("prověřit znovu", "rescan")}
        </button>
      </div>
      <Reason tone={w.critical ? "red" : "amb"}>{w.headline}</Reason>
      <div className="stats" style={{ marginBottom: 12 }}>
        <Stat label={L("Vážné", "Critical")} value={w.critical} hot={w.critical > 0} />
        <Stat label={L("Sílí", "Rising")} value={w.rising} />
        <Stat label={L("Sledovat", "Watch")} value={w.watch} />
      </div>
      {w.signals.filter((s) => s.kind !== "unofficial_page").map((s, i) => {
        const k = "warn." + i;
        return (
          <div className="card" key={k}>
            <div className="qs" style={{ marginTop: 0 }}>
              <span className={`pill ${SEV[s.severity][2]}`}>{L(SEV[s.severity][0], SEV[s.severity][1])}</span>
              <span className="pill">{KIND[s.kind] ? L(KIND[s.kind][0], KIND[s.kind][1]) : s.kind}</span>
              <span className="pill acc">{L("doporučení: ", "advice: ") + (REC[s.recommended_action] ? L(REC[s.recommended_action][0], REC[s.recommended_action][1]) : s.recommended_action)}</span>
              {s.page_url && !isDemoFacebookUrl(s.page_url) ? (
                <a className="fref" href={s.page_url} target="_blank" rel="noopener noreferrer">
                  <Ico n="link" s={12} /> {L("otevřít příspěvek", "open the post")}
                  {s.page_name ? ` · ${s.page_name}` : ""}
                </a>
              ) : s.page_url && isDemoFacebookUrl(s.page_url) ? (
                <span className="pill" title={L("Ukázková data – na Facebooku tento příspěvek neexistuje.", "Demo data – this post does not exist on Facebook.")}>
                  {L("ukázkový příspěvek", "demo post")}
                  {s.page_name ? ` · ${s.page_name}` : ""}
                </span>
              ) : s.page_name ? (
                <span className="pill">{s.page_name}</span>
              ) : null}
            </div>
            <h3 className="qh" style={{ marginTop: 8 }}>
              {s.title}
            </h3>
            <div>{s.detail}</div>
            {s.evidence_quotes.slice(0, 3).map((q, qi) => (
              <div key={qi} className="comment" style={{ marginTop: 8 }}>
                „{q}“
              </div>
            ))}
            <More ctx={ctx} k={k} label={L("Proč to hlídat?", "Why watch this?")}>
              {s.why_future_risk}
            </More>
            {s.comment_ids.length ? (
              <div className="btnrow">
                <button
                  type="button"
                  className="btn"
                  disabled={!!S.busy[k] || !!S.done[k]}
                  onClick={async () => {
                    S.busy[k] = true;
                    render();
                    try {
                      // like the demo page: build the pack and hand over the plain-text report for the police / a lawyer
                      const pf = await api.createProof(L("Včasné varování – ", "Early threat – ") + s.title, s.comment_ids);
                      S.done[k] = true;
                      ctx.log(L("Uložen spis důkazů: ", "Evidence file saved: ") + s.title);
                      ctx.note(L("Spis důkazů připraven", "Evidence pack ready"), commentsLabel(s.comment_ids.length, ctx.lang) + " · " + L("stahuji PDF", "downloading PDF"));
                      await api.downloadProof(pf.id);
                    } catch (e) {
                      ctx.fail(L("Spis důkazů se nepodařilo uložit", "The evidence file was not saved"), e);
                    } finally {
                      S.busy[k] = false;
                      render();
                    }
                  }}
                >
                  <Ico n={S.done[k] ? "check" : "shield"} s={15} />
                  {S.done[k]
                    ? L("Uloženo do spisů důkazů", "Saved to evidence files")
                    : L("Spis důkazů (", "Evidence pack (") + commentsLabel(s.comment_ids.length, ctx.lang) + L(") a stáhnout PDF", ") and download PDF")}
                </button>
              </div>
            ) : null}
          </div>
        );
      })}
    </>
  );
}

/** The AI draft: types itself in, then the fact chips light up one by one. */
function DraftBox({
  ctx,
  k,
  text,
  fids,
  to,
  tones,
  tone,
  onTone,
  onRestore,
  busy,
}: {
  ctx: Ctx;
  k: string;
  text: string;
  fids: string[];
  to: string;
  tones?: api.Tone[] | null;
  tone?: api.Tone;
  onTone?: (t: api.Tone) => void;
  onRestore?: () => void;
  busy?: boolean;
}) {
  const { S, md, render } = ctx;
  const { L } = md;
  const it = IT(k)!;
  const bad = md.blockedNums(it) || [];
  const editing = !!S.edit[k];
  const typing = !S.typed[k] && !editing;
  const [shown, setShown] = useState(typing ? 0 : text.length);
  const [lit, setLit] = useState(typing ? 0 : fids.length);
  const cur = tone ?? S.tone[k] ?? "neutral";

  useEffect(() => {
    if (!typing) {
      setShown(text.length);
      setLit(fids.length);
      return;
    }
    setShown(0);
    setLit(0);
    const step = Math.max(3, Math.ceil(text.length / 70));
    let i = 0;
    const iv = setInterval(() => {
      i += step;
      if (i >= text.length) {
        clearInterval(iv);
        S.typed[k] = true;
        setShown(text.length);
        fids.forEach((_, n) => setTimeout(() => setLit((x) => Math.max(x, n + 1)), n * 180));
        render();
        return;
      }
      setShown(i);
      setLit((text.slice(0, i).match(/\[\d+\]/g) || []).length);
    }, 25);
    return () => clearInterval(iv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [k, typing, cur, text]);

  const done = shown >= text.length;
  return (
    <div className={`draftbox ${busy ? "busy" : ""}`}>
      <div className="dh">
        <span className="ai">
          <Ico n="spark" s={15} />
          {L("Připravila AI", "Prepared by AI")}
        </span>
        <span className="to">· {to}</span>
        {tones ? (
          <div className="tone" role="group" aria-label={L("Tón", "Tone")}>
            {tones.map((t) => (
              <button
                key={t}
                type="button"
                className={cur === t ? "on" : ""}
                aria-pressed={cur === t}
                disabled={busy}
                onClick={() => {
                  if (onTone) {
                    if (t !== cur) onTone(t);
                    return;
                  }
                  S.tone[k] = t;
                  delete S.txt[k];
                  S.typed[k] = false;
                  render();
                }}
              >
                {{ neutral: L("věcně", "neutral"), warm: L("vlídně", "warm"), brief: L("stručně", "brief") }[t]}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      {editing ? (
        <textarea
          className="ed"
          value={text}
          aria-label={L("Text odpovědi", "Reply text")}
          onChange={(e) => {
            S.txt[k] = e.target.value;
            render();
          }}
        />
      ) : done ? (
        <div className="draft" dangerouslySetInnerHTML={{ __html: bad.length ? markNums(text, bad) : esc(text) }} />
      ) : (
        <div className="draft caret">{text.slice(0, shown)}</div>
      )}
      {bad.length ? (
        <div className="blocked">
          <b>{L("Odeslání zablokováno.", "Sending blocked.")}</b>{" "}
          {bad[0] === "?"
            ? L("Návrh neprošel kontrolou čísel.", "The draft failed the number check.")
            : L("Číslo " + bad.map(fmt).join(", ") + " není v žádném faktu.", "The number " + bad.map(fmt).join(", ") + " is in no fact.")}{" "}
          {L("Upravte text, nebo vraťte návrh AI.", "Edit the text, or restore the AI draft.")}{" "}
          <button
            type="button"
            className="btn"
            style={{ height: 30, marginLeft: 6 }}
            disabled={busy}
            onClick={() => {
              delete S.txt[k];
              S.ed[k] = false;
              S.edit[k] = false;
              S.typed[k] = false;
              if (onRestore) onRestore();
              render();
            }}
          >
            {L("Vrátit návrh AI", "Restore AI draft")}
          </button>
        </div>
      ) : null}
      {fids.length ? (
        <div className="df">
          <span>{L("Zdroje", "Sources")}:</span>
          {fids.map((f, i) => (
            <FChip key={f} ctx={ctx} fid={f} i={i} lit={i < lit} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function Acts({ ctx, it }: { ctx: Ctx; it: Item }) {
  const { S, md, render, log } = ctx;
  const { L } = md;
  // live § 11a e-mail: the choice and its letter live in the § 11a card, so no approve / edit / reject here
  const mo = it.type === "mail" ? (it.o as Mail) : null;
  const live11 = !!mo?.live && !!mo.ind?.some((x) => x.side === "for" && (mo.live?.indicatorStatus?.[x.id] || "suggested") !== "rejected");
  const p = live11 ? null : md.primary(it);
  const lk = md.locks(it);
  const bad = md.blockedNums(it);
  const busy = !!S.busy[it.key];
  const dis = !p || lk.length > 0 || !!bad || busy;
  const o = it.o;
  const claim = it.type === "claim" ? (o as Claim) : null;
  const hasDraft = claim
    ? !!md.claimDraft(claim)
    : it.type === "mail" &&
      ((o as Mail).cat === "info_request" || (o as Mail).cat === "follow_up") &&
      S.d11[(o as Mail).id] !== "start" &&
      !live11 &&
      !md.isDone(it) && // already sent (Odesláno): nothing to edit
      !((o as Mail).live && !(o as Mail).live!.approvalId); // live mail with no AI reply: nothing to edit
  const soc = it.type === "soc" ? (o as Soc) : null;
  const title = md.meta(it).title;
  if (!p && !lk.length && it.type !== "mail") return null;
  return (
    <div className="acts">
      {lk.length ? (
        <div className="lock">
          <Ico n="lock" s={15} />
          {lk.join(" ")}
        </div>
      ) : null}
      <button
        type="button"
        className="btn ghost"
        onClick={() => {
          const l = md.visible(S.view);
          const i = l.findIndex((x) => x.key === it.key);
          const n = l[i + 1] || l[i - 1];
          S.sel = n ? n.key : null;
          S.open = !!S.sel;
          render();
        }}
      >
        {L("Později", "Later")}
      </button>
      {hasDraft ? (
        <button type="button" className="btn" data-act="edit" aria-keyshortcuts="E" disabled={busy} onClick={() => void ctx.toggleEdit()}>
          {S.edit[it.key] ? L("Hotovo", "Done") : L("Upravit", "Edit")}
        </button>
      ) : null}
      {claim?.live?.draft ? (
        <button type="button" className="btn" disabled={busy} onClick={() => ctx.closeWithUndo(it, L("Bez odpovědi: ", "No reply: ") + title, UNDO.decision, "dismiss", L("Návrh zahozen: ", "Draft dropped: ") + title)}>
          {L("Neodpovídat", "Don't reply")}
        </button>
      ) : null}
      {it.type === "mail" && !live11 && (it.o as Mail).live?.approvalId && ((it.o as Mail).live?.allowedActions || []).includes("reject") ? (
        <button type="button" className="btn" disabled={busy} onClick={() => ctx.closeWithUndo(it, L("Zamítnuto: ", "Rejected: ") + title, UNDO.decision, "reject", L("Návrh zamítnut: ", "Draft rejected: ") + title)}>
          {L("Zamítnout", "Reject")}
        </button>
      ) : null}
      {soc?.acts.includes("escalate") ? (
        <button
          type="button"
          className="btn danger"
          disabled={!!S.escalated[it.key]}
          onClick={() => {
            if (soc.live) {
              ctx.closeWithUndo(it, L("Předáno k řešení", "Escalated"), UNDO.decision, "escalate", L("Předáno k řešení: ", "Escalated: ") + title);
              return;
            }
            S.escalated[it.key] = true;
            log(L("Předáno k řešení: ", "Escalated: ") + title);
            if (!S.proof.some((x) => x.key === it.key)) S.proof.push({ key: it.key, t: nowT(), h: hash(it.key) });
            render();
          }}
        >
          {S.escalated[it.key] ? L("Předáno", "Escalated") : L("Předat k řešení (policie)", "Escalate (police)")}
        </button>
      ) : null}
      {soc?.acts.includes("hideAlt") ? (
        <button type="button" className="btn" onClick={() => ctx.closeWithUndo(it, L("Skryto: ", "Hidden: ") + title, UNDO.hide, "hide", L("Skryt komentář: ", "Hid comment: ") + title)}>
          {L("Skrýt", "Hide")}
        </button>
      ) : null}
      {soc?.acts.includes("dismiss") ? (
        <button
          type="button"
          className="btn"
          onClick={() => {
            if (soc.live) {
              ctx.closeWithUndo(it, L("Ponecháno: ", "Kept: ") + title, UNDO.decision, "dismiss", L("Ponecháno: ", "Kept: ") + title);
              return;
            }
            const l = md.visible(S.view);
            const i = l.findIndex((x) => x.key === it.key);
            const n = l[i + 1] || l[i - 1];
            S.sel = n ? n.key : null;
            S.done[it.key] = true;
            log(L("Ponecháno: ", "Kept: ") + title);
            render();
          }}
        >
          {L("Ponechat", "Keep")}
        </button>
      ) : null}
      {p ? (
        <button type="button" className="btn pri" aria-keyshortcuts="A" disabled={dis} onClick={() => void ctx.approve()}>
          {busy ? L("Kontroluji…", "Checking…") : p[0]}
        </button>
      ) : null}
    </div>
  );
}

// ---------- Hotovo: evidence files and the record ----------
function DonePage({ ctx }: { ctx: Ctx }) {
  const { S, md } = ctx;
  const { L } = md;
  return (
    <>
      <p className="lead">
        {S.filter.done === "proofs"
          ? L("Uložené komentáře s otiskem SHA-256 – pro policii, právníka nebo sociální síť.", "Saved comments with a SHA-256 fingerprint – for the police, a lawyer or the social network.")
          : L("Každé kliknutí je zapsané a nejde ho smazat.", "Every click is recorded and cannot be deleted.")}
      </p>
      {S.filter.done === "proofs" ? <Proofs ctx={ctx} /> : <Record ctx={ctx} />}
    </>
  );
}

function Proofs({ ctx }: { ctx: Ctx }) {
  const { S, md } = ctx;
  const { L } = md;
  const [list, setList] = useState<api.ProofFile[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!LIVE) return;
    api
      .listProofs()
      .then(setList)
      .catch((e) => setErr(errText(e, "")));
  }, [S.toasts.length]);
  if (!LIVE) {
    return S.proof.length ? (
      <div className="tl">
        {S.proof.map((p) => (
          <div key={p.h} className="tli">
            <span className="w">{p.t}</span>
            <b>{IT(p.key) ? md.meta(IT(p.key)!).title : p.key}</b>
            <span>
              SHA-256 <code>{p.h}</code>
            </span>
          </div>
        ))}
      </div>
    ) : (
      <div className="card">{L("Zatím žádný spis. Vznikne, když skryjete výhrůžku nebo uložíte důkaz.", "No file yet. One is made when you hide a threat or save proof.")}</div>
    );
  }
  if (err) return <div className="card">{err}</div>;
  if (!list) return <div className="card">{L("Načítám…", "Loading…")}</div>;
  if (!list.length) return <div className="card">{L("Zatím žádný spis. Vznikne, když skryjete výhrůžku nebo uložíte důkaz.", "No file yet. One is made when you hide a threat or save proof.")}</div>;
  return (
    <div className="stack">
      {list.map((p) => (
        <div key={p.id} className="card">
          <div className="ch2">
            <b>{p.title}</b>
            <span className="sp" />
            <span className="fine" style={{ marginTop: 0 }}>
              {when(p.created_at)}
            </span>
          </div>
          <div className="fine">
            {commentsLabel(p.comment_ids.length, ctx.lang)}
          </div>
          <More ctx={ctx} k={"proof." + p.id} label={L("Obsah spisu", "What is inside")}>
            <div className="stack">
              {p.timeline.map((t) => (
                <div key={t.comment_id} className="comment">
                  <div className="ch">
                    <b>{t.author_name || "—"}</b>
                    {t.category && SCAT[t.category] ? <span className="pill">{L(SCAT[t.category][0], SCAT[t.category][1])}</span> : null}
                  </div>
                  <div>{t.text}</div>
                </div>
              ))}
            </div>
          </More>
          <div className="btnrow">
            <button type="button" className="btn" onClick={() => api.downloadProof(p.id).catch((e) => ctx.fail(L("PDF se nepodařilo stáhnout", "PDF download failed"), e))}>
              <Ico n="doc" s={15} />
              {L("Stáhnout zprávu (PDF)", "Download report (PDF)")}
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

const ACTION: Record<string, [string, string]> = {
  dismiss: ["ponecháno / zahozeno", "kept / dropped"],
  hide: ["skryto", "hidden"],
  escalate: ["předáno k řešení", "escalated"],
  change_category: ["přeřazeno", "re-sorted"],
  approve: ["schváleno", "approved"],
  edit: ["upraveno", "edited"],
  reply: ["odpověď", "reply"],
};

function Record({ ctx }: { ctx: Ctx }) {
  const { S, md } = ctx;
  const { L } = md;
  const [rows, setRows] = useState<[string, string, string, string][]>([]);
  useEffect(() => {
    if (!LIVE) return;
    Promise.all([api.decisions().catch(() => []), api.sendLog().catch(() => [])]).then(([dec, sent]) => {
      const r: [string, string, string, string][] = [];
      dec.forEach((d) =>
        r.push([
          d.created_at,
          L("Sociální útok", "Social media attack"),
          (ACTION[d.action] ? L(ACTION[d.action][0], ACTION[d.action][1]) : d.action) +
            (d.new_category && SCAT[d.new_category] ? " → " + L(SCAT[d.new_category][0], SCAT[d.new_category][1]) : "") +
            (d.note ? " · " + d.note : ""),
          d.target_type === "reply_draft" ? L("odpověď", "reply") : L("komentář", "comment"),
        ]),
      );
      sent.forEach((x) =>
        r.push([x.at, x.live ? L("Sociální útok", "Social media attack") : L("Sociální útok (simulace)", "Social media attack (simulated)"), (ACTION[x.action] ? L(ACTION[x.action][0], ACTION[x.action][1]) : x.action) + " · " + x.status + (x.detail ? " · " + x.detail : ""), L("odesláno", "sent")]),
      );
      setRows(r.sort((a, b) => b[0].localeCompare(a[0])));
    });
  }, [S.toasts.length, ctx.lang]);
  return (
    <>
      <div className="tl">
        {S.log.map((l, i) => (
          <div key={"l" + i} className="tli">
            <span className="w">{l[0]}</span>
            <b>{l[1]}</b>
            <span>{l[2]}</span>
          </div>
        ))}
      </div>
      {LIVE ? (
        <>
          <h3 className="sech">{L("Na serveru (rozhodnutí a odeslané akce)", "On the server (decisions and sent actions)")}</h3>
          <div className="tl">
            {rows.length ? (
              rows.map((r, i) => (
                <div key={"r" + i} className="tli">
                  <span className="w">{when(r[0])}</span>
                  <b>{r[1]}</b>
                  <span>
                    {r[2]} <span className="pill">{r[3]}</span>
                  </span>
                </div>
              ))
            ) : (
              <div className="tli">
                <span>{L("Zatím nic.", "Nothing yet.")}</span>
              </div>
            )}
          </div>
        </>
      ) : null}
    </>
  );
}

// ---------- Fakta ----------
function FactsPage({ ctx }: { ctx: Ctx }) {
  const { S, md, render } = ctx;
  const { L } = md;
  const q = S.fq.toLowerCase();
  const all = [...S.newFacts.slice().reverse(), ...store.facts].filter((f) => !q || (f.t + " " + f.x).toLowerCase().includes(q));
  const short = (u: string) => {
    const s = u.replace(/^https?:\/\/(www\.)?/, "");
    return s.length > 36 ? s.slice(0, 34) + "…" : s;
  };
  const pack = store.pack;
  return (
    <>
      <div className="ph">
        <div>
          <h2>{L("Fakta městyse", "Town facts")}</h2>
          <p>{L("Jedna sdílená báze pro poštu i sociální útok. Každá odpověď stojí jen na nich.", "One shared base for mail and social media attack. Every reply stands on them alone.")}</p>
          {LIVE || LIVE_MAIL ? (
            <p>
              <span className="demo">
                {LIVE
                  ? L("Ukázková data – skutečná fakta z webu městyse, vymyšlené komentáře", "Demo data – real facts from the town website, invented comments")
                  : L("Fakta z úřadu (zákon 106) a veřejné zdroje", "Office facts (Act 106) and public sources")}
              </span>{" "}
              {store.pack ? store.pack.town_name + " · " + store.facts.length + L(" ověřených faktů", " checked facts") : store.facts.length + L(" faktů", " facts")}
            </p>
          ) : null}
        </div>
        <span className="sp" />
        <input
          className="inp"
          style={{ maxWidth: 280 }}
          placeholder={L("Hledat…", "Search…")}
          value={S.fq}
          aria-label={L("Hledat fakta", "Search facts")}
          onChange={(e) => {
            S.fq = e.target.value;
            render();
          }}
        />
      </div>
      {(LIVE || LIVE_MAIL) && store.status === "loading" ? <div className="card">{L("Načítám…", "Loading…")}</div> : null}
      {pack ? (
        <div className="card flat">
          <More ctx={ctx} k="facts.verify" label={L("Kde si to může kdokoli ověřit", "Where anyone can check it")}>
            <div className="qs">
              {(
                [
                  [pack.official_page_url, L("web obce", "town website")],
                  [pack.budget_url, L("rozpočet", "budget")],
                  [pack.bulletin_url, L("zpravodaj", "bulletin")],
                  [pack.contracts_portal, L("registr smluv", "contracts register")],
                ] as [string | null, string][]
              )
                .filter(([u]) => !!u)
                .map(([u, t]) => (
                  <a key={t} className="fref" href={u!} target="_blank" rel="noopener noreferrer">
                    <Ico n="link" s={12} /> {t}
                  </a>
                ))}
            </div>
            <ul style={{ margin: "8px 0 0", paddingLeft: 18 }}>
              {pack.how_to_verify.map((x, vi) => (
                <li key={vi}>{x}</li>
              ))}
            </ul>
          </More>
        </div>
      ) : null}
      <div className="ftable">
        <div className="frow head">
          <span>#</span>
          <span>{L("Fakt", "Fact")}</span>
          <span>{L("Zdroj", "Source")}</span>
          <span>{L("Použito", "Used")}</span>
        </div>
        {all.map((f) => (
          <div key={f.id} className={`frow ${f.isNew ? "new" : ""}`}>
            <span className="fn">{f.n}</span>
            <div>
              <div className="ft">
                {f.t} {f.isNew ? <span className="pill acc">{L("nový", "new")}</span> : null}{" "}
                {f.v > 1 ? (
                  <button
                    type="button"
                    className="pill blu"
                    style={{ border: 0, cursor: "pointer" }}
                    onClick={() => {
                      S.fh[f.id] = !S.fh[f.id];
                      render();
                    }}
                  >
                    v{f.v} · {L("historie", "history")}
                  </button>
                ) : null}
              </div>
              <div className="fx">{f.x}</div>
              {S.fh[f.id] && f.old ? (
                <div className="hist">
                  v1 ({f.oldFrom}): {f.old}
                </div>
              ) : null}
            </div>
            <div className="src">
              {f.url ? (
                <a href={f.url} target="_blank" rel="noopener noreferrer">
                  {short(f.url)}
                </a>
              ) : f.u && !f.u.startsWith("fakta/") ? (
                <a href={W + f.u} target="_blank" rel="noopener noreferrer">
                  {short("stonarov.cz/" + f.u)}
                </a>
              ) : (
                L("Fakta MayorDesk", "MayorDesk facts")
              )}
              {f.source ? <div style={{ color: "var(--mute)", fontSize: 12, wordBreak: "normal" }}>{f.source}</div> : null}
              {f.from || f.ref || f.topic ? (
                <div style={{ color: "var(--faint)", fontSize: 12 }}>
                  {f.ref ? f.ref + " · " : ""}
                  {f.topic ? f.topic + " · " : ""}
                  {f.from ? L("platí od", "valid from") + " " + f.from : ""}
                </div>
              ) : null}
            </div>
            <div className="fu" style={{ fontSize: 13, color: "var(--mute)" }}>
              <Ico n="mail" s={13} /> {f.used[0]} · <Ico n="fb" s={13} /> {f.used[1]}
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

// ---------- Nastavení ----------
function Seg<T extends string>({ value, opts, onPick, label }: { value: T; opts: [T, string][]; onPick: (v: T) => void; label: string }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {opts.map(([v, t]) => (
        <button key={v} type="button" className={value === v ? "on" : ""} aria-pressed={value === v} onClick={() => onPick(v)}>
          {t}
        </button>
      ))}
    </div>
  );
}

function SettingsPage({ ctx }: { ctx: Ctx }) {
  const { S, md, render } = ctx;
  const { L } = md;
  const conn = (i: string, t: string, s: string, st: string, tone: string) => (
    <div className="conn" key={t}>
      <span className={`ic ${i === "fb" ? "fb" : "mail"}`}>
        <Ico n={i} s={16} />
      </span>
      <div className="t">
        <b>{t}</b>
        <small>{s}</small>
      </div>
      <span className={`pill ${tone}`}>
        <span className="dot" />
        {st}
      </span>
    </div>
  );
  const undo: [string, string][] = [
    ["email", L("E-mail", "E-mail")],
    ["bulk", L("Hromadná odpověď", "Bulk reply")],
    ["hide", L("Skrytí komentáře", "Hide comment")],
    ["decision", L("Rozhodnutí", "Decision")],
    ["fact", L("Zveřejnění faktu", "Publish fact")],
  ];
  return (
    <>
      <div className="ph">
        <div>
          <h2>{L("Nastavení", "Settings")}</h2>
          <p>{L("Jazyk, písmo, připojení a ukázková data.", "Language, text size, connections and demo data.")}</p>
        </div>
      </div>
      <div className="grid2">
        <div className="card">
          <h3>{L("Zobrazení", "Display")}</h3>
          <div className="conn">
            <div className="t">{L("Jazyk", "Language")}</div>
            <span translate="no">
              <Seg
                label={L("Jazyk", "Language")}
                value={ctx.lang}
                opts={[
                  ["cs", "CS"],
                  ["en", "EN"],
                ]}
                onPick={ctx.setLang}
              />
            </span>
          </div>
          <div className="conn">
            <div className="t">{L("Větší písmo", "Larger text")}</div>
            <Seg
              label={L("Větší písmo", "Larger text")}
              value={S.big ? "on" : "off"}
              opts={[
                ["off", L("Ne", "No")],
                ["on", L("Ano", "Yes")],
              ]}
              onPick={(v) => {
                S.big = v === "on";
                render();
              }}
            />
          </div>
          <div className="conn">
            <div className="t">{L("Kdo pracuje", "Who is working")}</div>
            <Seg
              label={L("Role", "Role")}
              value={S.role}
              opts={[
                ["mayor", L("Starostka", "Mayor")],
                ["clerk", L("Úřednice", "Clerk")],
              ]}
              onPick={(v) => {
                S.role = v;
                render();
              }}
            />
          </div>
        </div>
        <div className="card">
          <h3>{L("Připojení", "Connections")}</h3>
          {LIVE_MAIL ? <MailConn ctx={ctx} conn={conn} /> : conn("mail", L("E-mail úřadu", "Office mailbox"), "podatelna@stonarov.cz · IMAP", L("ukázka", "demo"), "note")}
          {LIVE || LIVE_MAIL ? <LiveConn ctx={ctx} conn={conn} /> : conn("fb", L("Sociální útok", "Social media attack"), PAGE + " · Graph API", L("simulace", "simulated"), "note")}
          {LIVE || LIVE_MAIL
            ? (() => {
                const used = store.claims.map((x) => x.live?.draft?.model).find(Boolean);
                const rules = !used || used === "rules";
                return conn("spark", L("AI model", "AI model"), rules ? L("server běží jen na pravidlech (bez jazykového modelu)", "the server runs on rules only (no language model)") : used!, rules ? L("pravidla", "rules") : L("funguje", "working"), rules ? "note" : "");
              })()
            : conn("spark", L("AI model", "AI model"), L("ukázka běží jen na pravidlech (bez jazykového modelu)", "this demo runs on rules only (no language model)"), L("pravidla", "rules"), "note")}
        </div>
      </div>
      {LIVE_MAIL ? (
        <>
          <MailboxCard ctx={ctx} />
          <div className="grid2">
            <SystemStatusCard ctx={ctx} />
            <DemoResetCard ctx={ctx} />
          </div>
        </>
      ) : null}
      {LIVE ? (
        <>
          <FacebookCard ctx={ctx} />
          <div className="grid2">
            <DemoCard ctx={ctx} />
            <ClassifyCard ctx={ctx} />
          </div>
        </>
      ) : null}
      <div className="grid2">
        <div className="card">
          <h3>{L("Vrácení akce", "Undo window")}</h3>
          {undo.map(([k, v]) => (
            <div className="conn" key={k}>
              <div className="t">{v}</div>
              <b>{UNDO[k]} s</b>
            </div>
          ))}
        </div>
        <div className="card">
          <h3>{L("Pravidla", "Rules")}</h3>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            <li>{L("Nic se neodešle bez kliknutí člověka.", "Nothing is sent without a person's click.")}</li>
            <li>{L("Kritika se nikdy neskrývá. Skrýt lze jen výhrůžky, soukromé údaje a spam.", "Criticism is never hidden. Only threats, private data and spam can be hidden.")}</li>
            <li>{L("Číslo, které není ve faktech, zablokuje odeslání.", "A number that is in no fact blocks sending.")}</li>
            <li>{L("Žádné skóre lidí, jen popis zprávy.", "No scores of people, only labels on messages.")}</li>
          </ul>
          <div className="fine">{L("Podpis odpovědí: Úřad městyse Stonařov", "Reply signature: Úřad městyse Stonařov")}</div>
        </div>
      </div>
    </>
  );
}

type ConnFn = (i: string, t: string, s: string, st: string, tone: string) => ReactNode;

function LiveConn({ ctx, conn }: { ctx: Ctx; conn: ConnFn }) {
  const { L } = ctx.md;
  const [ok, setOk] = useState<boolean | null>(null);
  const [fb, setFb] = useState<api.FacebookStatus | null>(null);
  useEffect(() => {
    api.health().then(setOk);
    if (LIVE) api.facebookStatus().then(setFb).catch(() => setFb(null));
  }, [ctx.S.toasts.length]);
  return (
    <>
      {conn("facts", L("Server", "Server"), (import.meta.env.VITE_API_BASE_URL as string | undefined) || "http://localhost:8000/api/v1", ok == null ? "…" : ok ? L("funguje", "working") : L("nedostupný", "offline"), ok === false ? "red" : "")}
      {LIVE
        ? conn(
            "fb",
            L("Sociální útok", "Social media attack"),
            fb ? (fb.page_name || PAGE) + " · " + fb.detail : L("stav neznámý", "status unknown"),
            fb?.live_ready ? L("živě", "live") : L("simulace", "simulated"),
            fb?.live_ready ? "" : "note",
          )
        : null}
    </>
  );
}

function MailConn({ ctx, conn }: { ctx: Ctx; conn: ConnFn }) {
  const { L } = ctx.md;
  const mb = store.mailbox;
  return conn(
    "mail",
    L("E-mail úřadu", "Office mailbox"),
    mb ? (mb.mailbox || L("schránka", "mailbox")) + " · " + mb.provider + (mb.detail ? " · " + mb.detail : "") : L("stav neznámý", "status unknown"),
    mb?.connected ? (mb.send_enabled ? L("živě", "live") : L("jen čtení", "read-only")) : L("ukázka", "demo"),
    mb?.connected ? "" : "note",
  );
}

function MailboxCard({ ctx }: { ctx: Ctx }) {
  const { S, md, render } = ctx;
  const { L } = md;
  const mb = store.mailbox;
  const sum = store.inboxSummary;
  const [msg, setMsg] = useState("");
  const [mins, setMins] = useState<number | null>(null);
  const busy = !!S.busy.mail;
  const waiting = mb?.waiting ?? 0;
  const readyIds = sum?.ready_approval_ids || [];
  useEffect(() => {
    inbox
      .overview()
      .then((o) => {
        const n = o.saved?.answered_from_facts;
        setMins(typeof n === "number" ? n * 15 : typeof o.saved?.minutes === "number" ? o.saved.minutes : null);
      })
      .catch(() => setMins(null));
  }, [store.ver]);
  async function sync() {
    S.busy.mail = true;
    render();
    try {
      const r = await inbox.syncInbox();
      setMsg(L("Staženo " + r.fetched + ", nových " + r.new + ", žádostí " + r.requests_created, "Fetched " + r.fetched + ", new " + r.new + ", requests " + r.requests_created));
      ctx.log(L("Analýza e-mailů", "E-mail analysis"));
      await ctx.reload();
    } catch (e) {
      setMsg(errText(e, L("Analýza selhala.", "Analysis failed.")));
    } finally {
      S.busy.mail = false;
      render();
    }
  }
  async function bulk() {
    if (!readyIds.length) return;
    S.busy.mail = true;
    render();
    try {
      const r = await inbox.bulkApprove(readyIds);
      ctx.note(
        L("Odpovězeno všem: " + r.total_approved, "Replied to all: " + r.total_approved),
        r.failed.length ? L("Nešlo: " + r.failed.length, "Failed: " + r.failed.length) : L("5 s na vrácení", "5 s to undo"),
      );
      const approved = r.approved.map((a) => a.id);
      ctx.log(L("Hromadné schválení: ", "Bulk approve: ") + r.total_approved);
      ctx.toast(
        L("Odpovědět všem", "Reply to all"),
        L("Schváleno " + r.total_approved, "Approved " + r.total_approved),
        UNDO.email,
        undefined,
        () => {
          approved.forEach((id) => void inbox.undoCard(id).catch(() => undefined));
          void ctx.reload();
        },
      );
      render();
      await ctx.reload();
    } catch (e) {
      ctx.fail(L("Hromadné schválení selhalo", "Bulk approve failed"), e);
    } finally {
      S.busy.mail = false;
      render();
    }
  }
  return (
    <div className="card">
      <h3>{L("Pošta / zákon 106", "Mail / Act 106")}</h3>
      <p className="fine" style={{ marginTop: 0 }}>
        {mb?.detail || L("Schránka úřadu – analýza stáhne nové e-maily, roztřídí je a založí žádosti dle zákona 106.", "Office mailbox – analysis fetches new e-mails, sorts them and opens Act 106 requests.")}
        {mb && !mb.send_enabled ? " · " + L("odesílání vypnuté (ukázka)", "sending off (demo)") : ""}
      </p>
      {sum ? (
        <div className="btnrow" style={{ flexWrap: "wrap" }}>
          {(
            [
              ["today", L("Dnes", "Today")],
              ["this_week", L("Tento týden", "This week")],
              ["can_wait", L("Může počkat", "Can wait")],
              ["done", L("Hotovo", "Done")],
            ] as const
          ).map(([p, label]) => (
            <button
              key={p}
              type="button"
              className="btn"
              onClick={() => {
                ctx.go(p === "done" ? "done" : "mail");
                if (p === "today") S.shut = { this_week: true, can_wait: true };
                else if (p === "this_week") S.shut = { this_week: false, can_wait: true };
                else if (p === "can_wait") S.shut = { this_week: true, can_wait: false };
                render();
              }}
            >
              {label} <b>{sum.piles?.[p] ?? 0}</b>
            </button>
          ))}
        </div>
      ) : null}
      <div className="btnrow">
        <button type="button" className="btn pri" disabled={busy || waiting === 0} onClick={() => void sync()}>
          <Ico n="mail" s={15} />
          {busy ? L("Analyzuji…", "Analysing…") : L("Analyzovat e-maily", "Analyse e-mails") + (waiting ? ` (${waiting})` : "")}
        </button>
        <button type="button" className="btn" disabled={busy || !readyIds.length} onClick={() => void bulk()}>
          {L("Odpovědět všem", "Reply to all") + (readyIds.length ? ` (${readyIds.length})` : "")}
        </button>
        <button type="button" className="btn" disabled={busy} onClick={() => void ctx.reload()}>
          {L("Obnovit seznam", "Refresh list")}
        </button>
      </div>
      {msg ? <div className="fine">{msg}</div> : null}
      {sum ? (
        <div className="fine">
          {L("Připravené odpovědi: ", "Replies ready: ") + sum.replies_ready}
          {sum.last_sync_at ? " · " + L("poslední sync ", "last sync ") + when(sum.last_sync_at) : ""}
          {mins != null ? " · " + L("ušetřeno ~" + mins + " min", "saved ~" + mins + " min") : ""}
        </div>
      ) : null}
    </div>
  );
}

function SystemStatusCard({ ctx }: { ctx: Ctx }) {
  const { L } = ctx.md;
  const [sys, setSys] = useState<inbox.SystemStatus | null>(null);
  const mb = store.mailbox;
  useEffect(() => {
    inbox.systemStatus().then(setSys).catch(() => setSys(null));
  }, [store.ver]);
  const db = sys?.database?.ok;
  const llmConfigured = sys?.llm?.ok ?? sys?.llm?.configured;
  const llmLive = sys?.llm?.live_ok;
  return (
    <div className="card">
      <h3>{L("Stav systému", "System status")}</h3>
      <div className="conn">
        <div className="t">{L("Databáze", "Database")}</div>
        <b className={db === false ? "red" : ""}>{db == null ? "…" : db ? L("funguje", "working") : L("chyba", "error")}</b>
      </div>
      <div className="conn">
        <div className="t">{L("AI model", "AI model")}</div>
        <b className={llmLive === false || llmConfigured === false ? "red" : ""}>
          {llmConfigured == null
            ? "…"
            : !llmConfigured
              ? L("vypnuto (jen pravidla)", "off (rules only)")
              : llmLive
                ? (sys?.llm?.model || L("funguje", "working")) + (sys?.llm?.provider ? ` · ${sys.llm.provider}` : "")
                : L("nastavený, ale neodpovídá", "configured but not answering")}
        </b>
      </div>
      <div className="conn">
        <div className="t">{L("Schránka", "Mailbox")}</div>
        <b>
          {mb?.connected
            ? mb.send_enabled
              ? L("odesílání zapnuté", "sending on")
              : L("odesílání vypnuté (ukázka)", "sending off (demo)")
            : L("nepřipojeno", "not connected")}
        </b>
      </div>
    </div>
  );
}

function DemoResetCard({ ctx }: { ctx: Ctx }) {
  const { S, md, render } = ctx;
  const { L } = md;
  const [msg, setMsg] = useState("");
  const busy = !!S.busy.reset;
  return (
    <div className="card">
      <h3>{L("Začít znovu", "Start over")}</h3>
      <p className="fine" style={{ marginTop: 0 }}>
        {L("Vymaže ukázková data pošty. Databáze je společná pro celý tým – potvrďte, než kliknete.", "Clears demo mail data. The database is shared by the whole team – confirm before you click.")}
      </p>
      <button
        type="button"
        className="btn danger"
        disabled={busy}
        onClick={() => {
          if (!window.confirm(L("Opravdu začít znovu? Databáze je společná pro celý tým.", "Really start over? The database is shared by the whole team."))) return;
          S.busy.reset = true;
          render();
          void inbox
            .demoReset(false)
            .then(() => {
              setMsg(L("Hotovo. Teď Analyzovat e-maily.", "Done. Now Analyse e-mails."));
              ctx.log(L("Demo reset", "Demo reset"));
              return ctx.reload();
            })
            .catch((e) => setMsg(errText(e, L("Reset selhal.", "Reset failed."))))
            .finally(() => {
              S.busy.reset = false;
              render();
            });
        }}
      >
        {busy ? L("Mažu…", "Clearing…") : L("Začít znovu", "Start over")}
      </button>
      {msg ? <div className="fine">{msg}</div> : null}
    </div>
  );
}

function FacebookCard({ ctx }: { ctx: Ctx }) {
  const { S, md, render } = ctx;
  const { L } = md;
  const [st, setSt] = useState<api.FacebookStatus | null>(null);
  const [form, setForm] = useState({ token: "", page: "", post: "", send: false });
  const [posts, setPosts] = useState<api.FacebookPost[] | null>(null);
  const [msg, setMsg] = useState("");
  const busy = !!S.busy.fb;
  useEffect(() => {
    api
      .facebookStatus()
      .then((s) => {
        setSt(s);
        setForm((f) => ({ ...f, page: f.page || s.page_id || "", post: f.post || s.demo_post_id || "", send: s.send_enabled }));
      })
      .catch(() => setSt(null));
  }, []);
  async function run(label: string, fn: () => Promise<string>) {
    S.busy.fb = true;
    render();
    try {
      setMsg(await fn());
      ctx.log(label);
    } catch (e) {
      setMsg(errText(e, L("Nepodařilo se.", "It failed.")));
    } finally {
      S.busy.fb = false;
      render();
    }
  }
  return (
    <div className="card">
      <h3>{L("Sociální útok – stránka obce", "Social media attack – town page")}</h3>
      <div className="fine" style={{ marginTop: 0 }}>
        {st ? st.detail : L("Stav se nepodařilo načíst.", "The status could not be loaded.")}
        {st?.token_hint ? " · " + L("token ", "token ") + st.token_hint : ""}
      </div>
      <More ctx={ctx} k="fb.connect" label={st?.connected ? L("Připojit jinou stránku", "Connect another page") : L("Připojit stránku", "Connect the page")}>
        <div className="form">
          <label>
            {L("Přístupový token stránky", "Page access token")}
            <input className="inp" type="password" autoComplete="off" placeholder={st?.token_hint ? L("Uloženo ", "Saved ") + st.token_hint : "EAAB…"} value={form.token} onChange={(e) => setForm({ ...form, token: e.target.value })} />
          </label>
          <label>
            {L("ID stránky", "Page ID")}
            <input className="inp" value={form.page} onChange={(e) => setForm({ ...form, page: e.target.value })} />
          </label>
          <label>
            {L("ID ukázkového příspěvku", "Demo post ID")}
            <input className="inp" value={form.post} onChange={(e) => setForm({ ...form, post: e.target.value })} />
          </label>
          <label className="chk">
            <input type="checkbox" checked={form.send} onChange={(e) => setForm({ ...form, send: e.target.checked })} />{" "}
            {L("Opravdu odesílat (skrytí a odpovědi se projeví na Facebooku)", "Really send (hiding and replies show on Facebook)")}
          </label>
          <div>
            <button
              type="button"
              className="btn"
              disabled={busy || (!form.token && !form.page && !form.post && form.send === st?.send_enabled)}
              onClick={() =>
                run(L("Sociální útok: změněno připojení", "Social media attack: connection changed"), async () => {
                  const s = await api.connectFacebook({
                    page_access_token: form.token || undefined,
                    page_id: form.page || undefined,
                    demo_post_id: form.post || undefined,
                    send_enabled: form.send,
                  });
                  setSt(s);
                  setForm((f) => ({ ...f, token: "" }));
                  return s.detail;
                })
              }
            >
              {L("Uložit připojení", "Save connection")}
            </button>
          </div>
        </div>
      </More>
      <div className="btnrow">
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() =>
            run(L("Sociální útok: načteny příspěvky", "Social media attack: posts loaded"), async () => {
              const p = await api.facebookPosts();
              setPosts(p);
              return L("Příspěvků: " + p.length, "Posts: " + p.length);
            })
          }
        >
          {L("Načíst příspěvky", "Load posts")}
        </button>
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() =>
            run(L("Sociální útok: staženy nové komentáře", "Social media attack: new comments fetched"), async () => {
              const r = await api.syncFacebook(form.post || undefined);
              await ctx.reload();
              return L(`Nové komentáře: ${r.inserted}, už známé: ${r.duplicates}`, `New comments: ${r.inserted}, already known: ${r.duplicates}`);
            })
          }
        >
          {L("Stáhnout nové komentáře", "Fetch new comments")}
        </button>
        <button
          type="button"
          className="btn ghost"
          disabled={busy}
          onClick={() =>
            run(L("Sociální útok: obnoven stav", "Social media attack: status refreshed"), async () => {
              const s2 = await api.facebookStatus();
              setSt(s2);
              store.fb = s2;
              return s2.detail;
            })
          }
        >
          {L("Obnovit stav", "Refresh status")}
        </button>
        {st?.oauth_url ? (
          <a className="btn ghost" href={st.oauth_url}>
            <Ico n="link" s={14} />
            {L("Přihlásit přes Facebook", "OAuth login")}
          </a>
        ) : null}
      </div>
      {posts ? (
        <div className="stack" style={{ marginTop: 10 }}>
          {posts.map((p) => (
            <div key={p.id} className="conn">
              <div className="t">
                <button type="button" className="lnk" title={L("Použít jako ukázkový příspěvek", "Use as the demo post")} onClick={() => setForm((f) => ({ ...f, post: p.id }))}>
                  {p.id}
                </button>{" "}
                <b>{(p.message || "").slice(0, 80)}</b>
                <small>
                  {when(p.created_time)} {p.permalink_url ? "· " : ""}
                  {p.permalink_url ? (
                    <a href={p.permalink_url} target="_blank" rel="noopener noreferrer">
                      {L("otevřít", "open")}
                    </a>
                  ) : null}
                </small>
              </div>
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() =>
                  run(L("Sociální útok: staženy komentáře příspěvku", "Social media attack: post comments fetched"), async () => {
                    const r = await api.syncFacebook(p.id);
                    await ctx.reload();
                    return L(`Nové komentáře: ${r.inserted}, už známé: ${r.duplicates}`, `New comments: ${r.inserted}, already known: ${r.duplicates}`);
                  })
                }
              >
                {L("Stáhnout komentáře", "Fetch comments")}
              </button>
            </div>
          ))}
        </div>
      ) : null}
      {msg ? (
        <div className="fine" role="status">
          {msg}
        </div>
      ) : null}
    </div>
  );
}

function DemoCard({ ctx }: { ctx: Ctx }) {
  const { S, md, render } = ctx;
  const { L } = md;
  const [file, setFile] = useState(api.DEMO_FILES[0]);
  const [msg, setMsg] = useState("");
  const up = useRef<HTMLInputElement>(null);
  const busy = !!S.busy.demo;
  async function run(label: string, fn: () => Promise<string>) {
    S.busy.demo = true;
    render();
    try {
      setMsg(await fn());
      ctx.log(label);
      await ctx.reload();
    } catch (e) {
      setMsg(errText(e, L("Nepodařilo se.", "It failed.")));
    } finally {
      S.busy.demo = false;
      render();
    }
  }
  const ingest = (r: api.Ingest) => L(`Nové komentáře: ${r.inserted}, už známé: ${r.duplicates}`, `New comments: ${r.inserted}, already known: ${r.duplicates}`);
  return (
    <div className="card">
      <h3>
        {L("Ukázková data", "Demo data")} <span className="demo">{L("jen pro ukázku", "demo only")}</span>
      </h3>
      <div className="form">
        <label>
          {L("Vymyšlené komentáře", "Invented comments")}
          <div className="btnrow" style={{ marginTop: 4 }}>
            <select className="inp" style={{ maxWidth: 240 }} value={file} onChange={(e) => setFile(e.target.value)}>
              {api.DEMO_FILES.map((f) => (
                <option key={f}>{f}</option>
              ))}
            </select>
            <button type="button" className="btn" disabled={busy} onClick={() => run(L("Nahrány ukázkové komentáře", "Demo comments loaded"), async () => ingest(await api.replay(file)))}>
              {L("Nahrát", "Load")}
            </button>
          </div>
        </label>
        <div className="btnrow" style={{ marginTop: 0 }}>
          <input
            ref={up}
            type="file"
            accept=".json,application/json"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) void run(L("Importovány komentáře ze souboru", "Comments imported from a file"), async () => ingest(await api.importComments(f)));
            }}
          />
          <button type="button" className="btn" disabled={busy} onClick={() => up.current?.click()}>
            {L("Importovat soubor JSON…", "Import a JSON file…")}
          </button>
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() =>
              run(L("Roztříděny nové komentáře", "New comments sorted"), async () => {
                const r = await api.runWorker();
                const n = (r.processed ?? r.classified ?? r.count) as number | undefined;
                return n != null ? L("Roztříděno komentářů: " + n, "Comments sorted: " + n) : L("Třídění proběhlo.", "Sorting done.");
              })
            }
          >
            {L("Roztřídit nové", "Sort new ones")}
          </button>
          <button
            type="button"
            className="btn danger"
            disabled={busy}
            onClick={() => {
              if (!window.confirm(L("Smazat všechny komentáře, odpovědi a spisy důkazů na serveru? Nejde to vrátit.", "Delete every comment, reply and evidence file on the server? This cannot be undone."))) return;
              void run(L("Smazána data sociálního útoku", "Social media attack data deleted"), async () => {
                await api.resetStore();
                return L("Smazáno.", "Deleted.");
              });
            }}
          >
            {L("Smazat vše", "Delete all")}
          </button>
        </div>
      </div>
      {msg ? (
        <div className="fine" role="status">
          {msg}
        </div>
      ) : null}
    </div>
  );
}

function ClassifyCard({ ctx }: { ctx: Ctx }) {
  const { md } = ctx;
  const { L } = md;
  const [text, setText] = useState("");
  const [res, setRes] = useState<(api.Classification & { secondary_tags: string[] }) | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <div className="card">
      <h3>{L("Vyzkoušet třídění", "Try the sorting")}</h3>
      <textarea className="inp" value={text} placeholder={L("Vložte text komentáře…", "Paste a comment…")} aria-label={L("Text komentáře", "Comment text")} onChange={(e) => setText(e.target.value)} />
      <div className="btnrow">
        <button
          type="button"
          className="btn"
          disabled={busy || !text.trim()}
          onClick={async () => {
            setBusy(true);
            setErr("");
            try {
              setRes(await api.classify(text.trim()));
            } catch (e) {
              setErr(errText(e, L("Nepodařilo se.", "It failed.")));
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? L("Třídím…", "Sorting…") : L("Roztřídit", "Sort")}
        </button>
      </div>
      {err ? <div className="fine">{err}</div> : null}
      {res ? (
        <div className="comment" style={{ marginTop: 10 }}>
          <div className="qs" style={{ marginTop: 0 }}>
            <span className={`pill ${res.urgent ? "red" : ""}`}>{SCAT[res.category] ? L(SCAT[res.category][0], SCAT[res.category][1]) : res.category}</span>
            <span className="pill">
              {L("jistota", "confidence")}: {md.conf(res.confidence)}
            </span>
            {res.urgent ? <span className="pill red">{L("naléhavé", "urgent")}</span> : null}
          </div>
          <div>{res.reason}</div>
          {res.trigger_spans?.length ? (
            <div className="fine">
              {L("Spouštěč", "Trigger")}: <mark>{text.trim().slice(res.trigger_spans[0].start, res.trigger_spans[0].end)}</mark>
            </div>
          ) : null}
          <div className="fine">
            {L("Povolené kroky", "Allowed steps")}: {res.allowed_actions.map((a) => (ALLOWED[a] ? L(ALLOWED[a][0], ALLOWED[a][1]) : a)).join(", ")}
          </div>
        </div>
      ) : null}
    </div>
  );
}

// ---------- toasts and search ----------
function Toasts({ ctx }: { ctx: Ctx }) {
  const { S, md } = ctx;
  const { L } = md;
  const t = Date.now();
  return (
    <div id="toasts" aria-live="polite">
      {S.toasts.map((x) => {
        const left = Math.max(0, x.secs - (t - x.t0) / 1000);
        const waiting = x.committed && !x.err && !x.info && (x.tc ?? 0) > t + 1000;
        return (
          <div key={x.id} className={`toast ${x.err ? "err" : x.committed && !waiting ? "ok" : ""} ${t - x.t0 < 250 ? "in" : ""}`}>
            <span>
              <Ico n={x.err ? "alert" : "check"} s={16} />
            </span>
            <div className="tx">
              {x.label}
              <small>{x.err ? x.sub : waiting ? L("Odesílám…", "Sending…") : x.committed ? x.sub || L("Hotovo", "Done") : L("Proběhne za ", "Runs in ") + Math.ceil(left) + " s"}</small>
            </div>
            {x.committed ? null : (
              <button type="button" onClick={() => ctx.undoLast(x.id)}>
                {L("Vrátit", "Undo")}
              </button>
            )}
            <span className="pg" style={{ width: `${x.committed || !x.secs ? 0 : (left / x.secs) * 100}%` }} />
          </div>
        );
      })}
    </div>
  );
}

function Palette({ ctx, results }: { ctx: Ctx; results: { g: string; t: string; s: string; run: () => void }[] }) {
  const { S, md, render } = ctx;
  const { L } = md;
  const inp = useRef<HTMLInputElement>(null);
  useEffect(() => inp.current?.focus(), []);
  S.palI = Math.min(S.palI, Math.max(0, results.length - 1));
  let g = "";
  return (
    <div
      className="ov"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          S.pal = false;
          render();
        }
      }}
    >
      <div className="pal" role="dialog" aria-label={L("Hledat", "Search")}>
        <input
          ref={inp}
          value={S.palQ}
          placeholder={L("Hledat fakta, poštu, komentáře…", "Search facts, mail, comments…")}
          autoComplete="off"
          aria-label={L("Hledat", "Search")}
          onChange={(e) => {
            S.palQ = e.target.value;
            S.palI = 0;
            render();
          }}
        />
        <div className="res">
          {results.length ? (
            results.map((x, i) => {
              const head = x.g !== g ? <div className="grp2">{x.g}</div> : null;
              g = x.g;
              return (
                <Fragment key={i}>
                  {head}
                  <button type="button" className={`ri ${i === S.palI ? "on" : ""}`} onClick={x.run}>
                    <div>
                      <div style={{ fontWeight: 600 }}>{x.t}</div>
                      <div style={{ fontSize: 13, color: "var(--mute)" }}>{x.s}</div>
                    </div>
                  </button>
                </Fragment>
              );
            })
          ) : (
            <div style={{ padding: 16, color: "var(--mute)" }}>{L("Nic nenalezeno.", "Nothing found.")}</div>
          )}
        </div>
      </div>
    </div>
  );
}

