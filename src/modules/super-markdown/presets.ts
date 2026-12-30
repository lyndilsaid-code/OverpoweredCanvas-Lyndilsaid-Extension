import type { MdBlock } from "./blocks";

/**
 * Enhanced Markdown: text presets (23 Dec; redone 26 Dec). An outline shown so that it reads like
 * a book instead of lists going ever further right. Only the view: the note's lines never change.
 * Off by default; what the user set on a line (sizes, colors, marks) stays above the preset.
 *
 * - headings ("Book"): lines of the first three levels that hold others are headings, one size
 *   under their section's own; the text under them is plain paragraphs; then plain lines, two
 *   levels with their symbol at the edge, and only then bullets;
 * - paper: the five heading styles of scientific papers (centered bold, bold, bold italic, then
 *   the two inset ones), text as paragraphs;
 * - numbered: like a manual or a law, all from the edge with tiered numbers (1.2.3);
 * - lines: all almost at the edge, one thin colored line per level;
 * - textbook: a title, then paragraphs, deeper ones a little in, in a quieter tone;
 * - essay: every line a paragraph (first line indented);
 * - notes: small dashes, tighter, less indent;
 * - flow (29 Dec): long lines run on as paragraphs, their mother opening them in bold; short ones
 *   stay a list (which lines: `flowParts` in paragraph.ts; here, those left as lines);
 * - deep (24 Dec): the deeper a section's outline goes, the more of its first levels stay at the
 *   edge; a shallow section (three levels or fewer) stays as written.
 */
export const TEXT_PRESETS = ["none", "headings", "paper", "numbered", "lines", "textbook", "essay", "notes", "deep", "flow"] as const;
export type TextPreset = (typeof TEXT_PRESETS)[number];

export interface PresetContext {
	/** How deep the outline of the line's section goes. */
	section?: number;
	/** The line, or a sister of it, holds other lines: it is a title of something. */
	head?: boolean;
	/** The level of the heading above (0: none). */
	under?: number;
	/** Too long to be shown as a title. */
	long?: boolean;
}

export interface PresetLook {
	/** Names the CSS look. */
	role: string;
	/** Indent in levels (it may be a fraction). */
	indent: number;
}

/** Three real steps, then half ones: deep levels never use up the column. */
const step = (n: number): number => (n <= 3 ? n : 3 + (n - 3) * 0.5);

const PAPER = ["p1", "p2", "p3", "p4", "p5"] as const;

/** How a list line at this depth looks (null: as written). */
export function presetLook(preset: TextPreset, depth: number, ctx: PresetContext = {}): PresetLook | null {
	const { section = depth, head = false, under = 0, long = false } = ctx;
	switch (preset) {
		case "deep": {
			const levels = section + 1;
			if (levels <= 3) return null;
			// How many of the first levels lie flat at the edge: enough to leave three real steps, at most three.
			const flat = Math.min(3, levels - 3);
			if (depth < flat) return depth === 0 ? { role: "flat", indent: 0 } : { role: `mark${depth}`, indent: 0 };
			return { role: "list", indent: step(depth - flat) };
		}
		case "headings":
			if (depth < 3) {
				if (!head) return { role: "plain", indent: 0 };
				return { role: long ? "flat" : `h${Math.min(6, Math.max(2, under + 1) + depth)}`, indent: 0 };
			}
			if (depth === 3) return { role: "plain", indent: 0 };
			if (depth < 6) return { role: `mark${depth - 3}`, indent: 0 };
			return { role: "list", indent: step(depth - 6) };
		case "paper":
			if (depth >= PAPER.length) return { role: "list", indent: step(depth - PAPER.length) };
			if (!head) return { role: "plain", indent: 0 };
			// A whole sentence in bold is hard to read: long ones keep only the place and the slant.
			if (long) return { role: depth < 3 ? "flat" : `inset${depth + 1}`, indent: 0 };
			return { role: PAPER[depth]!, indent: 0 };
		case "numbered":
			return { role: head && depth === 0 ? "numhead" : "num", indent: 0 };
		case "lines":
			return { role: head && depth === 0 ? "linehead" : "line", indent: 0 };
		case "flow":
			if (head) return { role: long ? "flat" : depth < 3 ? `h${Math.min(6, Math.max(2, under + 1) + depth)}` : "p2", indent: 0 };
			return { role: "list", indent: depth ? 0.6 : 0 };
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

/** A line longer than this is a sentence, not a title. */
const TITLE_MAX = 110;

export interface OutlineFacts extends Required<PresetContext> {
	/** Place among its sisters, level by level ([1, 2, 3] is 1.2.3), from the section's start. */
	path: number[];
}

/** What the presets need to know about every block, in one pass over the note. */
export function outlineFacts(blocks: readonly MdBlock[]): OutlineFacts[] {
	const out: OutlineFacts[] = [];
	let under = 0;
	let start = 0;
	let deepest = 0;
	let counts: number[] = [];
	// The open group of sisters at each depth, and whether one of them holds others.
	let groups: number[][] = [];
	const closeTo = (depth: number) => {
		while (groups.length > depth) groups.pop();
	};
	const closeSection = (end: number) => {
		for (let k = start; k < end; k++) out[k]!.section = deepest;
	};
	blocks.forEach((b, i) => {
		if (b.kind === "heading") {
			closeSection(i);
			start = i;
			deepest = 0;
			under = b.level ?? 1;
			counts = [];
			groups = [];
		}
		const f: OutlineFacts = { section: 0, head: false, under: b.kind === "heading" ? 0 : under, long: b.body.length > TITLE_MAX, path: [] };
		out.push(f);
		if (b.kind !== "item") return;
		const d = b.depth ?? 0;
		deepest = Math.max(deepest, d);
		counts.length = Math.min(counts.length, d + 1);
		while (counts.length < d + 1) counts.push(0);
		counts[d]!++;
		f.path = counts.map((n) => Math.max(1, n));
		// Its mother (the nearest group above that is open) holds others: she and her sisters are titles.
		for (let k = Math.min(d, groups.length) - 1; k >= 0; k--) {
			const g = groups[k];
			if (!g?.length) continue;
			for (const s of g) out[s]!.head = true;
			break;
		}
		closeTo(d + 1);
		while (groups.length < d + 1) groups.push([]);
		const mine = groups[d]!;
		f.head = mine.length > 0 && out[mine[0]!]!.head;
		mine.push(i);
	});
	closeSection(blocks.length);
	return out;
}
