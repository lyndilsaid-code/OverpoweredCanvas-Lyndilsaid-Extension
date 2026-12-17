/**
 * A branch of the infinite mind map as a note (pure, unit-tested), to read it in the enhanced
 * Markdown view: the first card a heading (one line) or the first list item, every other card one
 * list item, one level deeper than its parent, its other lines under it. One card is one block, in
 * the branch's order, so an edit of the text goes back to the card it came from.
 */
import { parseBlocks, type MdBlock } from "../super-markdown/blocks";

export interface BranchText {
	text: string;
	/** The card of each outline block (headings and list items), in order. */
	ids: string[];
}

export function branchMarkdown(root: string, kids: (id: string) => readonly string[], textOf: (id: string) => string): BranchText {
	const ids: string[] = [];
	const lines: string[] = [];
	const first = textOf(root).trim();
	const heading = !!first && !first.includes("\n") && !/^#{1,6}\s/.test(first);
	const item = (id: string, depth: number) => {
		const pad = "  ".repeat(depth);
		const [head, ...rest] = (textOf(id).trim() || "\u200b").split(/\r?\n/);
		lines.push(`${pad}- ${head}`);
		for (const l of rest) lines.push(l.trim() ? `${pad}  ${l}` : "");
	};
	const seen = new Set<string>([root]);
	const walk = (id: string, depth: number) => {
		for (const k of kids(id)) {
			if (seen.has(k)) continue;
			seen.add(k);
			ids.push(k);
			item(k, depth);
			walk(k, depth + 1);
		}
	};
	ids.push(root);
	if (heading) {
		lines.push(`# ${first}`, "");
		walk(root, 0);
	} else {
		item(root, 0);
		walk(root, 1);
	}
	return { text: lines.join("\n") + "\n", ids };
}

const outline = (text: string): MdBlock[] => parseBlocks(text).filter((b) => b.kind === "heading" || b.kind === "item");

/** A block's text as its card's text (a heading's words, an item's lines without its marker and indent). */
const cardText = (b: MdBlock): string => (b.body === "\u200b" ? "" : b.body);

/**
 * The cards whose text an edit changed (card → new text), or null when the edit changed more than
 * the words: lines added, removed or moved to another level (the map's branches stay as they are).
 */
export function textEdits(ids: readonly string[], before: string, after: string): Map<string, string> | null {
	const a = outline(before);
	const b = outline(after);
	if (a.length !== ids.length || b.length !== a.length) return null;
	const out = new Map<string, string>();
	for (let i = 0; i < a.length; i++) {
		const x = a[i]!;
		const y = b[i]!;
		if (x.kind !== y.kind || (x.depth ?? 0) !== (y.depth ?? 0) || (x.level ?? 0) !== (y.level ?? 0)) return null;
		if (cardText(x) !== cardText(y)) out.set(ids[i]!, cardText(y));
	}
	return out;
}
