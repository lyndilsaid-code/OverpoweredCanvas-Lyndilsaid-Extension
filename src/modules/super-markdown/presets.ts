/**
 * Enhanced Markdown: text looks (23 Dec, session 8). An outline shown so that it reads like a
 * normal text instead of lists one under the other. Only the view: the note's lines never change.
 * Off by default; what the user set on a line (sizes, colors, marks) stays above the look.
 *
 * - headings: the first levels look like headings (level 1 like a section title, 2 and 3 like
 *   sub-titles), the levels under them are an outline again, from the left edge;
 * - textbook: the first level is a title, the next ones are paragraphs, deeper ones a little in,
 *   in a quieter tone;
 * - essay: every line a paragraph (first line indented), a blank line before each first-level one;
 * - notes: list signs and lines stay, but in a lighter way (small dashes, tighter, less indent);
 * - deep (24 Dec): for deep outlines. The deeper a section's outline goes, the more of its first
 *   levels stop moving right: the first starts at the edge without a sign (in bold), the next ones
 *   at the edge with a level symbol, and only the levels after them are a real, indented outline
 *   (at most three steps in, then half steps), so the text keeps the column's width. A shallow
 *   section (three levels or fewer) stays as written.
 */
export const TEXT_PRESETS = ["none", "headings", "textbook", "essay", "notes", "deep"] as const;
export type TextPreset = (typeof TEXT_PRESETS)[number];

/** How a list line at this depth looks: `role` names its CSS look, `indent` its indent in levels (it may be a fraction). */
export function presetLook(preset: TextPreset, depth: number, sectionDepth = depth): { role: string; indent: number } | null {
	switch (preset) {
		case "deep": {
			const levels = sectionDepth + 1;
			if (levels <= 3) return null;
			// How many of the first levels lie flat at the edge: enough to leave three real steps, at most three.
			const flat = Math.min(3, levels - 3);
			if (depth < flat) return depth === 0 ? { role: "flat", indent: 0 } : { role: `mark${depth}`, indent: 0 };
			const step = depth - flat;
			return { role: "list", indent: step <= 3 ? step : 3 + (step - 3) * 0.5 };
		}
		case "headings":
			return depth < 3 ? { role: `h${depth + 2}`, indent: 0 } : { role: "list", indent: depth - 3 };
		case "textbook":
			return depth === 0 ? { role: "title", indent: 0 } : depth === 1 ? { role: "para", indent: 0 } : { role: "aside", indent: (depth - 1) * 0.6 };
		case "essay":
			return { role: depth === 0 ? "lead" : "para", indent: 0 };
		case "notes":
			return { role: "note", indent: depth * 0.6 };
		default:
			return null;
	}
}

export function readPreset(raw: unknown): TextPreset {
	return (TEXT_PRESETS as readonly string[]).includes(raw as string) ? (raw as TextPreset) : "none";
}
