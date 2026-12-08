// Act 106 / inbox backend — every endpoint from BACKEND_CHECKPOINT.md §1–4.
import client from "./client";

export type Pile = "today" | "this_week" | "can_wait" | "done";
export type MailCategory = "info_request" | "follow_up" | "other" | "spam";

export type MailboxStatus = {
  provider: string;
  connected: boolean;
  mailbox: string | null;
  last_sync_at: string | null;
  send_enabled: boolean;
  detail: string | null;
  waiting: number;
};

export type InboxSummary = {
  piles: Record<string, number>;
  replies_ready: number;
  ready_approval_ids: string[];
  last_sync_at: string | null;
  headline: string;
  severity: Record<string, number>;
};

export type ApprovalCard = {
  id: string;
  source: string;
  kind: string;
  title: string;
  draft: string;
  final_text: string | null;
  reason: string;
  evidence: { label?: string; url?: string; excerpt?: string }[];
  target: { type?: string; id?: string } | null;
  deadline: string | null;
  status: string;
  blocked_reason: string | null;
  allowed_actions: string[];
  undo_until: string | null;
  created_at: string;
  decided_at: string | null;
};

export type EmailMatch = {
  id: string;
  kind: string;
  ref_id: string;
  title: string;
  excerpt: string;
  similarity: number;
  status: string;
};

export type EmailQuestion = {
  id: string;
  request_id: string;
  number: number;
  text: string;
  finding: string;
  coverage: string;
  answer: string | null;
  answer_status: string;
  matches: EmailMatch[];
};

export type TriggerSpan = { start: number; end: number; label?: string };

export type EmailRow = {
  id: string;
  from_name: string;
  from_email: string;
  subject: string;
  preview: string;
  received_at: string;
  category: MailCategory | string;
  pile: Pile | string;
  reason: string;
  summary: string;
  request_id: string | null;
  answer_deadline: string | null;
  days_left: number | null;
  misuse_window_ends: string | null;
  reply_status: string;
  approval_id: string | null;
  severity: "high" | "medium" | "low";
  severity_reason: string;
};

export type EmailDetail = EmailRow & {
  body: string;
  trigger_spans: TriggerSpan[];
  request: { id: string; public_reference: string; status: string } | null;
  questions: EmailQuestion[];
  approval: ApprovalCard | null;
};

export type MisuseIndicator = {
  id: string;
  rule: string;
  side: "for" | "against";
  ground: "a" | "b" | null;
  legal_basis: string | null;
  text: string;
  source_excerpt: string | null;
  status: string;
};

export type MisuseSheet = {
  request_id: string;
  window_ends: string | null;
  days_left: number | null;
  can_refuse: boolean;
  indicators: MisuseIndicator[];
  decision: { decision: string; note: string | null; ground: string | null; letter: string | null; decided_at: string } | null;
  notice: string;
  markers?: { label: string; text: string }[];
  law?: { legal_basis: string; text: string }[];
};

export type FactOut = {
  id: string;
  number: number;
  title: string;
  text: string;
  source: string;
  source_url: string | null;
  checked_by: string;
  valid_from: string | null;
  version: number;
  is_current: boolean;
  created_at: string;
};

export type Act106Request = {
  id: string;
  public_reference: string;
  subject: string;
  requester_name?: string | null;
  received_at?: string | null;
  status?: string;
  email_id?: string | null;
};

export type Overview = {
  saved?: { answered_from_facts?: number; minutes?: number };
  [k: string]: unknown;
};

export type SystemStatus = {
  database?: { ok?: boolean; detail?: string | null };
  llm?: {
    ok?: boolean;
    configured?: boolean;
    live_ok?: boolean;
    model?: string | null;
    provider?: string;
    detail?: string | null;
    live_detail?: string | null;
  };
  [k: string]: unknown;
};

export type ReviseResult = { text: string; ok: boolean; unsupported: { text?: string; start?: number; end?: number }[] };

type List<T> = { items: T[]; total: number };

const get = async <T>(url: string, params?: object) => (await client.get<T>(url, { params })).data;
const post = async <T>(url: string, body?: unknown) => (await client.post<T>(url, body ?? null)).data;
const patch = async <T>(url: string, body: unknown) => (await client.patch<T>(url, body)).data;
const put = async <T>(url: string, body: unknown) => (await client.put<T>(url, body)).data;

async function downloadBlob(url: string, fallbackName: string) {
  const res = await client.get(url, { responseType: "blob" });
  const dispo = String(res.headers["content-disposition"] || "");
  const m = /filename="?([^"]+)"?/i.exec(dispo);
  const name = m?.[1] || fallbackName;
  const href = URL.createObjectURL(res.data);
  const a = document.createElement("a");
  a.href = href;
  a.download = name;
  a.click();
  URL.revokeObjectURL(href);
}

// --- Pošta ---
export const mailboxStatus = () => get<MailboxStatus>("/inbox/status");
export const inboxSummary = () => get<InboxSummary>("/inbox/summary");
export const syncInbox = () =>
  post<{ fetched: number; new: number; sorted: Record<string, number>; requests_created: number; last_sync_at: string }>("/inbox/sync");

