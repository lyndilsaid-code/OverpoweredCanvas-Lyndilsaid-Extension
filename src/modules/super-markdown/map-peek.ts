/**
 * Where a line sits in the whole note (24 Dec): the note's outline drawn on the spot as a map (or
 * a radial map, tree, fishbone, diagram), the line's box lit up in the middle, in a view of its own
 * over the note that zooms and moves. Nothing is kept: it is drawn again each time it opens, as
 * plain text in the boxes so even a big note opens at once. A tap on a box goes to that line.
 */
import { setIcon, type Component } from "obsidian";
import type { MdBlock } from "./blocks";
import { DEFAULT_STYLES, type ConvKind } from "./convert";
import { ConvView } from "./convert-view";
import { openZoomPane, type ImageViewText, type ZoomPane } from "./image-view";

export const PEEK_KINDS: readonly ConvKind[] = ["map", "radial", "tree", "fishbone", "diagram"];
const PEEK_ICONS: Record<string, string> = { map: "git-fork", radial: "orbit", tree: "network", fishbone: "fish", diagram: "workflow" };

/** A line's text without its Markdown signs (links show their names). */
export function plainLine(md: string): string {
	return md
		.replace(/!\[\[[^\]]*\]\]/g, "")
		.replace(/\[\[([^\]|]*)\|([^\]]*)\]\]/g, "$2")
		.replace(/\[\[([^\]]*)\]\]/g, (_, t: string) => t.split("#").pop()!.split("/").pop()!)
		.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/%%[\s\S]*?%%/g, "")
		.replace(/<[^>]+>/g, "")
		.replace(/(\*\*|__|==|~~|`)/g, "")
		.replace(/(^|\s)[*_](\S[^*_]*?)[*_](?=\s|$)/g, "$1$2")
		.replace(/^#+\s+/, "")
		.replace(/\s+/g, " ")
		.trim();
}

export interface PeekText extends ImageViewText {
	kind: (k: ConvKind) => string;
	go: string;
}

export interface PeekOpts {
	area: HTMLElement;
	blocks: readonly MdBlock[];
	at: number;
	kind: ConvKind;
	em: number;
	colors: readonly string[];
	text: PeekText;
	/** Another form chosen (kept for next time). */
	onKind(kind: ConvKind): void;
	/** A box tapped: go to its line in the note. */
	goTo(index: number): void;
}

const stubOwner = (): Component => ({ load() {}, unload() {} }) as unknown as Component;

export function openMapPeek(o: PeekOpts): ZoomPane {
	let view: ConvView | null = null;
	let holder!: HTMLElement;
	const pane = openZoomPane(
		o.area,
		"opc-smd-map-peek",
		o.text,
		(root) => {
			holder = root.createDiv({ cls: "opc-smd-peek-map" });
			view = new ConvView({ id: "peek", kind: o.kind, a: { b: "", n: 0, line: 0 }, z: { b: "", n: 0, line: 0 } } as never, holder);
			view.icon.remove();
			const ready = view
				.build({ render: async (md, el) => void el.setText(plainLine(md) || "·"), component: stubOwner }, o.blocks, 0, o.blocks.length, { ...DEFAULT_STYLES[o.kind], fit: "overflow", depth: 0, size: 100 }, o.em, o.colors, "peek", 100000)
				.then(() => {
					const here = view!.nodes.get(o.at);
					here?.addClass("is-peek-here");
					holder.style.width = `${view!.el.offsetWidth}px`;
					holder.style.height = `${view!.el.offsetHeight}px`;
				});
			return { el: holder, size: () => ({ w: holder.offsetWidth || 1, h: holder.offsetHeight || 1 }), ready };
		},
		(target) => {
			const box = target.closest<HTMLElement>(".opc-smd-conv-node");
			const i = box ? Number(box.dataset.index) : NaN;
			if (!Number.isFinite(i) || i < 0) return false;
			pane.close();
			o.goTo(i);
			return true;
		},
	);
	// The forms, at the bar's start; the line's box in the middle once drawn.
	const forms = pane.bar.createDiv({ cls: "opc-smd-peek-kinds" });
	pane.bar.prepend(forms);
	for (const k of PEEK_KINDS) {
		const b = forms.createEl("button", { cls: `clickable-icon opc-smd-peek-kind-${k}${k === o.kind ? " is-active" : ""}`, attr: { "aria-label": o.text.kind(k) } });
		setIcon(b, PEEK_ICONS[k] ?? "git-fork");
		b.addEventListener("pointerdown", (e) => e.stopPropagation());
		b.addEventListener("click", (e) => {
			e.stopPropagation();
			if (k === o.kind) return;
			o.onKind(k);
			openMapPeek({ ...o, kind: k });
		});
	}
	void Promise.resolve().then(async () => {
		// Wait for the boxes, then show the line's box at a readable size.
		for (let n = 0; n < 50 && !holder.style.width; n++) await new Promise((r) => window.setTimeout(r, 20));
		const here = view?.nodes.get(o.at);
		if (!here) return;
		const hb = here.getBoundingClientRect();
		const mb = holder.getBoundingClientRect();
		const k = mb.width / Math.max(1, holder.offsetWidth);
		pane.focus({ x: (hb.left - mb.left) / k, y: (hb.top - mb.top) / k, w: hb.width / k, h: hb.height / k });
	});
	return pane;
}
