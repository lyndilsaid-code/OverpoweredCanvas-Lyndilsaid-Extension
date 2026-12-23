/**
 * Enhanced Markdown: annotations (23 Dec, session 8). An annotation is a hidden section of the same
 * note, kept at its end in a comment of its own, so Obsidian's reading view does not show it and
 * every other tool keeps it as plain text:
 *
 *     %%opc-note k3x9a
 *     What I wrote about these words…
 *     ![[Recording 2026-12-23.m4a]]
 *     %%
 *
 * Which words it belongs to (the block, the words as shown and which of the same) is kept with the
 * note's ink, like the pen's marks, so the note's lines never change for it. Pure, unit-tested.
 */
import type { InkAnchor, InkFile } from "./ink";

/** The words an annotation belongs to, and where its own page was left. */
export interface NoteAnchor {
	id: string;
	a: InkAnchor;
	/** The words as shown, and which of the same in the block. */
	q: string;
	n: number;
	/** Where its page was when it was closed (opens there again). */
	cam?: { x: number; y: number; z: number };
	/** The pen's ink on its page. */
	ink?: InkFile;
}

const HEAD = /^%%opc-note ([a-z0-9]+)\s*$/;

/** The annotations kept in a note: their id, lines [from, to) (the comment's own lines included) and text. */
export function readNotes(text: string): Map<string, { from: number; to: number; body: string }> {
	const out = new Map<string, { from: number; to: number; body: string }>();
	const lines = text.split("\n");
	for (let i = 0; i < lines.length; i++) {
		const m = HEAD.exec(lines[i]!);
		if (!m) continue;
		let j = i + 1;
		while (j < lines.length && lines[j]!.trim() !== "%%") j++;
		if (j >= lines.length) break;
		out.set(m[1]!, { from: i, to: j + 1, body: lines.slice(i + 1, j).join("\n") });
		i = j;
	}
	return out;
}

/** Text that can live inside the comment (a "%%" of its own would end it). */
const safe = (body: string) => body.replace(/%%/g, "% %").replace(/\s+$/, "");

/** The note with this annotation's text (a new one goes at the end, after a blank line). */
export function writeNote(text: string, id: string, body: string): string {
	const found = readNotes(text).get(id);
	const block = [`%%opc-note ${id}`, ...(safe(body) ? safe(body).split("\n") : []), "%%"];
	const lines = text.split("\n");
	if (found) {
		lines.splice(found.from, found.to - found.from, ...block);
		return lines.join("\n");
	}
	const base = text.replace(/\s+$/, "");
	return `${base}${base ? "\n\n" : ""}${block.join("\n")}\n`;
}

/** The note without this annotation (and without the blank line it was given). */
export function removeNote(text: string, id: string): string {
	const found = readNotes(text).get(id);
	if (!found) return text;
	const lines = text.split("\n");
	let from = found.from;
	if (from > 0 && lines[from - 1]!.trim() === "") from--;
	lines.splice(from, found.to - from);
	return lines.join("\n");
}

/**
 * The words of Markdown as they are shown (for the words an annotation belongs to): links show
 * their alias or name, marks (**, __, ==, ~~, `) and list markers go.
 */
export function shownText(md: string): string {
	return md
		.replace(/!\[\[[^\]]*\]\]/g, "")
		.replace(/\[\[([^\]|]*)\|([^\]]*)\]\]/g, "$2")
		.replace(/\[\[([^\]]*)\]\]/g, (_m, t: string) => t.split("#").pop()!.split("/").pop()!)
		.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/(\*\*|__|==|~~|`)/g, "")
		.replace(/(^|\s)[*_](\S)/g, "$1$2")
		.replace(/(\S)[*_](?=\s|$)/g, "$1")
		.replace(/^\s*(?:[-*+]|\d+[.)])\s+(\[.\]\s+)?/gm, "")
		.replace(/^#{1,6}\s+/gm, "")
		.replace(/\s+/g, " ")
		.trim();
}

/** Reads the annotations' anchors kept with the ink; anything unreadable is left out. */
export function readNoteAnchors(raw: unknown, readInk: (raw: unknown) => InkFile): NoteAnchor[] {
	if (!Array.isArray(raw)) return [];
	const out: NoteAnchor[] = [];
	for (const x of raw) {
		const r = x as Partial<NoteAnchor> | null;
		const a = r?.a as Partial<{ b: string; n: number; line: number }> | undefined;
		if (!r || typeof r.id !== "string" || !/^[a-z0-9]+$/.test(r.id) || typeof r.q !== "string" || !a || typeof a.b !== "string") continue;
		const n: NoteAnchor = { id: r.id, a: { b: a.b, n: typeof a.n === "number" ? a.n : 0, line: typeof a.line === "number" ? a.line : 0 }, q: r.q, n: typeof r.n === "number" ? r.n : 0 };
		const c = r.cam;
		if (c && typeof c.x === "number" && typeof c.y === "number" && typeof c.z === "number" && c.z > 0) n.cam = { x: c.x, y: c.y, z: c.z };
		if (r.ink && typeof r.ink === "object") n.ink = readInk(r.ink);
		out.push(n);
	}
	return out;
}
