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
 * - notes: list signs and lines stay, but in a lighter way (small dashes, tighter, less indent).
 */
export const TEXT_PRESETS = ["none", "headings", "textbook", "essay", "notes"] as const;
export type TextPreset = (typeof TEXT_PRESETS)[number];

/** How a list line at this depth looks: `role` names its CSS look, `indent` its indent in levels (it may be a fraction). */
export function presetLook(preset: TextPreset, depth: number): { role: string; indent: number } | null {
	switch (preset) {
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
