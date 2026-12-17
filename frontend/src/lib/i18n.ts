import { useSyncExternalStore } from 'react';

export type Locale = 'en' | 'vi';
const KEY = 'moneta.locale';
const listeners = new Set<() => void>();
let current: Locale = readStored();
let requested: Locale = current;
// English readers never download the Vietnamese dictionary; it is a separate chunk.
let VI: Record<string, string> | null = null;
let loading: Promise<void> | null = null;

function readStored(): Locale {
  try {
    return localStorage.getItem(KEY) === 'vi' ? 'vi' : 'en';
  } catch {
    return 'en';
  }
}

export const getLocale = () => current;

/** Resolves once `locale`'s strings are available (immediately for English). */
export function loadDictionary(locale: Locale = current): Promise<void> {
  if (locale === 'en' || VI) return Promise.resolve();
  loading ??= import('./vi').then((module) => {
    VI = module.VI;
  });
  return loading;
}

/** Switches language after its dictionary loads; the last call wins if several overlap. */
export async function setLocale(next: Locale) {
  requested = next;
  await loadDictionary(next);
  if (requested !== next || next === current) return;
  current = next;
  try {
    localStorage.setItem(KEY, next);
  } catch {
    // Private mode: the choice still applies to this tab and the profile keeps it.
  }
  document.documentElement.lang = next;
  listeners.forEach((listener) => listener());
}

/** Re-renders the caller when the language changes. */
export function useLocale() {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, getLocale);
}

/**
 * Translate an English UI string. The English text is the key, so anything not yet in
 * the dictionary falls back to English. `{name}` placeholders are filled from `vars`.
 */
export function t(english: string, vars: Record<string, string | number> = {}) {
  const text = (current === 'vi' && VI?.[english]) || english;
  return text.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in vars ? String(vars[name]) : match,
  );
}