export const listEmails = async (pile: Pile, limit = 200) => (await get<List<EmailRow>>("/inbox/emails", { pile, limit })).items;
export const emailDetail = (id: string) => get<EmailDetail>(`/inbox/emails/${id}`);
export const draftReply = (id: string) => post<ApprovalCard>(`/inbox/emails/${id}/draft-reply`);
export const patchEmail = (id: string, body: { category?: string; pile?: string }) => patch<EmailDetail>(`/inbox/emails/${id}`, body);
export const evidencePdf = (id: string) => downloadBlob(`/inbox/emails/${id}/evidence-pdf`, `evidence-${id}.pdf`);

export type DuplicateEmail = {
  id: string;
  from_name: string;
  from_email: string;
  subject: string;
  received_at: string;
  pile: string;
  category: string;
  reply_status: string;
  request_reference: string | null;
  similarity: number;
};
export type DuplicateGroup = {
  id: string;
  subject: string;
  count: number;
  same_sender: boolean;
  senders: string[];
  first_received: string;
  last_received: string;
  answered: boolean;
  emails: DuplicateEmail[];
};
export type DuplicateList = {
  groups: DuplicateGroup[];
  total_groups: number;
  total_duplicates: number;
};
export const listDuplicates = () => get<DuplicateList>("/inbox/duplicates");

// --- Approvals ---
export const listApprovals = async (status = "pending") => (await get<List<ApprovalCard>>("/approvals", { status })).items;
export const getApproval = (id: string) => get<ApprovalCard>(`/approvals/${id}`);
export const approveCard = (id: string, finalText?: string) =>
  post<ApprovalCard>(`/approvals/${id}/approve`, finalText ? { final_text: finalText } : {});
export const rejectCard = (id: string, reason?: string) =>
  post<ApprovalCard>(`/approvals/${id}/reject`, reason ? { reason } : {});
export const undoCard = (id: string) => post<ApprovalCard>(`/approvals/${id}/undo`);
export const reviseCard = (id: string, instruction: string, text?: string) =>
  post<ReviseResult>(`/approvals/${id}/revise`, { instruction, text: text ?? null });
/** AI edit of a reply that is not saved as an approval (e.g. one reply for a stack of duplicates). */
export const reviseText = (instruction: string, text: string, factNumbers: number[]) =>
  post<ReviseResult>("/approvals/revise-text", { instruction, text, fact_numbers: factNumbers });
export const bulkApprove = (ids: string[]) =>
  post<{ approved: ApprovalCard[]; failed: { id: string; detail: string }[]; total_approved: number }>("/approvals/bulk-approve", { ids });

// --- Act 106 / § 11a ---
export const listRequests = async () => (await get<List<Act106Request>>("/act106/requests")).items;
export const getRequest = (id: string) => get<Act106Request & { questions?: EmailQuestion[] }>(`/act106/requests/${id}`);
export const misuseSheet = (requestId: string) => get<MisuseSheet>(`/act106/requests/${requestId}/misuse-assessment`);
export const patchMisuse = (requestId: string, indicators: { id: string; status: "confirmed" | "rejected" }[]) =>
  patch<MisuseSheet>(`/act106/requests/${requestId}/misuse-assessment`, { indicators });
export const misuseDecide = (requestId: string, decision: "provide" | "refuse_part" | "refuse", note?: string) =>
  post<MisuseSheet>(`/act106/requests/${requestId}/misuse-decision`, { decision, note: note ?? null });
export const misusePdf = (requestId: string) =>
  downloadBlob(`/act106/requests/${requestId}/misuse-assessment/pdf`, `paragraf-11a-${requestId}.pdf`);
export const clarifyRequest = (requestId: string) =>
  post<{ approval_id: string; draft: string }>(`/act106/requests/${requestId}/clarify`);

// --- Facts ---
export const listFacts = async () => (await get<List<FactOut>>("/facts")).items;
export const getFact = (id: string) => get<FactOut>(`/facts/${id}`);
export const createFact = (body: { title: string; text: string; source: string; checked_by: string; source_url?: string }) =>
  post<FactOut>("/facts", body);
export const updateFact = (id: string, body: { title: string; text: string; source: string; checked_by: string; source_url?: string; version: number }) =>
  put<FactOut>(`/facts/${id}`, body);
export const checkDraft = (text: string, factIds?: string[]) =>
  post<{ ok: boolean; unsupported: unknown[] }>("/facts/check-draft", { text, fact_ids: factIds ?? [] });

// --- Settings / system / demo ---
export const overview = () => get<Overview>("/overview");
export const systemStatus = () => get<SystemStatus>("/system/status");
export const getSettings = () => get<Record<string, unknown>>("/settings");
export const patchSettings = (body: Record<string, unknown>) => patch<Record<string, unknown>>("/settings", body);
export const demoReset = async (analyze = false) =>
  (await client.post<{ ok?: boolean }>("/demo/reset", null, { params: { analyze } })).data;
export const translateText = (text: string, target_lang: string, source_lang?: string) =>
  post<{ text: string }>("/translate", { text, target_lang, source_lang: source_lang ?? null });
