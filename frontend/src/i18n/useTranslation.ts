import { useCallback } from 'react';
import { useAppStore, type AppLanguage } from '../store';
import { LANGUAGE_LABELS, translations, type TranslationKey } from './translations';

export { LANGUAGE_LABELS, type AppLanguage, type TranslationKey };

export function translate(language: AppLanguage, key: TranslationKey): string {
  return translations[language]?.[key] ?? translations.en[key] ?? key;
}

export function useTranslation() {
  const language = useAppStore((s) => s.language ?? 'en');
  const setLanguage = useAppStore((s) => s.setLanguage);

  const t = useCallback(
    (key: TranslationKey): string => translate(language, key),
    [language]
  );

  return {
    t,
    language,
    setLanguage,
    languageLabel: LANGUAGE_LABELS[language]?.nativeName ?? 'English',
  };
}

