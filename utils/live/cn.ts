/** Joins class names, skipping falsy values (the app has no clsx dependency). */
export function cn(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(' ');
}
