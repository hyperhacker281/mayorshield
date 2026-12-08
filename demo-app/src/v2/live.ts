// Facebook part of MayorDesk on the real social-media backend.
// Loads queue + claim groups + drafts + facts + early warning and turns them into the
// same Soc / Claim / Fact shapes the sample data uses, so every screen works on both.
import { USE_SOCIAL_API } from "../services/client";
import * as api from "../services/socialLive";
import type { Claim, Fact, Soc } from "./types";

/** true = Facebook comes from the backend (VITE_SOCIAL_API=true, or mocks off). */
export const LIVE = USE_SOCIAL_API;

export type LiveData = {
  soc: Soc[];
  claims: Claim[];
  facts: Fact[];
  pack: api.TownPack | null;
  warn: api.EarlyThreats | null;
  camp: api.Campaigns | null;
  summary: api.Summary | null;
  fb: api.FacebookStatus | null;
};

/** Result of the last approved group reply, per claim group (shown on the claim once it is sent). */
export const applied = new Map<string, api.ApplyResult>();

const RED = new Set(["threat", "private_info"]);
const CALM = new Set(["criticism", "rude_political"]);

export function when(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getDate()}. ${d.getMonth() + 1}. ${p(d.getHours())}:${p(d.getMinutes())}`;
}
const day = (s: string | null) => {
  if (!s) return "";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  return m ? `${+m[3]}. ${+m[2]}. ${m[1]}` : s;
};

function trigger(text: string, c: api.Classification): string | undefined {
  const span = c.trigger_spans?.[0];
  if (span) return text.slice(span.start, span.end) || undefined;
  return c.evidence_quote && text.includes(c.evidence_quote) ? c.evidence_quote : undefined;
}

/** Invented demo flood uses fake post paths that Facebook cannot open. */
export function isDemoFacebookUrl(url: string | null | undefined): boolean {
  if (!url) return true;
  const u = url.toLowerCase();
  return u.includes("/posts/demo") || u.includes("stonarov-demo") || u.includes("example.com") || u.includes("placeholder");
}

export function isInventDemoComment(c: { source?: string; permalink?: string | null; post_url?: string }): boolean {
  if (c.source === "import" || c.source === "invent" || c.source === "replay") return true;
  return isDemoFacebookUrl(c.permalink || c.post_url);
}

/** Only return a URL that should open in a new tab on real Facebook. */
export function facebookOpenUrl(c: { source?: string; permalink?: string | null; post_url?: string }): string | null {
  const href = c.permalink || c.post_url || null;
  if (!href || isInventDemoComment(c) || isDemoFacebookUrl(href)) return null;
  return href;
}

function socOf(q: api.QueueItem): Soc {
  const c = q.classification!;
  const allowed = c.allowed_actions ?? [];
  const cat = c.category;
  const acts: string[] = [];
  // threats, private data and spam: hiding is the main step; an insult is never hidden by default
  if (allowed.includes("hide")) acts.push(cat === "personal_insult" ? "hideAlt" : "hide");
  if (RED.has(cat) || cat === "personal_insult") acts.push("proof");
  if (allowed.includes("escalate")) acts.push("escalate");
  if (cat === "personal_insult") acts.push("dismiss");
  const tab = c.urgent ? "urgent" : c.needs_review || c.confidence === "low" ? "review" : CALM.has(cat) || !acts.length ? "all" : "review";
  // Real Graph permalinks open on Facebook; invent demo URLs (…/posts/demo-1) do not exist there.
  const postLink = facebookOpenUrl(q.comment);
  return {
    id: "c:" + q.comment.id,
    cat,
    tab,
    who: q.comment.author_name || "—",
    post: q.comment.page_name,
    time: when(q.comment.created_at ?? q.comment.captured_at),
    x: q.comment.text,
    span: trigger(q.comment.text, c),
    why: c.reason,
    conf: c.confidence,
    acts,
    live: {
      commentId: q.comment.id,
      category: cat,
      allowed,
      done: q.comment.status === "done",
      postUrl: postLink,
      demoPost: isInventDemoComment(q.comment),
      pageName: q.comment.page_name,
      permalink: q.comment.permalink,
    },
  };
}

const OPEN = new Set<api.ReplyDraft["status"]>(["draft", "blocked", "pending_approval"]);

function claimOf(g: api.ClaimGroup, all: api.ReplyDraft[], byId: Map<string, api.QueueItem>): Claim & { closed: boolean } {
  const mine = all.filter((d) => d.claim_group_id === g.id).sort((a, b) => b.created_at.localeCompare(a.created_at));
  // the newest draft decides: once it is sent or dropped, older drafts left open by the backend do not count
  const closed = !!mine[0] && (mine[0].status === "approved" || mine[0].status === "rejected");
  const open = closed ? null : (mine.find((d) => OPEN.has(d.status)) ?? null);
  const shown = open ?? (closed ? mine[0] : null);
  const samples = g.example_comment_ids
    .map((id) => byId.get(id))
    .filter((q): q is api.QueueItem => !!q)
    .map((q) => [q.comment.author_name || "—", q.comment.text] as [string, string]);
  return {
    id: "g:" + g.id,
    title: "„" + g.title.replace(/\s*\([^)]*\)\s*$/, "") + "“",
    n: () => g.count,
    fids: shown?.fact_proofs.map((p) => p.fact_id) ?? [],
    samples,
    d: shown ? { [shown.tone]: shown.text } : {},
    missing: !shown,
    live: { groupId: g.id, draft: shown },
    closed,
  };
}

function factOf(f: api.TownFact, i: number, used: Map<string, number>): Fact {
  return {
    id: f.id,
    n: i + 1,
    t: f.title,
    x: f.text,
    u: "",
    url: f.source_url,
    ref: f.document_ref,
    source: f.source,
    topic: f.topic,
    from: day(f.valid_from),
    v: 1,
    used: [0, used.get(f.id) ?? 0],
  };
}

let packCache: api.TownPack | null = null;

export async function loadLive(): Promise<LiveData> {
  const [q, groups, drafts, warn, camp, summary, pack, fb] = await Promise.all([
    api.queue("all"),
    api.claims(),
    api.drafts(),
    api.earlyThreats().catch(() => null),
    // UX-04: campaign risk scores stay off the mayor desk (API also returns empty).
    Promise.resolve(null),
    api.summary().catch(() => null),
    packCache ? Promise.resolve(packCache) : api.townPack().catch(() => null),
    api.facebookStatus().catch(() => null),
  ]);
  packCache = pack;
  const byId = new Map(q.map((x) => [x.comment.id, x]));
  // Claim-group members and calm criticism stay out of the to-do piles (UX-02):
  // they are still visible under "Všechny komentáře". Only urgent / hideable items remain.
  const soc = q
    .filter((x) => {
      if (!x.classification) return false;
      if (x.claim_group_id) return false;
      const cat = x.classification.category;
      if (cat === "criticism" || cat === "rude_political") return false;
      return true;
    })
    .map(socOf);
  // Prefer groups with several comments so "approve once for many" is visible.
  const claims = groups
    .map((g) => claimOf(g, drafts, byId))
    .sort((a, b) => b.n() - a.n());

  const used = new Map<string, number>();
  drafts.forEach((d) => d.facts_used.forEach((id) => used.set(id, (used.get(id) ?? 0) + 1)));
  const facts = (pack?.facts ?? []).map((f, i) => factOf(f, i, used));
  // a draft may cite a fact that is not in the pack: still show it as a source
  const known = new Set(facts.map((f) => f.id));
  drafts.forEach((d) =>
    d.fact_proofs.forEach((p) => {
      if (known.has(p.fact_id)) return;
      known.add(p.fact_id);
      facts.push({ id: p.fact_id, n: facts.length + 1, t: p.title, x: p.statement, u: "", url: p.source_url, ref: p.document_ref, from: "", v: 1, used: [0, 1] });
    }),
  );
  return { soc, claims, facts, pack, warn, camp, summary, fb };
}

/** Closed = the group's reply was sent or turned down. */
export const isClosed = (c: Claim) => !!(c as Claim & { closed?: boolean }).closed;
