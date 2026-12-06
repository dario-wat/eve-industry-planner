/** Thrown by the helpers below; Controller answers it with 400 and the message. */
export class BadRequestError extends Error {}

function parsePositiveInt(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  }
  if (typeof value === 'string' && /^\d+$/.test(value)) {
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

/** A positive integer, given as a number or a numeric string. */
export function requirePositiveInt(value: unknown, name: string): number {
  const parsed = parsePositiveInt(value);
  if (parsed === null) {
    throw new BadRequestError(`${name} must be a positive integer`);
  }
  return parsed;
}

export function requireString(value: unknown, name: string): string {
  if (typeof value !== 'string') {
    throw new BadRequestError(`${name} must be a string`);
  }
  return value;
}

/** An array of positive integers. */
export function requireIntArray(value: unknown, name: string): number[] {
  if (!Array.isArray(value)) {
    throw new BadRequestError(`${name} must be an array of positive integers`);
  }
  return value.map((item) => requirePositiveInt(item, `${name}[]`));
}

/** Null when the parameter is missing. */
export function optionalTypeId(value: unknown): number | null {
  return value === undefined ? null : requirePositiveInt(value, 'typeId');
}

/** Null when missing; otherwise in ESI's format (no milliseconds). */
export function optionalEsiTimestamp(value: unknown, name: string): string | null {
  if (value === undefined) {
    return null;
  }
  const date = typeof value === 'string' ? new Date(value) : null;
  if (date === null || Number.isNaN(date.getTime())) {
    throw new BadRequestError(`${name} must be a date`);
  }
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}
