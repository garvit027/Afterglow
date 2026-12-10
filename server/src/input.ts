import { invalid } from './errors.ts';

export function objectInput(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    invalid('Provide a JSON object.');
  }
  return value as Record<string, unknown>;
}

export function textInput(value: unknown, label: string, max: number) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) {
    invalid(`${label} must contain 1 to ${max} characters.`);
  }
  return value.trim();
}
