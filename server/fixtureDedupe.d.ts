// Only what the browser uses; the rest of the module is server-side.
export function dedupeMatches<T>(list: T[], onMerge?: (...args: unknown[]) => void): T[];
