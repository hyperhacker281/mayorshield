// Shapes of the MayorDesk v2.0 demo data (same as the wireframe).
import type { ReplyDraft } from "../services/socialLive";

export type Fact = {
  id: string;
  /** Full source link (backend facts); sample facts use `u` on stonarov.cz. */
  url?: string | null;
  ref?: string | null;
  /** Backend facts: where it was published and its topic. */
  source?: string;
  topic?: string | null;
  n: number;
  t: string;
  x: string;
  u: string;
  from: string;
  v: number;
  used: [number, number];
  old?: string;
  oldFrom?: string;
  isNew?: boolean;
  claim?: string;
};

export type Question = { n: number; t: string; f: string; c: string; fid: string | null; a: string };
export type Indicator = { id: string; side: "for" | "against"; t: string; g?: string; lb?: string; x?: string };

export type Mail = {
  id: string;
  pile: string;
  cat: string;
  src: string;
  ref?: string;
  from: string;
  subj: string;
  recv: string;
  due?: string;
  el?: number;
  /** Live Act 106: days left until answer deadline (preferred over 15−el). */
  daysLeft?: number | null;
  w11?: string;
  w11left?: number;
  dl?: boolean;
  ready?: boolean;
  nocheck?: boolean;
  why: [string, string];
  sum: string;
  qs?: Question[];
  ind?: Indicator[];
  draft?: string;
  dfids?: string[];
  link?: string;
  fid?: string;
  body?: string;
  /** Set when the email comes from the inbox / Act 106 backend. */
  live?: {
    emailId: string;
    approvalId: string | null;
    requestId: string | null;
    replyStatus: string;
    canRefuse: boolean;
    sendEnabled: boolean;
    fromEmail?: string;
    severity?: "high" | "medium" | "low";
    severityReason?: string;
    blockedReason?: string | null;
    allowedActions?: string[];
    evidence?: { label?: string; url?: string; excerpt?: string }[];
    triggerSpans?: { start: number; end: number; label?: string }[];
    decision?: { decision: string; note: string | null; letter: string | null; decided_at: string } | null;
    notice?: string;
    indicatorStatus?: Record<string, string>;
    markers?: { label: string; text: string }[];
    law?: { legal_basis: string; text: string }[];
  };
};

export type Soc = {
  id: string;
  kind?: "page";
  cat: string;
  tab: string;
  who: string;
  post: string;
  time: string;
  x: string;
  span?: string;
  why: string;
  conf: string;
  acts: string[];
  fid?: string;
  /** Set when the comment comes from the social-media backend. */
  live?: {
    commentId: string;
    category: string;
    allowed: string[];
    done: boolean;
    /** Prefer comment permalink; fall back to the post URL (never the bare page). Null for invent demo. */
    postUrl?: string | null;
    /** True when the comment is from invented demo data (no real Facebook post). */
    demoPost?: boolean;
    pageName?: string | null;
    permalink?: string | null;
  };
};

export type Claim = {
  id: string;
  title: string;
  n: () => number;
  fids: string[];
  samples: [string, string][];
  d: Partial<Record<"neutral" | "warm" | "brief", string>>;
  edited?: string;
  fair?: boolean;
  missing?: boolean;
  /** Set when the claim group comes from the social-media backend. */
  live?: { groupId: string; draft: ReplyDraft | null };
};
