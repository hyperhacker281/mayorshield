// The social-media backend (API_STRUCTURE.md 5.5, branch feature/social-media), one function per endpoint.
// MayorDesk (src/v2) turns these into list items; see src/v2/live.ts.
//
// The backend has no undo. MayorDesk holds every decision for its undo window (the toast) and
// only then calls the function here, so a click inside the window never reaches the backend.
import client from "./client";

// ---- backend shapes ----
export type SocialCategory = "criticism" | "rude_political" | "personal_insult" | "false_or_repeated_claim" | "threat" | "private_info" | "spam";
export const CATEGORIES: SocialCategory[] = ["criticism", "rude_political", "personal_insult", "false_or_repeated_claim", "threat", "private_info", "spam"];

export type Classification = {
  category: SocialCategory;
  secondary_tags?: string[];
  evidence_quote: string | null;
  reason: string;
  confidence: "low" | "medium" | "high";
  suggested_action: "none" | "reply" | "hide_with_approval" | "escalate" | "proof_file";
  urgent: boolean;
  needs_review: boolean;
  trigger_spans: { start: number; end: number; label: string }[];
  /** What the backend accepts for this comment (criticism is never hidden or escalated). */
  allowed_actions: string[];
  model?: string | null;
};
export type Comment = {
  id: string;
  page_name: string;
  page_url: string;
  post_url: string;
  author_name: string | null;
  text: string;
  permalink: string | null;
  created_at: string | null;
  captured_at: string;
  source: string;
  status: "new" | "classified" | "needs_review" | "done";
};
export type QueueItem = { comment: Comment; classification: (Classification & { rule_hits?: string[] }) | null; claim_group_id: string | null };
export type ClaimGroup = { id: string; title: string; summary: string | null; first_seen: string | null; last_seen: string | null; count: number; example_comment_ids: string[] };
export type FactProof = { fact_id: string; title: string; statement: string; source: string; source_url: string | null; document_ref: string | null };
export type Tone = "neutral" | "warm" | "brief";
export type ReplyDraft = {
  id: string;
  claim_group_id: string | null;
  text: string;
  tone: Tone;
  facts_used: string[];
  fact_proofs: FactProof[];
  number_check_passed: boolean;
  blocked_numbers: string[];
  status: "draft" | "blocked" | "pending_approval" | "approved" | "rejected";
  model: string | null;
  created_at: string;
};
export type Decision = { id: string; target_type: string; target_id: string; action: string; new_category: SocialCategory | null; note: string | null; created_at: string };
type List<T> = { items: T[]; total: number };

const get = async <T>(url: string, params?: object) => (await client.get<T>(url, { params })).data;
const post = async <T>(url: string, body?: unknown, params?: object) => (await client.post<T>(url, body ?? null, { params })).data;
const S = "/social-media";

// ---- reading ----
export const queue = async (tab: "urgent" | "review" | "all" = "all") => (await get<List<QueueItem>>(`${S}/queue`, { tab })).items;
export const claims = async () => (await get<List<ClaimGroup>>(`${S}/claims`)).items;
export const drafts = async (groupId?: string) => (await get<List<ReplyDraft>>(`${S}/drafts`, groupId ? { claim_group_id: groupId } : undefined)).items;
export const decisions = async () => (await get<List<Decision>>(`${S}/decisions`)).items;

export type Summary = { date: string; total_comments: number; by_category: Record<string, number>; needs_review: number; urgent: number; replies_ready: number; headline: string };
export const summary = () => get<Summary>(`${S}/summary`);

// ---- one comment ----
/** Escalate / change category / dismiss (keep, mark as read) one comment. */
export async function decide(commentId: string, action: "escalate" | "change_category" | "dismiss", newCategory?: SocialCategory, note?: string) {
  return post<Decision>(`${S}/queue/${commentId}/decision`, { action, new_category: newCategory ?? null, note: note ?? null });
}
export type HideResult = { comment_id: string; status: string; provider: string; live: boolean; detail: string; at: string };
export const hide = (commentId: string, reason: string) => post<HideResult>(`${S}/hide`, { comment_id: commentId, reason });

