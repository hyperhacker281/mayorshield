// CS / EN choice. Wrap the app in <I18nProvider>, then: const { lang, setLang } = useI18n();
// The choice is remembered in this browser and sent to the backend as Accept-Language
// (API_STRUCTURE.md 5.6), so backend sentences come back in the same language.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { setApiLanguage } from "../services/client";

export type Lang = "cs" | "en";
const STORAGE_KEY = "civicshield.lang";

function initialLang(): Lang {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === "cs" || saved === "en") return saved;
  } catch {
    // storage blocked (private mode): fall back to Czech
  }
  return "cs";
}

type I18nValue = { lang: Lang; setLang: (lang: Lang) => void };
const I18nContext = createContext<I18nValue | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  // Set synchronously so the first request already carries the right Accept-Language.
  const [lang, setLangState] = useState<Lang>(() => {
    const first = initialLang();
    setApiLanguage(first);
    return first;
  });

  const setLang = useCallback((next: Lang) => {
    setApiLanguage(next);
    setLangState(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // the choice still applies for this visit
    }
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const value = useMemo(() => ({ lang, setLang }), [lang, setLang]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error("useI18n must be used inside <I18nProvider>");
  return ctx;
}
