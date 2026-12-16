// Narrows unknown to a string, boolean or list of strings, the field types of synced JSON files and messages.
export const isString = (value: unknown): value is string => typeof value === "string";
export const isNonEmptyString = (value: unknown): value is string => typeof value === "string" && value !== "";
export const isBoolean = (value: unknown): value is boolean => typeof value === "boolean";
export const isOptional = <T>(value: unknown, check: (v: unknown) => v is T): boolean => value === undefined || check(value);
export const isNonEmptyStringList = (value: unknown): value is string[] => Array.isArray(value) && value.every(isNonEmptyString);
export const isNonBlankString = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";
export const isStringUpTo =
  (max: number) =>
  (value: unknown): value is string =>
    typeof value === "string" && value.length <= max;
export const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
export const isCount = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0;
export const isStringArray = (value: unknown): value is string[] => Array.isArray(value) && value.every(isString);
export const isTimestamp = (value: unknown): value is string => typeof value === "string" && !Number.isNaN(Date.parse(value));
/** Tells whether a value is an ISO 8601 date and time ("2026-10-15T10:00:00.000Z"), not a bare day. */
export function isIsoTimestamp(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value) && Number.isFinite(Date.parse(value));
}
export function isOneOf<T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === "string" && (values as readonly string[]).includes(value);
}

/**
 * Coerces an unknown value to a non-empty trimmed string, returning undefined for blanks and non-strings.
 * @returns The trimmed string, or undefined.
 */
export function parseString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}
