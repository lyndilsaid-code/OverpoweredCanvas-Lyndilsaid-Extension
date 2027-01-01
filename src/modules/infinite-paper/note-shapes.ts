/** Plain geometry and text of the notes on the Infinite paper (see notes.ts). */
export interface Box {
	x: number;
	y: number;
	w: number;
	h: number;
}

/** The ring round the words a note is on: a little room, round ends. */
export function noteRing(ink: Box): Box & { r: number } {
	const pad = Math.min(14, Math.max(5, Math.min(ink.w, ink.h) * 0.25));
	const w = ink.w + 2 * pad;
	const h = ink.h + 2 * pad;
	return { x: ink.x - pad, y: ink.y - pad, w, h, r: Math.min(w, h, 64) / 2 };
}

/** The note's window in a view of `w` × `h`: a share of it in the middle, or all of it (null). */
export function windowBox(w: number, h: number, size: { w: number; h: number } | null, head: number): Box {
	if (!size) return { x: 0, y: 0, w, h };
	const ww = Math.min(w, Math.max(280, Math.round(w * size.w)));
	const hh = Math.min(h, Math.max(head + 200, Math.round(h * size.h)));
	return { x: Math.round((w - ww) / 2), y: Math.round((h - hh) / 2), w: ww, h: hh };
}

/** The lines touched by a selection start with `mark`, or lose it when all of them have it. */
export function wrapLines(text: string, a: number, b: number, mark: string): { text: string; from: number; to: number } {
	const start = text.lastIndexOf("\n", a - 1) + 1;
	const next = text.indexOf("\n", b);
	const end = next < 0 ? text.length : next;
	const rows = text.slice(start, end).split("\n");
	const off = rows.every((r) => r.startsWith(mark));
	const bare = (r: string) => r.replace(/^(#{1,6} |- \[[ x]\] |- |> )/, "");
	const made = rows.map((r) => (off ? r.slice(mark.length) : mark + bare(r))).join("\n");
	return { text: text.slice(0, start) + made + text.slice(end), from: rows.length > 1 ? start : start + made.length, to: start + made.length };
}
