import { getLocale } from './i18n';

// Vietnamese groups thousands with dots (1.150.000 ₫); English with commas.
export const formatVND = (value: number | bigint) =>
  `${new Intl.NumberFormat(getLocale() === 'vi' ? 'vi-VN' : 'en-US').format(value)} ₫`;
export const formatDate = (value: string) =>
  new Intl.DateTimeFormat(getLocale() === 'vi' ? 'vi-VN' : 'en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value));
export const shortId = (id: string) => `•••• ${id.slice(-6)}`;
