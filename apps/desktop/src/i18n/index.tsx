import { createContext, useContext, useMemo, type ReactNode } from "react";
import {
  DEFAULT_LANGUAGE,
  resolveLocale,
  type LanguagePreference,
  type Locale,
} from "../settings/language";
import { EN, type Messages } from "./en";
import { ZH } from "./zh";

export type { Messages };

export function getMessages(locale: Locale): Messages {
  return locale === "zh" ? ZH : EN;
}

interface I18nContextValue {
  language: LanguagePreference;
  locale: Locale;
  t: Messages;
  setLanguage: (next: LanguagePreference) => void;
}

const defaultLocale = resolveLocale(DEFAULT_LANGUAGE);

const I18nContext = createContext<I18nContextValue>({
  language: DEFAULT_LANGUAGE,
  locale: defaultLocale,
  t: getMessages(defaultLocale),
  setLanguage: () => {},
});

export function I18nProvider({
  language,
  onChangeLanguage,
  children,
}: {
  language: LanguagePreference;
  onChangeLanguage: (next: LanguagePreference) => void;
  children: ReactNode;
}) {
  const value = useMemo<I18nContextValue>(() => {
    const locale = resolveLocale(language);
    return {
      language,
      locale,
      t: getMessages(locale),
      setLanguage: onChangeLanguage,
    };
  }, [language, onChangeLanguage]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}

export function useT(): Messages {
  return useContext(I18nContext).t;
}

export function useLocale(): Locale {
  return useContext(I18nContext).locale;
}
