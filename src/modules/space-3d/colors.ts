/** The colors of the 3D map's blocks: the board's own (card color, background, border), as numbers. */
import type { ModuleContext } from "../../core/module";
import type { CanvasNodeLike } from "../../internals/types";
import type { CardFaces } from "../presentation/card-face";
import type { Rgb } from "./boxes";

export interface BlockColors {
	fill: Rgb;
	edge: Rgb;
	/** The writing on it: dark or light, what reads. */
	ink: string;
	/** It has a color of its own (its branch takes it). */
	own: boolean;
}

/** A computed CSS color as numbers from 0 to 1 (null: not a color, or fully clear). */
export function parseColor(css: string): Rgb | null {
	const m = /^(rgba?|color)\((?:srgb\s+)?([^)]*)\)$/.exec(css.trim());
	if (!m) return null;
	const [r, g, b, a] = m[2]!.split(/[\s,/]+/).filter(Boolean).map(Number);
	if (![r, g, b].every((v) => Number.isFinite(v)) || a === 0) return null;
	const k = m[1] === "color" ? 1 : 255;
	return [r! / k, g! / k, b! / k];
}

export const cssOf = (c: Rgb): string => `rgb(${c.map((v) => Math.round(v * 255)).join(",")})`;

export class BlockPaint {
	private readonly known = new Map<string, BlockColors>();
	constructor(
		private readonly ctx: ModuleContext<object>,
		private readonly faces: CardFaces,
		private readonly parent: HTMLElement,
	) {}

	/** Any CSS color as the view shows it. */
	read(css: string, fallback: Rgb): Rgb {
		const el = this.parent.createDiv({ cls: "opc-3d-probe" });
		el.style.color = css;
		const c = parseColor(getComputedStyle(el).color);
		el.remove();
		return c ?? fallback;
	}

	/** Read once for each look: a map has many cards and few looks. */
	of(node: CanvasNodeLike): BlockColors {
		const x = this.ctx.data.node(node).get();
		const key = `${node.color}|${x.background ?? ""}|${x.borderColor ?? ""}`;
		const old = this.known.get(key);
		if (old) return old;
		const el = this.parent.createDiv({ cls: "opc-columns-card opc-3d-probe" });
		this.faces.colorCard(el, node);
		const has = (c: string) => el.hasClass(c);
		const style = (css: string, fallback: Rgb): Rgb => {
			const s = el.createSpan();
			s.style.color = css;
			return parseColor(getComputedStyle(s).color) ?? fallback;
		};
		const fill = style(has("has-fill") ? "var(--opc-card-fill)" : has("has-color") ? "color-mix(in srgb, var(--opc-card-color) 24%, var(--background-primary))" : "var(--background-primary)", [1, 1, 1]);
		const edge = style(has("has-border-color") ? "var(--opc-card-border-color)" : has("has-color") ? "var(--opc-card-color)" : "var(--text-faint)", [0.5, 0.5, 0.5]);
		el.remove();
		const light = 0.299 * fill[0] + 0.587 * fill[1] + 0.114 * fill[2];
		const out: BlockColors = { fill, edge, ink: light > 0.52 ? "#1b1b1f" : "#f4f4f6", own: has("has-color") || has("has-border-color") };
		this.known.set(key, out);
		return out;
	}
}
