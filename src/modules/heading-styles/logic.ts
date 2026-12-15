/** Heading styles: levels, presets and settings reading (pure). */

export const HEADING_LEVELS = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;
export type HeadingLevel = (typeof HEADING_LEVELS)[number];
export type HeadingLevels = Partial<Record<HeadingLevel, { color: string; size: number }>>;

const COLOR = /^#[0-9a-f]{6}$/i;

/** Settings sanitizing: known levels only, colors as #rrggbb (or "" for the theme's), sizes 0 (the theme's) to 3 em. */
export function readLevels(raw: unknown): HeadingLevels {
	const out: HeadingLevels = {};
	if (!raw || typeof raw !== "object") return out;
	for (const level of HEADING_LEVELS) {
		const v = (raw as Record<string, unknown>)[level];
		if (!v || typeof v !== "object") continue;
		const { color, size } = v as { color?: unknown; size?: unknown };
		const c = typeof color === "string" && COLOR.test(color) ? color.toLowerCase() : "";
		const s = typeof size === "number" && Number.isFinite(size) ? Math.round(Math.max(0, Math.min(3, size)) * 100) / 100 : 0;
		if (c || s) out[level] = { color: c, size: s };
	}
	return out;
}

const ramp = (colors: string[], sizes: number[]): HeadingLevels => Object.fromEntries(HEADING_LEVELS.map((l, i) => [l, { color: colors[i] ?? "", size: sizes[i] ?? 0 }])) as HeadingLevels;
const SIZES = [2, 1.7, 1.45, 1.25, 1.12, 1.05, 1, 0.95, 0.9];

/** Ready-made styles: the theme's, a rainbow, shades of blue, shades of gray. */
export const HEADING_PRESETS: Record<string, HeadingLevels> = {
	theme: {},
	rainbow: ramp(["#e03131", "#f76707", "#f59f00", "#37b24d", "#1c7ed6", "#7048e8", "#ae3ec9", "#d6336c", "#868e96"], SIZES),
	blue: ramp(["#0b3d91", "#1554b3", "#1c6bd1", "#2f80e4", "#4b94ec", "#68a8f1", "#86bcf5", "#a3cff8", "#bfdffb"], SIZES),
	gray: ramp(["#212529", "#343a40", "#495057", "#5c636a", "#6c757d", "#7d858d", "#8e959c", "#9fa5ab", "#adb5bd"], SIZES),
};