// ---- reply drafts ----
export const redraft = (groupId: string, tone: Tone) => post<ReplyDraft>(`${S}/claims/${groupId}/reply-draft`, { tone });
/** Saves an edited draft; the backend runs the number check again (see blocked_numbers). */
export async function editDraft(draftId: string, text: string): Promise<ReplyDraft> {
  return (await client.patch<ReplyDraft>(`${S}/drafts/${draftId}`, { final_text: text })).data;
}
export type ApplyResult = {
  draft: ReplyDraft;
  applied_count: number;
  skipped_count: number;
  applied: { comment_id: string; author_name: string | null; text: string; send_status: string; detail: string | null; graph_id?: string | null; live?: boolean }[];
  notes: string;
  facebook_live: boolean;
};
export const approveAndApply = (draftId: string, finalText?: string) =>
  post<ApplyResult>(`${S}/drafts/${draftId}/approve-and-apply`, { final_text: finalText ?? null, apply_to_group: true });
export const dismissDraft = (draftId: string) => post<Decision>(`${S}/decisions`, { target_type: "reply_draft", target_id: draftId, action: "dismiss" });

// ---- early warning and campaigns ----
export type Signal = {
  kind: string;
  severity: "watch" | "rising" | "critical";
  title: string;
  detail: string;
  page_name: string | null;
  page_url: string | null;
  comment_ids: string[];
  evidence_quotes: string[];
  why_future_risk: string;
  recommended_action: string;
};
export type EarlyThreats = {
  town_name: string;
  scanned_at: string;
  pages_watched: number;
  comments_scanned: number;
  critical: number;
  rising: number;
  watch: number;
  signals: Signal[];
  headline: string;
  proof_ids: string[];
};
export async function earlyThreats(prepareProofs = false): Promise<EarlyThreats> {
  const data = await get<EarlyThreats>(`${S}/early-threats`, { prepare_proofs: prepareProofs });
  data.proof_ids.forEach(rememberProof);
  return data;
}
export type Campaigns = {
  risk: string;
  clusters: { title: string; summary: string; count: number; page_count: number; comment_ids: string[]; examples: string[]; cross_page: boolean }[];
  notes: string;
};
export const campaigns = () => get<Campaigns>(`${S}/campaigns`);

// ---- evidence files ----
export type ProofFile = {
  id: string;
  title: string;
  comment_ids: string[];
  bundle_hash: string;
  timeline: { comment_id: string; author_name?: string | null; text: string; category?: string | null; reason?: string | null; item_hash?: string }[];
  created_at: string;
  notes: string;
};
const PROOFS_KEY = "civicshield.proofs";
/** The backend has no "list evidence files" endpoint, so this browser remembers the ids it made. */
export function rememberedProofs(): string[] {
  try {
    return JSON.parse(localStorage.getItem(PROOFS_KEY) ?? "[]") as string[];
  } catch {
    return [];
  }
}
function rememberProof(id: string) {
  const ids = rememberedProofs();
  if (ids.includes(id)) return;
  try {
    localStorage.setItem(PROOFS_KEY, JSON.stringify([id, ...ids]));
  } catch {
    // storage blocked: the file still exists on the server
  }
}
export async function createProof(title: string, commentIds: string[]): Promise<ProofFile> {
  const data = await post<ProofFile>(`${S}/proof-files`, { title: title.slice(0, 500), comment_ids: commentIds.slice(0, 200) });
  rememberProof(data.id);
  return data;
}
export const getProof = (id: string) => get<ProofFile>(`${S}/proof-files/${id}`);
export async function listProofs(): Promise<ProofFile[]> {
  const found = await Promise.all(rememberedProofs().map((id) => getProof(id).catch(() => null)));
  return found.filter((p): p is ProofFile => !!p);
}
/** Saves the evidence report as PDF (police / lawyer). */
export async function downloadProof(id: string) {
  try {
    const res = await client.get(`${S}/proof-files/${id}/pdf`, { responseType: "blob" });
    const ctype = String(res.headers["content-type"] || "");
    if (!ctype.includes("pdf")) {
      // FastAPI 404/500 often arrives as a JSON blob when responseType is blob
      const errText = await (res.data as Blob).text();
      throw new Error(errText.slice(0, 200) || "PDF download failed");
    }
    const dispo = String(res.headers["content-disposition"] || "");
    const m = /filename="?([^"]+)"?/i.exec(dispo);
    const name = m?.[1] || `dukazy-${id.slice(0, 8)}.pdf`;
    const url = URL.createObjectURL(res.data);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  } catch (e: unknown) {
    const ax = e as { response?: { status?: number; data?: Blob } };
    if (ax.response?.status === 404) {
      throw new Error("PDF endpoint missing – restart the backend, then try again.");
    }
    throw e;
  }
}

