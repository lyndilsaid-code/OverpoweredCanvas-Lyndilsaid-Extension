/**
 * The plugin's own problem reports: printed to the console as before and, while the debug log
 * (Diagnostics module) is on, kept there too, so they can be sent from devices without
 * developer tools.
 */

export type LogSink = (level: "error" | "warn" | "trace", args: unknown[]) => void;

let sink: LogSink | null = null;

/** The debug log listens here (null: nobody). */
export function setLogSink(next: LogSink | null): void {
	sink = next;
}

export function logError(...args: unknown[]): void {
	console.error(...args);
	sink?.("error", args);
}

/** What a gesture was taken for (pinch, pan, a touch ignored as a palm…): only in the debug log, not the console. */
export function logTrace(...args: unknown[]): void {
	sink?.("trace", args);
}

export function logWarn(...args: unknown[]): void {
	console.warn(...args);
	sink?.("warn", args);
}

/**
 * Work the plugin timed (23 Dec: when the app stalls, the debug log says what was busy). Spans of
 * 50 ms or more go into the log; the last ones are kept so a stall can name what ran just before.
 */
export interface Span {
	name: string;
	ms: number;
	at: number;
	detail: string;
}
const spans: Span[] = [];
const SPAN_LOG_MS = 50;

/** Notes a piece of work that took `ms` (logged when it is long). */
export function noteSpan(name: string, ms: number, detail = ""): void {
	const at = performance.now();
	spans.push({ name, ms, at, detail });
	if (spans.length > 64) spans.shift();
	if (ms >= SPAN_LOG_MS) sink?.("trace", [`perf: ${name} ${Math.round(ms)} ms`, ...(detail ? [detail] : [])]);
}

/** Runs `f` and notes how long it took. */
export function timed<T>(name: string, f: () => T, detail?: () => string): T {
	const t0 = performance.now();
	try {
		return f();
	} finally {
		const ms = performance.now() - t0;
		if (ms >= 4) noteSpan(name, ms, ms >= SPAN_LOG_MS ? (detail?.() ?? "") : "");
	}
}

/** The longest timed work that ended in the last `withinMs` (busiest first). */
export function recentSpans(withinMs: number): Span[] {
	const since = performance.now() - withinMs;
	return spans.filter((s) => s.at >= since).sort((a, b) => b.ms - a.ms);
}
