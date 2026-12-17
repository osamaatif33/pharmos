import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';

const modules = import.meta.glob('./locales/*.json', { eager: true }) as Record<string, { default: Record<string, string> }>;

export const dictionaries: Record<string, Record<string, string>> = {};
for (const [path, mod] of Object.entries(modules)) {
  const code = path.replace('./locales/', '').replace('.json', '');
  dictionaries[code] = mod.default;
}

export const LOCALE_META: Record<string, { label: string; dir: 'ltr' | 'rtl'; intl: string }> = {
  en: { label: 'English', dir: 'ltr', intl: 'en-GB' },
  ar: { label: 'العربية', dir: 'rtl', intl: 'ar-EG' },
};

interface Ctx { lang: string; dir: 'ltr' | 'rtl'; setLang: (l: string) => void; t: (key: string, vars?: Record<string, any>) => string; locales: string[]; }
const I18nCtx = createContext<Ctx>(null as any);

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLangState] = useState(() => localStorage.getItem('pharmos.lang') ?? 'ar');
  const dir = LOCALE_META[lang]?.dir ?? 'ltr';
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = dir;
  }, [lang, dir]);
  const value = useMemo<Ctx>(() => ({
    lang, dir,
    locales: Object.keys(dictionaries),
    setLang: (l) => { localStorage.setItem('pharmos.lang', l); setLangState(l); },
    t: (key, vars) => {
      const raw = dictionaries[lang]?.[key] ?? dictionaries.en?.[key] ?? key;
      return vars ? raw.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? '')) : raw;
    },
  }), [lang, dir]);
  return <I18nCtx.Provider value={value}>{children}</I18nCtx.Provider>;
}

export const useI18n = () => useContext(I18nCtx);
