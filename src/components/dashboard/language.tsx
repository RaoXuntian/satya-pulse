"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { Languages } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  LANGUAGE_STORAGE_KEY,
  opinionTagLabel,
  productLabel,
  sentimentLabel,
  themeLabel,
  translate,
  type Language,
} from "./messages";

interface LanguageContextValue {
  readonly language: Language;
  readonly setLanguage: (next: Language) => void;
  readonly t: (key: string) => string;
  readonly tTheme: (theme: string) => string;
  readonly tProduct: (product: string) => string;
  readonly tOpinionTag: (tag: string) => string;
  readonly tSentiment: (sentiment: string) => string;
}

const LanguageContext = createContext<LanguageContextValue | null>(null);

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, updateLanguage] = useState<Language>("zh");

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
      if (saved === "en" || saved === "zh") {
        updateLanguage(saved);
      }
    } catch {
      // Ignore storage access errors in restricted webviews.
    }
  }, []);

  useEffect(() => {
    document.documentElement.lang = language === "zh" ? "zh-CN" : "en";
  }, [language]);

  const setLanguage = useCallback((next: Language) => {
    updateLanguage(next);
    try {
      window.localStorage.setItem(LANGUAGE_STORAGE_KEY, next);
    } catch {
      // Ignore storage write errors.
    }
  }, []);

  const t = useCallback((key: string) => translate(language, key), [language]);
  const tTheme = useCallback((theme: string) => themeLabel(language, theme), [language]);
  const tProduct = useCallback((product: string) => productLabel(language, product), [language]);
  const tOpinionTag = useCallback((tag: string) => opinionTagLabel(language, tag), [language]);
  const tSentiment = useCallback((sentiment: string) => sentimentLabel(language, sentiment), [language]);

  const value = useMemo(
    () => ({ language, setLanguage, t, tTheme, tProduct, tOpinionTag, tSentiment }),
    [language, setLanguage, t, tTheme, tProduct, tOpinionTag, tSentiment],
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage(): LanguageContextValue {
  const ctx = useContext(LanguageContext);
  if (!ctx) throw new Error("LanguageProvider is required");
  return ctx;
}

export function LanguageToggle() {
  const { language, setLanguage } = useLanguage();
  const next = language === "zh" ? "en" : "zh";
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="h-8 shrink-0 rounded-full border-white/[0.12] bg-white/[0.04] px-3 text-xs text-slate-200 hover:border-cyan-400/40 hover:bg-white/[0.08]"
      aria-label={language === "zh" ? "Switch to English" : "切换到中文"}
      onClick={() => setLanguage(next)}
    >
      <Languages className="size-3.5 text-cyan-300" aria-hidden="true" />
      <span>{language === "zh" ? "English" : "中文"}</span>
    </Button>
  );
}
