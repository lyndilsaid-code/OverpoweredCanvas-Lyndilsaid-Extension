/**
 * Links to a place: a point of a paper and the zoom it was seen at, copied with a long press and pasted
 * somewhere else, in the same note or in another one. What a copied place is, the sign a link shows
 * (a card with `inkNote.place`), and a sign written into a note that is not open.
 */
import type { InkNote, OpcNode, PaperPlace } from "../../data/schema";

/** Where a sign's card stands: on the board, and exactly in its nested frame when it is deep. */
export interface SignSpot {
	x: number;
	y: number;
	width: number;
	height: number;
	extra: Pick<OpcNode, "cardFrame" | "cardPos" | "cardAt" | "cardSize" | "page">;
}

export interface CopiedPlace {
	/** The note it is in: its file, and how it is called. */
	path: string;
	name: string;
	place: PaperPlace;
	/** Where the sign of the way back goes. */
	spot: SignSpot;
	/** How many ways back were put there: each one under the others. */
	used: number;
}

/** The last place copied, for every paper of this window. */
export const copiedPlace: { now: CopiedPlace | null } = { now: null };

/** The camera for a place. `keep`: the zoom stays as it is now (`zoom`: what it is in the place's frame). */
export const arrive = (place: PaperPlace, keep: boolean, zoom: number): PaperPlace => (keep && zoom > 0 && Number.isFinite(zoom) ? { ...place, z: zoom } : place);

/**
 * The place a sign marks: its own middle, wherever it was moved (or scaled) since, on its page of now
 * and at the zoom kept. `card`: where it stands, in its frame; `scale`: how large one frame's unit is
 * in another.
 */
export function placeOfSign(place: PaperPlace, card: { x: number; y: number; w: number; h: number; f?: string }, page: string, scale: (from: string, to: string) => number): PaperPlace {
	const f = card.f ?? "";
	const z = f === (place.f ?? "") ? place.z : place.z * scale(f, place.f ?? "");
	return { ...(f ? { f } : {}), cx: card.x + card.h * 0.32, cy: card.y + card.h / 2, z, ...(page ? { page } : {}) };
}

/** The card of a link's sign. `text`: the link to the other note, or the name of a place of this one. */
export function signNode(id: string, spot: SignSpot, text: string, note: InkNote, beside = 0): Record<string, unknown> {
	const { cardPos, cardAt, cardSize, ...page } = spot.extra;
	const y = spot.y + beside * spot.height;
	const deep = cardPos && cardAt && cardSize ? { cardPos: [cardPos[0], cardPos[1] + beside * cardSize[1]], cardAt: [cardAt[0], y], cardSize } : {};
	return { id, type: "text", x: spot.x, y, width: spot.width, height: spot.height, text, "x-opc": { v: 1, ...page, ...deep, inkNote: note } };
}

/** A canvas file with one more card; null when the file is not a canvas that can be read. */
export function withSign(text: string, node: Record<string, unknown>): string | null {
	try {
		const data = JSON.parse(text.trim() || "{}") as { nodes?: unknown };
		if (!data || typeof data !== "object" || Array.isArray(data) || (data.nodes !== undefined && !Array.isArray(data.nodes))) return null;
		return JSON.stringify({ ...data, nodes: [...(data.nodes ?? []), node], ...("edges" in data ? {} : { edges: [] }) }, null, "\t");
	} catch {
		return null;
	}
}

/** The name a link's card gives to where it leads: its own text, or the alias of its link. */
export function signName(text: string): string {
	const link = /\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/.exec(text);
	if (!link) return text.trim();
	return (link[2] ?? (link[1]!.split("#")[0]!.split("/").pop() ?? "").replace(/\.(canvas|md)$/, "")).trim();
}

/** The text of a card whose link is given another name. */
export function renamed(text: string, name: string): string {
	const clean = name.replace(/[[\]|\n]+/g, " ").trim();
	const link = /\[\[([^\]|]*)(?:\|[^\]]*)?\]\]/.exec(text);
	if (!link) return clean || text;
	return clean ? `[[${link[1]}|${clean}]]` : `[[${link[1]}]]`;
}
