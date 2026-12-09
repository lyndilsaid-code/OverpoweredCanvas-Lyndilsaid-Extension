/**
 * A card that holds an infinite paper of its own (a canvas file): a small picture of that paper,
 * its cards and ink fitted into the card, drawn by the paper's own renderer.
 */
import type { App, TFile } from "obsidian";
import { readNode } from "../../data/validate";
import { carrierFrameIn } from "../drawing/carriers";
import { drawPaper, type PaperCard, type PaperCarrier, type PaperEdge, type PaperTheme } from "./render";

interface RawNode {
	id?: string;
	type?: string;
	text?: string;
	file?: string;
	x?: number;
	y?: number;
	width?: number;
	height?: number;
	"x-opc"?: unknown;
}

/** Draws `file`'s paper into `el` (fitted, centred). Returns false when it can't be read. */
export async function drawThumb(app: App, file: TFile, el: HTMLCanvasElement, w: number, h: number, theme: PaperTheme): Promise<boolean> {
	let data: { nodes?: RawNode[]; edges?: { fromNode?: string; toNode?: string; fromSide?: string; toSide?: string }[] };
	try {
		data = JSON.parse(await app.vault.cachedRead(file)) as typeof data;
	} catch {
		return false;
	}
	const cards: PaperCard[] = [];
	const carriers: PaperCarrier[] = [];
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	const grow = (x: number, y: number, x2: number, y2: number) => {
		minX = Math.min(minX, x);
		minY = Math.min(minY, y);
		maxX = Math.max(maxX, x2);
		maxY = Math.max(maxY, y2);
	};
	let z = 0;
	for (const n of data.nodes ?? []) {
		if (typeof n.id !== "string" || ![n.x, n.y, n.width, n.height].every((v) => typeof v === "number" && Number.isFinite(v))) continue;
		const box = { x: n.x!, y: n.y!, w: n.width!, h: n.height! };
		const extra = readNode(n["x-opc"]);
		if (extra.kind === "ink") {
			const strokes = extra.strokes ?? [];
			if (!strokes.length) continue;
			carriers.push({ id: n.id, frame: carrierFrameIn({ x: box.x, y: box.y }, extra, ""), strokes, box: { x: box.x, y: box.y, width: box.w, height: box.h }, zIndex: z++ });
		} else {
			const group = n.type === "group";
			const text = n.type === "text" ? (n.text ?? "").replace(/[#>*_`~=[\]]+/g, "").trim() : "";
			cards.push({ id: n.id, ...box, fill: "", border: "", label: n.type === "file" ? (n.file ?? "").split("/").pop() ?? "" : "", group, zIndex: z++, ...(text ? { text } : {}), ...(extra.cardScale ? { scale: extra.cardScale } : {}), ...(extra.fontSize ? { fontSize: extra.fontSize } : {}) });
		}
		grow(box.x, box.y, box.x + box.w, box.y + box.h);
	}
	const edges: PaperEdge[] = [];
	for (const e of data.edges ?? []) {
		if (typeof e.fromNode !== "string" || typeof e.toNode !== "string") continue;
		const side = (s: unknown): PaperEdge["fromSide"] => (s === "left" || s === "top" || s === "bottom" ? s : "right");
		edges.push({ from: e.fromNode, to: e.toNode, fromSide: side(e.fromSide), toSide: side(e.toSide), color: "", fromEnd: false, toEnd: true, label: "" });
	}
	const g = el.getContext("2d");
	if (!g) return false;
	const dpr = Math.min(2, window.devicePixelRatio || 1);
	el.width = Math.max(1, Math.round(w * dpr));
	el.height = Math.max(1, Math.round(h * dpr));
	const empty = !Number.isFinite(minX);
	const cw = empty ? 1 : Math.max(1, maxX - minX);
	const ch = empty ? 1 : Math.max(1, maxY - minY);
	const zoom = empty ? 1 : Math.min((w * 0.9) / cw, (h * 0.9) / ch, 4);
	drawPaper(g, w, h, dpr, { cx: empty ? 0 : minX + cw / 2, cy: empty ? 0 : minY + ch / 2, z: zoom }, cards, carriers, theme, [], undefined, {}, edges);
	return true;
}

/** The paper's colors, read from the theme around `el`. */
export function themeOf(el: HTMLElement): PaperTheme {
	const s = getComputedStyle(el);
	const v = (name: string, fallback: string) => s.getPropertyValue(name).trim() || fallback;
	return {
		dark: el.doc.body.hasClass("theme-dark"),
		card: v("--background-primary-alt", "#f5f5f5"),
		border: v("--background-modifier-border", "#ccc"),
		text: v("--text-normal", "#222"),
		font: v("--font-text", "sans-serif"),
		page: v("--background-primary", "#fff"),
		accent: v("--interactive-accent", "#7c5cff"),
	};
}
