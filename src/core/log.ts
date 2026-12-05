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
