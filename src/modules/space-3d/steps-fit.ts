/**
 * The table as buildings with infinite zoom (29 Dec): the children of a card shrink until together
 * they are as long as her building, as in the flat table. So a mother is always as large as all that
 * is under her, whatever the depth, and zooming in goes on for ever. A card larger than the view is
 * shown small on its roof instead, beside what is looked at: its name is never lost.
 */
import type { Vec3, SpaceTree } from "./layout";
import { TOP, walkTree } from "./layout";
import type { Lot, Place } from "./model";
import { AISLE, familiesOf, RIM, SISTERS, STEP, FAMILY, type Steps, type StepsOptions } from "./steps";

/** What the eye sees: the middle of it on the roofs, and how wide it is there. */
export interface Seen {
	x: number;
	z: number;
	w: number;
}

/** The widest a card of the way is shown, as a share of the view. */
const PLATE = 0.34;

export function layoutFit(tree: SpaceTree, o: StepsOptions, seen: ((at: Steps) => Seen | null) | null = null): Steps {
	const { kids, parent, depth, order } = walkTree(tree);
	const out: Steps = { pos: new Map(), parent, depth, angle: new Map(), places: new Map(), quarters: [], tiles: [], family: familiesOf(order, (id) => kids.get(id) ?? [], parent, depth) };
	const c = o.card;
	const width = (id: string) => c * (o.wide(id) + 2 * RIM);
	const length = (id: string) => c * (o.wide(id) * o.high(id) + 2 * RIM);
	/** Left edge, near end, sizes, height under the first roof, and scale. */
	const at = new Map<string, { x: number; z: number; w: number; d: number; up: number; s: number }>();
	const put = (list: readonly string[], x: number, z: number, room: number | null, up: number, s: number, gap: number) => {
		if (!list.length) return;
		const own = list.reduce((n, k) => n + length(k), 0);
		const gaps = gap * (list.length - 1);
		const k = room === null ? s : Math.min(s, room / (own + gaps));
		const more = room === null ? 1 : (room - gaps * k) / (own * k);
		const w = Math.max(...list.map(width)) * k;
		let along = z;
		for (const id of list) {
			const d = length(id) * k * more;
			at.set(id, { x, z: along, w, d, up: up - STEP * c * k, s: k });
			along += d + gap * k;
		}
	};
	put(kids.get(TOP) ?? [], 0, 0, null, 0, 1, c * (SISTERS + FAMILY));
	for (const id of order) {
		const p = at.get(id)!;
		const list = kids.get(id) ?? [];
		if (!list.length) continue;
		put(list, p.x + p.w, p.z, p.d, p.up, p.s, c * SISTERS);
		// The way between a mother and her children, as wide as they are large.
		for (const k of list) at.get(k)!.x += AISLE * c * at.get(k)!.s;
	}
	let [right, end, low] = [0, 0, 0];
	for (const p of at.values()) [right, end, low] = [Math.max(right, p.x + p.w), Math.max(end, p.z + p.d), Math.min(low, p.up)];
	for (const id of order) {
		const p = at.get(id)!;
		const lot: Lot = { x: (o.rtl ? -1 : 1) * (p.x + p.w / 2 - right / 2), z: p.z + p.d / 2 - end / 2, w: p.w, d: p.d, up: p.up - low + STEP * c };
		const wide = c * o.wide(id) * p.s;
		roofOf(out, id, lot, wide, o.high(id), null);
	}
	const eye = seen?.(out);
	if (eye) for (let id = o.current ?? undefined; id && id !== TOP; id = parent.get(id)) {
		const { lot, lid } = out.places.get(id)!;
		const wide = lid.half.x * 2;
		if (wide <= eye.w * PLATE && (wide * 2 > lot.w ? Math.abs(lot.z - eye.z) <= lot.d / 2 : true) && lid.half.z * 2 > lot.d * 0.8) continue;
		const s = Math.min(wide, eye.w * PLATE);
		// By the edge toward the children, or in the middle of the view when that edge is out of it.
		const [hx, hz] = [s / 2, (s * o.high(id)) / 2];
		const rim = s * RIM;
		const reach = Math.max(0, lot.w / 2 - hx - rim);
		const side = o.rtl ? -1 : 1;
		const inView = Math.max(-reach, Math.min(reach, (eye.x - lot.x) * side + eye.w * 0.3));
		const deep = Math.max(0, lot.d / 2 - hz - rim);
		roofOf(out, id, lot, s, o.high(id), { x: lot.x + side * inView, z: lot.z + Math.max(-deep, Math.min(deep, eye.z - lot.z)) });
	}
	return out;
}

function roofOf(out: Steps, id: string, lot: Lot, wide: number, high: number, at: { x: number; z: number } | null): void {
	const half: Vec3 = { x: wide / 2, y: wide * 0.02, z: (wide * high) / 2 };
	const roof = { pos: { x: at?.x ?? lot.x, y: -(lot.up + half.y), z: at?.z ?? lot.z }, half };
	const place: Place = { id, room: TOP, lot, opens: false, tall: lot.up, lid: roof, sign: roof, wall: 0 };
	out.places.set(id, place);
	out.pos.set(id, roof.pos);
}
