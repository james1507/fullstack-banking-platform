import { afterEach, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { getLocale, setLocale, t } from '../lib/i18n';
import { VI } from '../lib/vi';
import { formatVND } from '../lib/format';
import { LanguageToggle } from '../components/LanguageToggle';
import { APIError, settingsApi } from '../lib/api';
import { ErrorAlert } from '../components/ui';

const auth = vi.hoisted(() => ({ user: null as null | { locale: string }, updateUser: vi.fn() }));
vi.mock('../auth', () => ({ useAuth: () => auth }));
vi.mock('../lib/api', async (original) => ({
  ...(await original<typeof import('../lib/api')>()),
  settingsApi: { updateProfile: vi.fn() },
}));

afterEach(async () => {
  await setLocale('en');
  auth.user = null;
  vi.clearAllMocks();
});

it('translates known strings, falls back to English and fills placeholders', async () => {
  expect(t('Sign out')).toBe('Sign out');
  await setLocale('vi');
  expect(t('Sign out')).toBe('Đăng xuất');
  expect(t('A string nobody translated')).toBe('A string nobody translated');
  expect(t('Looking good, {name}.', { name: 'Alice' })).toBe('Mọi thứ ổn cả, Alice.');
  expect(t('{missing} stays')).toBe('{missing} stays');
  expect(document.documentElement.lang).toBe('vi');
  expect(localStorage.getItem('moneta.locale')).toBe('vi');
});

it('formats money the Vietnamese way when Vietnamese is chosen', async () => {
  expect(formatVND(1150000)).toBe('1,150,000 ₫');
  await setLocale('vi');
  expect(formatVND(1150000n)).toBe('1.150.000 ₫');
});

it('every placeholder in a Vietnamese string exists in its English key', () => {
  const names = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
  for (const [en, vi] of Object.entries(VI)) expect(names(vi), en).toEqual(names(en));
});

it('toggle switches at once and saves the choice to a signed-in profile', async () => {
  const user = userEvent.setup();
  auth.user = { locale: 'en' };
  vi.mocked(settingsApi.updateProfile).mockResolvedValue({ locale: 'vi' } as never);
  render(<LanguageToggle />);
  await user.click(screen.getByRole('button', { name: 'Switch to Vietnamese' }));
  await waitFor(() => expect(getLocale()).toBe('vi'));
  expect(settingsApi.updateProfile).toHaveBeenCalledWith({ locale: 'vi' });
  await waitFor(() => expect(auth.updateUser).toHaveBeenCalledWith({ locale: 'vi' }));
  expect(screen.getByRole('button', { name: 'Chuyển sang tiếng Anh' })).toHaveTextContent('VI');
});

it('toggle works signed out without calling the API', async () => {
  const user = userEvent.setup();
  render(<LanguageToggle />);
  await user.click(screen.getByRole('button', { name: 'Switch to Vietnamese' }));
  await waitFor(() => expect(getLocale()).toBe('vi'));
  expect(settingsApi.updateProfile).not.toHaveBeenCalled();
});

it('every literal passed to t() has a Vietnamese entry', async () => {
  const { readdirSync, readFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const root = join(process.cwd(), 'src'); // vitest runs from frontend/
  const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter(
    (file) => /\.tsx?$/.test(file) && !file.includes('test'),
  );
  const missing = new Set<string>();
  for (const file of files) {
    const source = readFileSync(join(root, file), 'utf8');
    for (const match of source.matchAll(/\bt\(\s*'((?:[^'\\]|\\.)*)'/g)) {
      const english = match[1].replace(/\\'/g, "'");
      if (!(english in VI)) missing.add(`${file}: ${english}`);
    }
  }
  expect([...missing]).toEqual([]);
});

it('shows API error messages in the chosen language, with unknown ones left as sent', async () => {
  await setLocale('vi');
  const { rerender } = render(
    <ErrorAlert
      error={
        new APIError(
          'INSUFFICIENT_FUNDS',
          'The source account has insufficient funds.',
          422,
          'req-1',
        )
      }
    />,
  );
  expect(screen.getByRole('alert')).toHaveTextContent('Tài khoản nguồn không đủ số dư.');
  expect(screen.getByRole('alert')).toHaveTextContent('Mã yêu cầu: req-1');
  rerender(<ErrorAlert error={new APIError('NEW_CODE', 'A message the dictionary lacks.', 400)} />);
  expect(screen.getByRole('alert')).toHaveTextContent('A message the dictionary lacks.');
});

it('switches only after the dictionary loads, and the last choice wins', async () => {
  const toVietnamese = setLocale('vi');
  expect(getLocale()).toBe('en'); // nothing half-translated while the chunk loads
  const backToEnglish = setLocale('en');
  await Promise.all([toVietnamese, backToEnglish]);
  expect(getLocale()).toBe('en');
  await setLocale('vi');
  expect(t('Sign out')).toBe('Đăng xuất');
});
