// The one axios instance (base URL from VITE_API_BASE_URL). Other service files import it.
// Every request carries Accept-Language (cs | en) so the backend writes its sentences
// (reason, headline, title, blocked_reason, notice, error detail) in the chosen language.
// See API_STRUCTURE.md section 5.6. Content (emails, drafts, facts) stays Czech.
import axios from "axios";

let language = "cs";

// Called by the I18nProvider before any screen renders, and again on every CS/EN switch.
export function setApiLanguage(lang: string) {
  language = lang;
}

// Sample data answers in the same language, like the backend will (5.6).
export function getApiLanguage(): string {
  return language;
}

// true (default) = services return data from services/mock/* instead of calling the backend.
export const USE_MOCKS = import.meta.env.VITE_USE_MOCKS !== "false";

// true = Facebook screens use the real social-media backend. Implied when mocks are off.
export const USE_SOCIAL_API = import.meta.env.VITE_SOCIAL_API === "true" || !USE_MOCKS;

// true = Pošta / Act 106 use the real inbox backend. Implied when mocks are off.
export const USE_MAIL_API = import.meta.env.VITE_MAIL_API === "true" || !USE_MOCKS;

const client = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL || "http://localhost:8000/api/v1",
  headers: { "Content-Type": "application/json" },
});

client.interceptors.request.use((config) => {
  config.headers.set("Accept-Language", language);
  return config;
});

export default client;
