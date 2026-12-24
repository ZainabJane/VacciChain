import { useTranslation } from 'react-i18next';
import { SUPPORTED_LOCALES } from '../i18n';

const LOCALE_LABELS = {
  en: 'EN',
  fr: 'FR',
};

const LANGUAGES = SUPPORTED_LOCALES.map((code) => ({
  code,
  label: LOCALE_LABELS[code] || code.toUpperCase(),
}));

export default function LanguageSelector() {
  const { i18n } = useTranslation();

  const handleChange = (code) => {
    i18n.changeLanguage(code);
    try {
      localStorage.setItem('lang', code);
    } catch {
      // localStorage may be unavailable (e.g. private mode, SSR)
    }
  };

  return (
    <div style={{ display: 'flex', gap: '0.25rem', marginLeft: 'auto' }}>
      {LANGUAGES.map(({ code, label }) => (
        <button
          key={code}
          onClick={() => handleChange(code)}
          aria-pressed={i18n.language === code}
          style={{
            padding: '0.25rem 0.6rem',
            background: i18n.language === code ? '#0ea5e9' : 'transparent',
            color: i18n.language === code ? '#fff' : '#94a3b8',
            border: '1px solid',
            borderColor: i18n.language === code ? '#0ea5e9' : '#334155',
            borderRadius: 6,
            fontSize: '0.8rem',
            cursor: 'pointer',
          }}
        >
          {label}
        </button>
      ))}
    </div>
  );
}