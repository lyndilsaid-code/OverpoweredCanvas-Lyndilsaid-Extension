/**
 * Enhanced Markdown (26 Dec): a line's whole branch taken out into a note of its own (pure,
 * unit-tested). The line stays where it was, word for word, with a link to the new note after it;
 * the new note opens with those words and the link back to the very line.
 */
import { indentOf, splitLines, type MdBlock } from "./blocks";
import { subtreeEnd } from "./outline-edit";

export interface BranchOut {
	/** The line's words, as the new note's name. */
	name: string;
	/** The new note's text, given the link back. */
	content(back: string): string;
	/** This note once the branch is out, given the new note's name to link to. */
	note(link: string): string;
	/** The line's block id ("#^…"), the target of the link back. */
	backTo: string;
}

/** Words without Markdown signs or links' targets (a name). */
export function plainWords(md: string): string {
	return md
		.replace(/%%[\s\S]*?%%|<[^>]+>/g, "")
		.replace(/!\[\[[^\]]*\]\]|!\[[^\]]*\]\([^)]*\)/g, "")
		.replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1")
		.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/\s\^[\w-]+\s*$/, "")
		.replace(/\*+|==|~~|`/g, "")
		.replace(/\p{Extended_Pictographic}|\(\s*\)/gu, "")
		.split("\n")[0]!
		.replace(/\(\s*\)/g, "")
		.replace(/\s+/g, " ")
		.trim();
}

/** The branch of block `i` (it must have lines under it), or null. `id` names the line for the link back. */
export function branchOut(note: string, blocks: readonly MdBlock[], i: number, id: string): BranchOut | null {
	const b = blocks[i];
	if (!b || (b.kind !== "item" && b.kind !== "heading")) return null;
	const end = subtreeEnd(blocks, i);
	if (end <= i + 1) return null;
	const { lines, eol } = splitLines(note);
	const last = blocks[end - 1]!.to;
	const kids = lines.slice(b.to, last);
	while (kids.length && !kids[0]!.trim()) kids.shift();
	// Items lose the indent they had under the line; a section stays as written.
	const cut = b.kind === "item" ? Math.min(...kids.filter((l) => l.trim()).map(indentOf)) : 0;
	const out = kids.map((l) => {
		let k = 0;
		let n = 0;
		while (k < l.length && n < cut && (l[k] === " " || l[k] === "\t")) {
			n += l[k] === "\t" ? 4 - (n % 4) : 1;
			k++;
		}
		return l.slice(k);
	});
	// The line's own id, when it has one.
	const at = b.to - 1;
	const own = /\s\^([\w-]+)\s*$/.exec(lines[at]!)?.[1];
	const line = lines[at]!.replace(/\s+$/, "");
	return {
		name: plainWords(b.body),
		content: (back) => [`# ${b.body.split("\n")[0]!.replace(/\s\^[\w-]+\s*$/, "")}`, "", back, "", ...out, ""].join(eol),
		note: (link) => {
			const sign = `[[${link}|↗]]`;
			const next = own ? line.replace(/\s\^[\w-]+$/, ` ${sign} ^${own}`) : `${line} ${sign} ^${id}`;
			return [...lines.slice(0, at), next, ...(b.kind === "heading" && lines[last]?.trim() ? [""] : []), ...lines.slice(last)].join(eol);
		},
		backTo: `#^${own ?? id}`,
	};
}
