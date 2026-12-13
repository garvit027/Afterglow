import { invalid } from './errors.ts';

export function objectInput(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    invalid('Provide a JSON object.');
  }
  return value as Record<string, unknown>;
}

export function textInput(value: unknown, label: string, max: number) {
  if (typeof value === 'string' && value.includes('\0')) invalid(`${label} contains an invalid character.`);
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) {
    invalid(`${label} must contain 1 to ${max} characters.`);
  }
  return value.trim();
}

export const MAX_SEATS = 1_000_000;
export const MAX_PRICE = 1_000_000;

export function seatCount(value: unknown, label: string, minimum = 1) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < minimum || value > MAX_SEATS) {
    invalid(`${label} must be a whole number between ${minimum} and ${MAX_SEATS.toLocaleString('en-US')}.`);
  }
  return value;
}

export function priceInCents(value: unknown, label: string) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > MAX_PRICE || Number(value.toFixed(2)) !== value) {
    invalid(`${label} must be between 0 and ${MAX_PRICE.toLocaleString('en-US')} with up to two decimal places.`);
  }
  return Math.round(value * 100);
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-]\d{2}:[0-5]\d)$/;

export function isoDate(value: unknown, label: string, dateBoundary?: 'start' | 'end') {
  if (typeof value !== 'string') invalid(`${label} must be a date or timestamp.`);

  const dateOnly = dateBoundary && DATE_ONLY.test(value);
  if (!dateOnly && !TIMESTAMP.test(value)) {
    invalid(`${label} must include a valid time and time zone.`);
  }
  const day = value.slice(0, 10);
  const midnight = new Date(`${day}T00:00:00.000Z`);
  if (Number.isNaN(midnight.getTime()) || !midnight.toISOString().startsWith(day)) {
    invalid(`${label} must be a real calendar date.`);
  }

  const timestamp = dateOnly
    ? `${day}T${dateBoundary === 'end' ? '23:59:59.999' : '00:00:00.000'}Z`
    : value;
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime()) || date.toISOString().length !== 24) invalid(`${label} is outside the supported calendar range.`);
  return date.toISOString();
}

export function nullableText(value: unknown, label: string, max: number) {
  if (value == null || (typeof value === 'string' && !value.trim())) return null;
  return textInput(value, label, max);
}
