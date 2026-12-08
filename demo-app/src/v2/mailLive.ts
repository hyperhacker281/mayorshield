// Pošta / Act 106 on the real inbox backend → same Mail shape as the sample letters.
import { USE_MAIL_API } from "../services/client";
import * as inbox from "../services/inboxLive";
import type { Indicator, Mail, Question } from "./types";

export const LIVE_MAIL = USE_MAIL_API;

function when(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getDate()}. ${d.getMonth() + 1}. ${p(d.getHours())}:${p(d.getMinutes())}`;
}

const day = (s: string | null | undefined) => {
  if (!s) return "";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  return m ? `${+m[3]}. ${+m[2]}. ${m[1]}` : s;
};

function factIdFromEvidenceUrl(url?: string): string | null {
  if (!url) return null;
  const m = /\/facts\/([0-9a-f-]{36})/i.exec(url);
  return m ? m[1] : null;
}

function questionOf(q: inbox.EmailQuestion): Question {
  const match = q.matches.find((x) => x.status === "confirmed") ?? q.matches.find((x) => x.kind === "fact") ?? q.matches[0];
  const fid = match?.kind === "fact" ? match.ref_id : null;
  const finding = q.finding in { already_answered: 1, new_period: 1, outstanding: 1, changed_scope: 1, uncertain: 1 } ? q.finding : "outstanding";
  const coverage = q.coverage in { supported: 1, partly_supported: 1, no_source: 1, needs_clarification: 1 } ? q.coverage : "no_source";
  return {
    n: q.number,
    t: q.text.replace(/\s+/g, " ").trim().slice(0, 280),
    f: finding,
    c: coverage,
    fid,
    a: q.answer || match?.excerpt || "",
  };
}

function mailOf(d: inbox.EmailDetail, sheet: inbox.MisuseSheet | null, sendEnabled: boolean): Mail {
  const approval = d.approval;
  const dfids =
    approval?.evidence.map((e) => factIdFromEvidenceUrl(e.url)).filter((x): x is string => !!x) ??
    d.questions.flatMap((q) => q.matches.filter((m) => m.kind === "fact").map((m) => m.ref_id));
  const uniq = [...new Set(dfids)];
  const ind: Indicator[] = (sheet?.indicators ?? []).map((i) => ({
    id: i.id,
    side: i.side,
    t: i.text,
    g: i.ground ?? undefined,
    lb: i.legal_basis ?? undefined,
    x: i.source_excerpt ?? undefined,
  }));
  const reason = d.reason || d.severity_reason || d.summary;
  const threat = (d.trigger_spans || []).some((s) => s.label === "threat" || s.label === "family");
  return {
    id: "m:" + d.id,
    pile: d.pile,
    cat: threat ? d.category : d.category,
    src: "email",
    ref: d.request?.public_reference,
    from: d.from_name || d.from_email,
    subj: d.subject,
    recv: when(d.received_at) || day(d.received_at),
    due: day(d.answer_deadline) || undefined,
    daysLeft: d.days_left,
    el: d.days_left != null ? Math.max(0, 15 - d.days_left) : undefined,
    w11: day(d.misuse_window_ends) || undefined,
    w11left: sheet?.days_left ?? undefined,
    dl: !!d.misuse_window_ends,
    ready: d.reply_status === "ready" || !!approval,
    nocheck: !approval?.blocked_reason, // blocked drafts still need a number check in the UI
    why: [reason, reason],
    sum: d.summary || d.preview,
    qs: d.questions.length ? d.questions.map(questionOf) : undefined,
    ind: ind.length ? ind : undefined,
    draft: approval?.final_text || approval?.draft || undefined,
    dfids: uniq.length ? uniq : undefined,
    body: d.body,
    live: {
      emailId: d.id,
      approvalId: approval?.id ?? d.approval_id,
      requestId: d.request_id ?? d.request?.id ?? null,
      replyStatus: d.reply_status,
      canRefuse: !!sheet?.can_refuse,
      sendEnabled,
      fromEmail: d.from_email,
      severity: d.severity,
      severityReason: d.severity_reason,
      blockedReason: approval?.blocked_reason ?? null,
      allowedActions: approval?.allowed_actions ?? [],
      evidence: approval?.evidence ?? [],
      triggerSpans: d.trigger_spans ?? [],
      decision: sheet?.decision ?? null,
      notice: sheet?.notice,
      indicatorStatus: Object.fromEntries((sheet?.indicators ?? []).map((i) => [i.id, i.status])),
      markers: sheet?.markers ?? [],
      law: sheet?.law ?? [],
    },
  };
}

export type MailLiveData = {
  mail: Mail[];
  mailbox: inbox.MailboxStatus | null;
  inboxSummary: inbox.InboxSummary | null;
  duplicates: inbox.DuplicateList | null;
  officeFacts: { id: string; n: number; t: string; x: string; u: string; url: string | null; source: string; from: string; v: number; used: [number, number] }[];
};

export async function loadMailLive(): Promise<MailLiveData> {
  const [mailbox, summary, officeFacts, duplicates] = await Promise.all([
    inbox.mailboxStatus().catch(() => null),
    inbox.inboxSummary().catch(() => null),
    inbox.listFacts().catch(() => [] as inbox.FactOut[]),
    inbox.listDuplicates().catch((err) => {
      console.warn("[mailLive] /inbox/duplicates failed", err);
      return null;
    }),
  ]);
  // If the parallel call failed (backend mid-reload), retry once after the mailbox load.
  let dupes = duplicates;
  if (!dupes) {
    dupes = await inbox.listDuplicates().catch((err) => {
      console.warn("[mailLive] /inbox/duplicates retry failed", err);
      return null;
    });
  }
  const piles: inbox.Pile[] = ["today", "this_week", "can_wait", "done"];
  const rows = (await Promise.all(piles.map((p) => inbox.listEmails(p).catch(() => [] as inbox.EmailRow[])))).flat();

  const details = await Promise.all(
    rows.map(async (row) => {
      try {
        const detail = await inbox.emailDetail(row.id);
        let sheet: inbox.MisuseSheet | null = null;
        if (detail.request_id || detail.request?.id) {
          const rid = detail.request_id || detail.request!.id;
          sheet = await inbox.misuseSheet(rid).catch(() => null);
        }
        return mailOf(detail, sheet, !!mailbox?.send_enabled);
      } catch {
        // list row only — still show something
        return mailOf(
          {
            ...row,
            body: row.preview,
            trigger_spans: [],
            request: null,
            questions: [],
            approval: null,
          },
          null,
          !!mailbox?.send_enabled,
        );
      }
    }),
  );

  return {
    mail: details,
    mailbox,
    inboxSummary: summary,
    duplicates: dupes,
    officeFacts: officeFacts.map((f) => ({
      id: f.id,
      n: f.number,
      t: f.title,
      x: f.text,
      u: "",
      url: f.source_url,
      source: f.source,
      from: day(f.valid_from),
      v: f.version,
      used: [0, 0] as [number, number],
    })),
  };
}

export { inbox };
