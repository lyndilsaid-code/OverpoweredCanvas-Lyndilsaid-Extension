/**
 * What the grid's lasso menu does with the cards picked (Lyndilsaid Extension): cut, copy and
 * paste them next to a card or inside it (as its children), give them a border, a background,
 * a text size or font, or delete them. Every action is one undo step on the board.
 */
import type { ModuleContext } from "../../core/module";
import type { CanvasLike, CanvasNodeLike } from "../../internals/types";
import type { EdgeSide } from "../../data/json-canvas";
import type { BorderStyle, CardFont, TextAlign } from "../../data/schema";
import { layoutNewCard } from "../mindmap/new-card";
import { growthOf, makeSiblingRoom } from "../mindmap/room";
import { recordChild } from "../mindmap/order-store";
import { childPosition, childrenOf, descendants, directionBetween, type Dir, type TEdge } from "../mindmap/tree";
import { mutate, nodeType, randomId } from "../shared";
import { leaveGrids } from "./named-groups";

const SIDE: Record<Dir, EdgeSide> = { right: "right", left: "left", down: "bottom", up: "top" };
const OPPOSITE: Record<Dir, EdgeSide> = { right: "left", left: "right", down: "top", up: "bottom" };

/** Cards cut or copied in a grid, waiting to be pasted (on the same board). */
export interface GridClip {
	canvas: CanvasLike;
	ids: string[];
	cut: boolean;
}

export const gridClip: { value: GridClip | null } = { value: null };

const edgesOf = (canvas: CanvasLike): TEdge[] => [...canvas.edges.values()].map((e) => ({ from: e.from.node.id, to: e.to.node.id }));

/**
 * Pastes the clip: inside `target` (its children) when `inside`, else next to it (after it among
 * the children of `levelParent`; at a page's top level, below it). Cut cards move there with
 * their branches and leave their old grids; copied cards come as copies (the cards only). Returns
 * the cards pasted.
 */
export function pasteClip(
	ctx: ModuleContext<object>,
	canvas: CanvasLike,
	clip: GridClip,
	target: CanvasNodeLike,
	inside: boolean,
	levelParent: CanvasNodeLike | null,
	/** Runs in the same undo step with the cards pasted (to place them in the grid). */
	then?: (placed: CanvasNodeLike[]) => void,
): CanvasNodeLike[] {
	if (canvas.readonly || clip.canvas !== canvas) return [];
	const cards = clip.ids.map((id) => canvas.nodes.get(id)).filter((n): n is CanvasNodeLike => !!n && nodeType(n) !== "group");
	const parent = inside ? target : levelParent;
	// A card can't go into itself or its own branch.
	if (clip.cut && parent) {
		const edges = edgesOf(canvas);
		if (cards.some((c) => c === parent || descendants(edges, c.id).includes(parent.id))) return [];
	}
	if (!cards.length) return [];
	const out: CanvasNodeLike[] = [];
	const ok = mutate(ctx, canvas, () => {
		if (clip.cut) leaveGrids(ctx, canvas, cards.map((c) => c.id));
		let after: CanvasNodeLike | null = inside ? null : target;
		for (const card of cards) {
			const size = { width: card.width, height: card.height };
			let pos: { x: number; y: number };
			let dir: Dir = "down";
			if (parent) {
				const linked = after && edgesOf(canvas).some((e) => e.from === parent.id && e.to === after!.id);
				if (after && linked) {
					dir = directionBetween(parent, after);
					pos = makeSiblingRoom(canvas, parent, after, size);
				} else {
					dir = growthOf(canvas, parent);
					const kids = childrenOf(edgesOf(canvas), parent.id)
						.map((id) => canvas.nodes.get(id))
						.filter((n): n is CanvasNodeLike => !!n && n !== card);
					pos = childPosition(parent, kids, size, dir);
				}
			} else {
				const below = after ?? target;
				pos = { x: below.x, y: below.y + below.height + 30 };
			}
			pos = { x: Math.round(pos.x), y: Math.round(pos.y) };
			let placed: CanvasNodeLike | null;
			if (clip.cut) {
				// Off its old parent, with its branch.
				for (const e of [...canvas.edges.values()]) if (e.to.node === card && e.from.node !== card) canvas.removeEdge(e);
				const branch = descendants(edgesOf(canvas), card.id)
					.map((id) => canvas.nodes.get(id))
					.filter((n): n is CanvasNodeLike => !!n);
				const dx = pos.x - card.x;
				const dy = pos.y - card.y;
				for (const n of [card, ...branch]) n.moveTo({ x: n.x + dx, y: n.y + dy });
				placed = card;
			} else {
				const data = { ...card.getData(), id: randomId(), x: pos.x, y: pos.y };
				canvas.importData({ nodes: [data], edges: [] }, false);
				placed = canvas.nodes.get(data.id) ?? null;
			}
			if (!placed) continue;
			if (parent) {
				const color = parent.color;
				canvas.importData({ nodes: [], edges: [{ id: randomId(), fromNode: parent.id, fromSide: SIDE[dir], toNode: placed.id, toSide: OPPOSITE[dir], ...(color ? { color } : {}) }] }, false);
				recordChild(ctx, canvas, parent, placed, after?.id);
			}
			out.push(placed);
			after = placed;
		}
		if (out.length) then?.(out);
	});
	if (!ok) return [];
	if (clip.cut) gridClip.value = null;
	// A map with a recorded layout arranges itself again, as after a card dropped into it.
	if (out[0] && parent) layoutNewCard(ctx, canvas, out[0]);
	return out;
}

