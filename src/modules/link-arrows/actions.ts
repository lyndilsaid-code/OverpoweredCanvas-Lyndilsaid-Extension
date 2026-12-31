import { Notice } from "obsidian";
import type { PlaceSpot } from "../../core/arrow-ends";
import { logError } from "../../core/log";
import type { ModuleContext } from "../../core/module";
import type { CanvasLike, CanvasNodeLike } from "../../internals/types";
import { relayoutMap } from "../auto-layout/arrange";
import { autoResizeHost } from "../auto-resize/api";
import { newCardHost } from "../mindmap/new-card";
import { orderedKids, recordChild } from "../mindmap/order-store";
import { noteBlocksHost, type DropItem } from "../note-blocks/api";
import { cardLink, withLink } from "../pages/logic";
import { mutate, nodeType, randomId } from "../shared";
import { branchOf, lookOf } from "./branch";
import { sameMap, type CardEnd } from "./ends";

/** Height a card with a size of its own gets for the line of a link. */
const LINK_ROOM = 44;

const textOf = (n: CanvasNodeLike): string => {
	if (nodeType(n) === "file") return n.file ? `![[${n.file.path}${(n.getData() as { subpath?: string }).subpath ?? ""}]]` : "";
	if (nodeType(n) === "link") return (n.getData() as { url?: string }).url ?? "";
	return n.text ?? "";
};

/** A few words of a card, for the link that leads to it. */
export function nameOf(n: CanvasNodeLike): string {
	const line = nodeType(n) === "file" ? (n.file?.basename ?? "") : (textOf(n).split("\n").find((l) => l.trim()) ?? "");
	const plain = line
		.replace(/!?\[\[([^\]|]*\|)?([^\]]*)\]\]/g, "$2")
		.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/<[^>]*>|^[\s>#*+-]+|[*_=~`[\]|]/g, "")
		.trim();
	return plain.length > 60 ? `${plain.slice(0, 57).trimEnd()}…` : plain;
}

export class Actions {
	constructor(private readonly ctx: ModuleContext<object>) {}

	private node(e: CardEnd): CanvasNodeLike | null {
		return e.canvas.nodes.get(e.spot.id) ?? null;
	}

	private writable(canvas: CanvasLike): boolean {
		if (!canvas.readonly) return true;
		new Notice(this.ctx.t("linkArrows.readonly"));
		return false;
	}

	/** New cards under a card, as its view makes them; those made, each mother before her children. */
	private under(e: CardEnd, item: DropItem): CanvasNodeLike[] {
		const { canvas, spot } = e;
		const parent = this.node(e);
		const place = noteBlocksHost.place;
		if (!parent || !place) {
			new Notice(this.ctx.t("linkArrows.noPlace"));
			return [];
		}
		const before = new Set(canvas.nodes.keys());
		if (spot.adopt) spot.adopt([item]);
		else {
			const page = this.ctx.data.node(parent).get().page;
			for (const n of place(canvas, item, { kind: "child", node: parent }, { x: parent.x + parent.width + 200, y: parent.y + parent.height / 2 })) if (this.ctx.data.node(n).get().page !== page) this.ctx.data.node(n).set({ page });
		}
		return [...canvas.nodes.values()].filter((n) => !before.has(n.id));
	}

	/** A sentence of a book becomes a child of a card, with its link (and the sentences its arrows lead to under it). */
	adopt(card: CardEnd, place: PlaceSpot): void {
		const item = place.item();
		if (!item || !this.writable(card.canvas)) return;
		let made: CanvasNodeLike[] = [];
		mutate(this.ctx, card.canvas, () => void (made = this.under(card, item)));
		if (made.length) new Notice(this.ctx.t("linkArrows.adopted"));
	}

	// ---------- two cards ----------

	/** Two cards of one map can be joined by a connector, when the second hangs from none and the first is not in its branch. */
	canJoin(from: CardEnd, to: CardEnd): boolean {
		const { canvas } = from;
		if (!sameMap(canvas, to.canvas) || !canvas.nodes.has(to.spot.id)) return false;
		if ([...canvas.edges.values()].some((e) => e.to.node.id === to.spot.id)) return false;
		return !this.branch(canvas, to.spot.id).ids.includes(from.spot.id);
	}

	join(from: CardEnd, to: CardEnd): void {
		const { canvas } = from;
		const [a, b] = [this.node(from), canvas.nodes.get(to.spot.id)];
		if (!a || !b || !this.writable(canvas)) return;
		const right = b.x + b.width / 2 >= a.x + a.width / 2;
		const ok = mutate(this.ctx, canvas, () => {
			canvas.importData({ nodes: [], edges: [{ id: randomId(), fromNode: a.id, fromSide: right ? "right" : "left", toNode: b.id, toSide: right ? "left" : "right", ...(a.color ? { color: a.color } : {}) }] }, false);
			recordChild(this.ctx, canvas, a, b);
		});
		if (!ok) return;
		this.ctx.events.emit("card-relinked", canvas, b);
		if (newCardHost.layout) void relayoutMap(this.ctx, canvas, b).catch((e) => logError("[overpowered-canvas] link arrows: layout", e));
	}

