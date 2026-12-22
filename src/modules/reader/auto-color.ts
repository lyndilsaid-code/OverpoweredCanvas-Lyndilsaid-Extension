/**
 * The highlighter's automatic color (18 Dec evening): dark tones, drawn see-through so the words
 * stay easy to read, and never the same as the highlight just before or just after in the book,
 * so neighbouring quotes stay apart at a glance.
 */
export const AUTO_COLORS = ["#1c4e80", "#7a1f2b", "#1f6b46", "#5b2a86", "#8a5a12", "#0f6b73"] as const;

/** The underliner's colors (19 Dec): strong, to be seen at once; they take turns, never two alike side by side. */
export const UNDER_COLORS = ["#e03131", "#1971c2", "#2f9e44", "#f08c00", "#9c36b5", "#0c8599"] as const;

/** A color for a new highlight between `prev` and `next` (their colors, or null), unlike both. */
export function pickAutoColor(prev: string | null, next: string | null, last: string | null = null, palette: readonly string[] = AUTO_COLORS): string {
	const same = (a: string | null, b: string) => !!a && a.toLowerCase() === b.toLowerCase();
	// Starts after the color used last, so highlights made one after the other also change.
	const start = Math.max(0, palette.findIndex((c) => same(last, c)) + 1);
	for (let i = 0; i < palette.length; i++) {
		const c = palette[(start + i) % palette.length]!;
		if (!same(prev, c) && !same(next, c)) return c;
	}
	return palette[0]!;
}

/** True for a dark color ("#rrggbb"): drawn more see-through over text. */
export function isDarkColor(color: string): boolean {
	const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color.trim());
	if (!m) return false;
	const [r, g, b] = [m[1], m[2], m[3]].map((h) => parseInt(h!, 16) / 255);
	return 0.2126 * r! + 0.7152 * g! + 0.0722 * b! < 0.4;
}
