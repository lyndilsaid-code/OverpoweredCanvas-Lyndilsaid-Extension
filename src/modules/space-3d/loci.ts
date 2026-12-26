/**
 * Which thing each card is tied to in the furnished rooms: an object in a color, the piece of furniture
 * it stands on, and, for a card with children, the kind of its room. Chosen once and saved with the map,
 * so editing the map changes nothing of what was already learned: only new cards get new things.
 * Saved as one short text, CHARS letters a card. Pure, no DOM.
 */
import { FURNITURE, PIECES_OF, ROOMS } from "./furniture";
import { OBJECTS } from "./objects";
import { hashOf } from "./shapes";

/** Colors of an object. */
export const COLORS = 10;
/** Cards on one piece of furniture: at first, and at most after cards were added. */
const PER = 4;
const MOST = 5;

export interface Locus {
	object: number;
	color: number;
	/** The furniture; neighbors with the same one share a piece. */
	piece: number;
	/** The kind of room it opens into (used when it has children). */
	room: number;
}

const ABC = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ-_";
const KEY = 5;
export const CHARS = KEY + 4;
const write = (n: number, len: number): string => {
	let s = "";
	for (let i = 0; i < len; i++, n = Math.floor(n / 64)) s = ABC[n % 64]! + s;
	return s;
};
const read = (s: string): number => [...s].reduce((n, c) => n * 64 + ABC.indexOf(c), 0);
const one = (l: Locus) => write(l.object * COLORS + l.color, 2) + write(l.piece, 1) + write(l.room, 1);
const keyOf = (id: string) => write(hashOf(id) % 64 ** KEY, KEY);

/** `ids`: every card on the canvas; one that is not in the map just now keeps what was `saved` for it. */
export function packLoci(loci: ReadonlyMap<string, Locus>, saved = "", ids: Iterable<string> = []): string {
	const all = new Map<string, string>();
	const known = unpack(saved);
	for (const id of ids) {
		const l = known.get(keyOf(id));
		if (l) all.set(keyOf(id), one(l));
	}
	for (const [id, l] of loci) all.set(keyOf(id), one(l));
	return [...all].map(([k, v]) => k + v).sort().join("");
}

/** What was saved, by key; anything that is not whole is left out. */
function unpack(text: string): Map<string, Locus> {
	const out = new Map<string, Locus>();
	if (text.length % CHARS || !/^[\w-]*$/.test(text)) return out;
	for (let i = 0; i < text.length; i += CHARS) {
		const s = text.slice(i, i + CHARS);
		const n = read(s.slice(KEY, KEY + 2));
		const l = { object: Math.floor(n / COLORS), color: n % COLORS, piece: read(s[KEY + 2]!), room: read(s[KEY + 3]!) };
		if (l.object < OBJECTS.length && l.piece < FURNITURE.length && l.room < ROOMS.length) out.set(s.slice(0, KEY), l);
	}
	return out;
}

/** The first of `n` from the card's own number on that is free. */
const pick = (from: number, n: number, free: (k: number) => boolean): number | null => {
	for (let i = 0; i < n; i++) if (free((from + i) % n)) return (from + i) % n;
	return null;
};

/**
 * A thing for every card. `mothers`: every card that may have children, mothers first ("" stands above the
 * first ones); sisters never share an object while there are others, and no two cards of the map share
 * object and color while there are others.
 */
export function lociOf(mothers: readonly string[], kids: (id: string) => readonly string[], saved = ""): Map<string, Locus> {
	const known = unpack(saved);
	const out = new Map<string, Locus>();
	const used = new Uint16Array(OBJECTS.length * COLORS);
	for (const m of mothers) for (const k of kids(m)) {
		const l = known.get(keyOf(k));
		if (!l) continue;
		out.set(k, { ...l });
		used[l.object * COLORS + l.color]!++;
	}
	/** How many times each thing may stand in the map: more only once all are taken. */
	let times = 1;
	let taken = [...used].filter((n) => n > 0).length;
	for (const m of mothers) {
		const ks = kids(m);
		if (!ks.length) continue;
		const mine = out.get(m);
		const objects = new Set(ks.flatMap((k) => out.get(k)?.object ?? []));
		const rooms = new Set(ks.flatMap((k) => out.get(k)?.room ?? []));
		if (mine) rooms.add(mine.room);
		const pieces = new Set(ks.flatMap((k) => out.get(k)?.piece ?? []));
		const fresh = pieces.size === 0;
		const most = fresh ? Math.ceil(ks.length / Math.ceil(ks.length / PER)) : MOST;
		// How many already stand on each run of the same piece.
		const run = (i: number, by: number): number => {
			const p = out.get(ks[i]!)?.piece;
			let n = 0;
			for (let j = i; p !== undefined && j >= 0 && j < ks.length && out.get(ks[j]!)?.piece === p; j += by) n++;
			return n;
		};
		ks.forEach((k, i) => {
			if (out.has(k)) return;
			const h = hashOf(k);
			// The piece of the card before it, or of the one after, while it has room; else a new one.
			const [before, after] = [i ? out.get(ks[i - 1]!)!.piece : undefined, i + 1 < ks.length ? out.get(ks[i + 1]!)?.piece : undefined];
			let piece: number | null = null;
			if (before !== undefined && run(i - 1, -1) + (after === before ? run(i + 1, 1) : 0) < most) piece = before;
			else if (after !== undefined && after !== before && run(i + 1, 1) < most) piece = after;
			else {
				const own = PIECES_OF[mine?.room ?? h % ROOMS.length]!;
				const at = pick(h % own.length, own.length, (q) => !pieces.has(own[q]!));
				const others = (q: number) => q !== before && q !== after;
				piece = at !== null ? own[at]! : (pick(h % FURNITURE.length, FURNITURE.length, (q) => !pieces.has(q)) ?? pick(h % FURNITURE.length, FURNITURE.length, others)!);
				pieces.add(piece);
			}
			// The object: none of the sisters' (while there are others), in a color not used yet.
			const color0 = (h >>> 8) % COLORS;
			let object: number | null = null;
			while (object === null) {
				if (taken >= used.length * times) times++;
				const room = (o: number) => pick(color0, COLORS, (c) => used[o * COLORS + c]! < times) !== null;
				object = pick((h >>> 4) % OBJECTS.length, OBJECTS.length, (o) => room(o) && (objects.size >= OBJECTS.length || !objects.has(o)));
				if (object === null) times++;
			}
			const color = pick(color0, COLORS, (c) => used[object! * COLORS + c]! < times)!;
			used[object * COLORS + color]!++;
			taken++;
			objects.add(object);
			const room = pick((h >>> 12) % ROOMS.length, ROOMS.length, (r) => !rooms.has(r)) ?? (h >>> 12) % ROOMS.length;
			if (kids(k).length || !m) rooms.add(room);
			out.set(k, { object, color, piece, room });
		});
	}
	return out;
}
