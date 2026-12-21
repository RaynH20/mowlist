/**
 * Parse a date from the database. Date-only values like "2026-12-23" must be
 * read as LOCAL midnight — `new Date("2026-12-23")` is UTC midnight, which in
 * US time zones shows as the previous day (pros saw jobs a day early).
 */
export function parseLocalDate(value: string): Date {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00`) : new Date(value)
}
