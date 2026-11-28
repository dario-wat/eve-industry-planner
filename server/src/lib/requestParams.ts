/** Null when the parameter is missing, undefined when it is not a positive integer. */
export function optionalTypeId(value: unknown): number | null | undefined {
  if (value === undefined) {
    return null;
  }
  if (typeof value !== 'string' || !/^\d+$/.test(value)) {
    return undefined;
  }
  const typeId = Number(value);
  return typeId > 0 ? typeId : undefined;
}

/** Null when missing, undefined when not a date; otherwise in ESI's format (no milliseconds). */
export function optionalEsiTimestamp(value: unknown): string | null | undefined {
  if (value === undefined) {
    return null;
  }
  if (typeof value !== 'string') {
    return undefined;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? undefined
    : date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}