/** What the lasso menu can change on the cards picked (null: back to the default). */
export interface CardLook {
	color?: string | null;
	border?: BorderStyle | null;
	borderWidth?: number | null;
	borderColor?: string | null;
	/** Background, apart from the card's color (its border). */
	background?: string | null;
	fontSize?: number | null;
	font?: CardFont | null;
	/** A font of the system's list (wins over `font`). */
	fontFamily?: string | null;
	align?: TextAlign | null;
}

/** Gives the cards the look asked for. One undo step. */
export function styleCards(ctx: ModuleContext<object>, canvas: CanvasLike, ids: readonly string[], look: CardLook): boolean {
	const cards = ids.map((id) => canvas.nodes.get(id)).filter((n): n is CanvasNodeLike => !!n);
	if (!cards.length || canvas.readonly) return false;
	return mutate(ctx, canvas, () => {
		for (const card of cards) {
			if (look.color !== undefined && (card.color ?? "") !== (look.color ?? "")) card.setColor(look.color ?? "");
			const patch: Record<string, unknown> = {};
			if (look.border !== undefined) patch.border = look.border ?? undefined;
			if (look.borderWidth !== undefined) patch.borderWidth = look.borderWidth ?? undefined;
			if (look.borderColor !== undefined) patch.borderColor = look.borderColor ?? undefined;
			if (look.background !== undefined) patch.background = look.background ?? undefined;
			if (look.fontSize !== undefined) patch.fontSize = look.fontSize ?? undefined;
			if (look.font !== undefined) {
				patch.font = look.font ?? undefined;
				patch.fontFamily = undefined;
			}
			if (look.fontFamily !== undefined) {
				patch.fontFamily = look.fontFamily ?? undefined;
				patch.font = undefined;
			}
			if (look.align !== undefined) patch.align = look.align ?? undefined;
			if (Object.keys(patch).length) ctx.data.node(card).set(patch);
		}
	});
}

/** Deletes the cards (their ink goes with them). One undo step. */
export function deleteCards(ctx: ModuleContext<object>, canvas: CanvasLike, ids: readonly string[]): boolean {
	const cards = ids.map((id) => canvas.nodes.get(id)).filter((n): n is CanvasNodeLike => !!n);
	if (!cards.length || canvas.readonly) return false;
	return mutate(ctx, canvas, () => {
		for (const card of cards) canvas.removeNode(card);
	});
}
