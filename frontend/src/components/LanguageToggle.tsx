import { useAuth } from '../auth';
import { settingsApi } from '../lib/api';
import { getLocale, setLocale, t, useLocale } from '../lib/i18n';

/** EN/VI switch: applies at once, and is saved to the profile when signed in. */
export function LanguageToggle() {
  const { user, updateUser } = useAuth();
  const locale = useLocale();
  const next = locale === 'vi' ? 'en' : 'vi';
  return (
    <button
      type="button"
      className="lang-toggle"
      aria-label={next === 'vi' ? t('Switch to Vietnamese') : t('Switch to English')}
      onClick={() => {
        void setLocale(next);
        // A failed save keeps the local choice; the next profile load reapplies the stored one.
        if (user)
          void settingsApi
            .updateProfile({ locale: next })
            .then(updateUser)
            .catch(() => undefined);
      }}
    >
      <span aria-hidden="true">{getLocale() === 'vi' ? 'VI' : 'EN'}</span>
    </button>
  );
}
