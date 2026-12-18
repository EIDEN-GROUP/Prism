/** Milliseconds to wait before the next automatic try, or null once it's the visitor's turn. */
export const nextRetryDelay = (triesInLastMinute: number): number | null => [1500, 4000, 8000][triesInLastMinute] ?? null;
