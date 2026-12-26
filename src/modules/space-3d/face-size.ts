/**
 * How large each card is in the 3D view (26 Dec): in proportion to its size on the board, so a wide
 * card is wide here too, and its text breaks where it does there.
 */
import type { CanvasNodeLike } from "../../internals/types";
import { unscale } from "../presentation/card-face";

export interface FaceSize {
	/** Its width on the board: its text is laid out this wide, then scaled as a whole. */
	natural: number;
	/** Its width here, as a share of the view's card width. */
	wide: number;
	/** Its height as a share of its width. */
	high: number;
}

/** A card nothing is known of. */
export const USUAL: FaceSize = { natural: 260, wide: 1, high: 0.3 };
export const WIDE: readonly [number, number] = [0.7, 1.4];
/** The highest card, as a share of the view's card width: a longer text is written smaller, never cut. */
const TALL = 1.25;
const LOW = 0.26;
const clamp = (v: number, [a, b]: readonly [number, number]) => Math.min(b, Math.max(a, v));

/** `cards`: each card's width and height on the board. */
export function faceSizes(cards: Iterable<readonly [string, { w: number; h: number }]>): Map<string, FaceSize> {
	const all = [...cards];
	const widths = all.map(([, c]) => c.w).sort((a, b) => a - b);
	const usual = widths[Math.floor(widths.length / 2)] || 260;
	return new Map(
		all.map(([id, c]) => {
			const wide = clamp(c.w / usual, WIDE);
			return [id, { natural: clamp(c.w, [120, 2400]), wide, high: clamp(c.h / Math.max(1, c.w), [LOW, TALL / wide]) }];
		}),
	);
}

/** The sizes of a map's cards, from the cards themselves (one made smaller on the Infinite paper: at its own size). */
export function boardSizes(ctx: Parameters<typeof unscale>[0], cards: Iterable<CanvasNodeLike>): Map<string, FaceSize> {
	return faceSizes([...cards].map((n) => {
		const u = unscale(ctx, n);
		return [n.id, { w: n.width * u, h: n.height * u }] as const;
	}));
}
