"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { Languages } from "lucide-react";
import { Button } from "@/components/ui/button";
import { languageCookie, languageTag, translate, type Language } from "./messages";

const LanguageContext = createContext<{
  language: Language;
  setLanguage: (language: Language) => void;
} | null>(null);

export function LanguageProvider({ initialLanguage, children }: { initialLanguage: Language; children: ReactNode }) {
  const [language, updateLanguage] = useState(initialLanguage);
  const setLanguage = useCallback((next: Language) => {
    document.cookie = `${languageCookie}=${next}; Path=/; Max-Age=31536000; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`;
    updateLanguage(next);
  }, []);
  useEffect(() => {
    document.documentElement.lang = languageTag[language];
  }, [language]);
  const value = useMemo(() => ({ language, setLanguage }), [language, setLanguage]);
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage() {
  const context = useContext(LanguageContext);
  if (!context) throw new Error("Language provider required");
  const { language } = context;
  const t = useCallback((message: string, values?: Readonly<Record<string, string | number>>) =>
    translate(language, message, values), [language]);
  const label = useCallback((code: string) => t(code.replaceAll("_", " ")), [t]);
  return { ...context, t, label, locale: language === "zh" ? "zh-CN" : "en-US" };
}

export function LanguageToggle() {
  const { language, setLanguage } = useLanguage();
  const next = language === "en" ? "zh" : "en";
  return <Button type="button" variant="outline" size="sm" className="shrink-0"
    aria-label={language === "en" ? "切换到中文" : "Switch to English"}
    onClick={() => setLanguage(next)}>
    <Languages aria-hidden="true" />
    <span lang={languageTag[next]}>{language === "en" ? "中文" : "English"}</span>
  </Button>;
}