// ---- town facts (the fact pack replies are built from) ----
export type TownFact = {
  id: string;
  topic: string | null;
  title: string;
  text: string;
  numbers: string[];
  source: string;
  source_url: string | null;
  document_ref: string | null;
  checked_by: string | null;
  valid_from: string | null;
};
export type TownPack = {
  town_name: string;
  official_page_url: string | null;
  bulletin_url: string | null;
  budget_url: string | null;
  contracts_portal: string | null;
  how_to_verify: string[];
  facts: TownFact[];
};
export const townPack = () => get<TownPack>(`${S}/facts`);

// ---- Facebook connection ----
export type FacebookStatus = {
  connected: boolean;
  send_enabled: boolean;
  live_ready: boolean;
  page_id: string | null;
  page_name: string | null;
  demo_post_id: string | null;
  graph_version: string;
  app_id_configured: boolean;
  webhook_verify_configured: boolean;
  token_present: boolean;
  token_hint: string | null;
  detail: string;
  oauth_scopes: string[];
  oauth_url: string | null;
};
export const facebookStatus = () => get<FacebookStatus>(`${S}/facebook/status`);
export const connectFacebook = (body: { page_access_token?: string; page_id?: string; demo_post_id?: string; send_enabled: boolean }) =>
  post<FacebookStatus>(`${S}/facebook/connect`, body);
export type FacebookPost = { id: string; message?: string; permalink_url?: string; created_time?: string };
export const facebookPosts = async () => (await get<List<FacebookPost>>(`${S}/facebook/posts`)).items;
export type Ingest = { inserted: number; duplicates: number; comment_ids: string[]; notes?: string };
export const syncFacebook = (postId?: string) => post<Ingest>(`${S}/facebook/sync-comments`, null, postId ? { post_id: postId } : undefined);
export type SendLogEntry = { action: string; comment_id: string; status: string; provider?: string; live: boolean; at: string; detail?: string | null; text?: string | null; reason?: string | null };
export const sendLog = async () => (await get<List<SendLogEntry>>(`${S}/facebook/send-log`)).items;

// ---- demo data and tools ----
export const DEMO_FILES = ["stonarov_comments.json", "social_comments.json"];
export const replay = (file: string) => post<Ingest>(`${S}/replay/start`, { file, speed: 1 });
export async function importComments(file: File): Promise<Ingest> {
  const form = new FormData();
  form.append("file", file);
  return (await client.post<Ingest>(`${S}/comments/import`, form, { headers: { "Content-Type": "multipart/form-data" } })).data;
}
export const runWorker = () => post<Record<string, unknown>>(`${S}/worker/run`, null, { batch_size: 50 });
export async function resetStore() {
  await post(`${S}/reset`);
  try {
    localStorage.removeItem(PROOFS_KEY);
  } catch {
    // ignore
  }
}
export const classify = (text: string) => post<Classification & { secondary_tags: string[] }>(`${S}/classify`, { text });
export async function health(): Promise<boolean> {
  try {
    await client.get("/health");
    return true;
  } catch {
    return false;
  }
}