	/** Each card gets a link to the other, at the end of its text. */
	link(from: CardEnd, to: CardEnd): void {
		// One map in two views: written once, in the view the arrow starts from.
		const other = sameMap(from.canvas, to.canvas) && from.canvas.nodes.has(to.spot.id) ? from.canvas : to.canvas;
		const [a, b] = [this.node(from), other.nodes.get(to.spot.id)];
		if (!a || !b || !this.writable(from.canvas) || !this.writable(other)) return;
		const [forth, back] = [this.linkTo(other, b, from.canvas), this.linkTo(from.canvas, a, other)];
		if (!forth || !back) return;
		const both = () => {
			this.write(from, a, forth, b.id);
			this.write({ ...to, canvas: other, ...(other === to.canvas ? {} : { spot: { id: b.id, box: to.spot.box } }) }, b, back, a.id);
		};
		if (other === from.canvas) mutate(this.ctx, other, both);
		else both();
		new Notice(this.ctx.t("linkArrows.linked"));
	}

	private linkTo(canvas: CanvasLike, n: CanvasNodeLike, reader: CanvasLike): string | null {
		const { file } = canvas.view;
		return file ? cardLink(this.ctx.app.metadataCache.fileToLinktext(file, reader.view.file?.path ?? "", false), n.id, nameOf(n)) : null;
	}

	private write(e: CardEnd, n: CanvasNodeLike, link: string, to: string): void {
		const { canvas } = e;
		// A picture or a file has no text to write in: a small card under it holds the link.
		if (nodeType(n) !== "text") return void mutate(this.ctx, canvas, () => void this.under(e, { text: link, children: [] }));
		const text = n.text ?? "";
		if (new RegExp(`#${to}(?:\\||\\]\\])`).test(text)) return;
		const own = this.ctx.data.node(n).get();
		const fits = !!own.autoResize && !!autoResizeHost.api;
		mutate(this.ctx, canvas, () => n.setData({ ...n.getData(), text: withLink(text, link), ...(fits ? {} : { height: n.height + LINK_ROOM * (own.cardScale ?? 1) }) } as never));
		if (fits) void autoResizeHost.api?.settle(canvas, [n]).catch((err) => logError("[overpowered-canvas] link arrows: size", err));
	}

	private branch(canvas: CanvasLike, root: string): { item: DropItem; ids: string[] } {
		const kids = (id: string) => {
			const n = canvas.nodes.get(id);
			return n ? orderedKids(this.ctx, canvas, n).filter((k) => nodeType(k) !== "group").map((k) => k.id) : [];
		};
		return branchOf(root, kids, (id) => textOf(canvas.nodes.get(id)!));
	}

	branchSize(e: CardEnd): number {
		return this.branch(e.canvas, e.spot.id).ids.length;
	}

	/** The second card, with all that hangs under it, copied under the first: texts, looks, sizes and handwriting. */
	copy(from: CardEnd, to: CardEnd): void {
		if (!this.node(to) || !this.writable(from.canvas)) return;
		const { canvas } = from;
		const { item, ids } = this.branch(to.canvas, to.spot.id);
		const sources = ids.map((id) => to.canvas.nodes.get(id)!);
		const inks = new Map<string, CanvasNodeLike[]>();
		for (const n of to.canvas.nodes.values()) {
			const { kind, anchor } = this.ctx.data.node(n).get();
			if (kind === "ink" && anchor && ids.includes(anchor)) inks.set(anchor, [...(inks.get(anchor) ?? []), n]);
		}
		let made: CanvasNodeLike[] = [];
		let left = 0;
		const ok = mutate(this.ctx, canvas, () => {
			made = this.under(from, item);
			if (made.length !== sources.length) return;
			const ink: Record<string, unknown>[] = [];
			made.forEach((n, i) => {
				const src = sources[i]!;
				const was = this.ctx.data.node(src).get();
				const data = this.ctx.data.node(n);
				if ((n.color ?? "") !== (src.color ?? "")) n.setColor(src.color ?? "");
				data.set(lookOf(was));
				const now = data.get();
				// Deep in the infinite paper a card is as large as its place there says.
				const deep = !!now.cardFrame || !!was.cardFrame;
				const k = (now.cardScale ?? 1) / (was.cardScale ?? 1);
				const [w, h] = [src.width * k, src.height * k];
				if (!deep && (Math.abs(n.width - w) > 0.5 || Math.abs(n.height - h) > 0.5)) n.resize({ width: w, height: h });
				for (const s of inks.get(src.id) ?? []) {
					const d = s.getData() as unknown as Record<string, unknown>;
					const { layer: _l, page: _p, inkFrame, inkAt: _a, innerOf, ...rest } = (d["x-opc"] ?? {}) as Record<string, unknown>;
					if (deep || k !== 1 || inkFrame || innerOf) left++;
					else ink.push({ ...d, id: randomId(), x: n.x + s.x - src.x, y: n.y + s.y - src.y, "x-opc": { ...rest, anchor: n.id, ...(now.page ? { page: now.page } : {}) } });
				}
			});
			if (ink.length) canvas.importData({ nodes: ink as never, edges: [] }, false);
		});
		if (!ok || !made.length) return;
		new Notice(this.ctx.t(left ? "linkArrows.copiedNoInk" : "linkArrows.copied", { n: made.length }));
	}
}
