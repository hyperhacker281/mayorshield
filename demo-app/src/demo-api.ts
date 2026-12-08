/**
 * Synthetic API adapter for the public MayorShield/Strazce demonstration.
 *
 * The production Strazce UI talks to a FastAPI service (`/api/v1`) backed by a
 * database and a social-media integration. This public build deliberately has
 * neither: every request below is answered from local, fictional fixtures, and
 * requests to any other origin are refused instead of being forwarded.
 */
import triage from "./fixtures/triage.json";
import velocity from "./fixtures/velocity.json";
import survey from "./fixtures/survey.json";
import policeDraft from "./fixtures/police-draft.txt?raw";
import misdemeanorDraft from "./fixtures/misdemeanor-draft.txt?raw";

const realFetch = window.fetch.bind(window);

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "X-Demo-Data": "synthetic" },
  });

const text = (body: string, status = 200) =>
  new Response(body, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "X-Demo-Data": "synthetic" },
  });

const pause = (ms = 180) => new Promise((resolve) => setTimeout(resolve, ms));

async function respond(path: string, method: string, search: URLSearchParams): Promise<Response | null> {
  if (path === "/healthz") return json({ status: "ok", mode: "synthetic-demo" });

  if (path === "/api/v1/shield/triage" && method === "GET") {
    await pause();
    return json(triage);
  }
  if (path === "/api/v1/shield/velocity" && method === "GET") {
    await pause();
    return json(velocity);
  }
  if (path === "/api/v1/shield/insights" && method === "GET") return json(survey);

  if (path === "/api/v1/social-media/proof-files" && method === "POST") {
    await pause(260);
    return json({ id: "DEMO-EVIDENCE-001", stored: false });
  }

  const legal = path.match(/^\/api\/v1\/shield\/proof-files\/([^/]+)\/legal$/);
  if (legal && method === "GET") {
    if (legal[1] !== "DEMO-EVIDENCE-001") return json({ detail: "Synthetic proof not found" }, 404);
    await pause(220);
    const kind = search.get("kind");
    if (kind === "police") return text(policeDraft);
    if (kind === "misdemeanor") return text(misdemeanorDraft);
    return json({ detail: "Unknown draft type" }, 400);
  }

  if (path === "/api/v1/public/fact-check") {
    return new Response(null, { status: 302, headers: { Location: "/fact-check.html" } });
  }

  if (path.startsWith("/api/")) {
    return json(
      { detail: "This demonstration exposes only the synthetic Strazce endpoints." },
      404,
    );
  }
  return null;
}

// Developers can run the same UI against the local FastAPI service instead:
//   VITE_USE_REAL_API=true VITE_FACT_WIDGET=/api/v1/public/fact-check npm run dev
if (import.meta.env.VITE_USE_REAL_API !== "true") window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  let url: URL;
  try {
    url = new URL(raw, window.location.origin);
  } catch {
    return json({ detail: "Unsupported request URL in this demonstration." }, 400);
  }

  // Never forward a request to a third party from the public demo.
  if (url.origin !== window.location.origin) {
    return json(
      { detail: "The synthetic demonstration does not contact external services." },
      418,
    );
  }

  const path = url.pathname.replace(/\/+$/, "") || "/";
  const method = (
    init?.method ||
    (typeof input === "object" && "method" in input ? input.method : "GET") ||
    "GET"
  ).toUpperCase();
  const synthetic = await respond(path, method, url.searchParams);
  if (synthetic) return synthetic;

  // Same-origin assets (JavaScript, CSS, images) still come from the bundle.
  return realFetch(input as RequestInfo, init);
}) as typeof window.fetch;

