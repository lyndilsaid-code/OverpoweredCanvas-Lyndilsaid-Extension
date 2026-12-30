/**
 * The arrow box (29 Dec): arrows kept aside for a while, in a small panel over the book. An arrow
 * stands for its mother: dropped on any page it makes the usual small square, from which new arrows
 * of that mother are drawn, so a mother and her children can be hundreds of pages apart.
 *
 * The panel stays where it is put while the book scrolls. Its list goes down (one to three columns)
 * or sideways (one to three rows). Taking an arrow out of the box changes nothing in the book.
 */
import { setIcon } from "obsidian";
import type { I18nKey } from "../../i18n";

/** How the panel looks and where it is (module settings, on every device). */
export interface BoxLook {
	open: boolean;
	/** Columns (list going down) or rows (list going sideways). */
	lines: 1 | 2 | 3;
	/** A few words beside each arrow. */
	text: boolean;
	sideways: boolean;
	/** Place and size in px (at first on the right edge), kept inside the reader when shown. */
	x: number;
	y: number;
	w: number;
	h: number;
}

export const BOX_LOOK: BoxLook = { open: false, lines: 1, text: true, sideways: false, x: 5000, y: 70, w: 230, h: 260 };
export const BOX_MIN = { w: 116, h: 84 };

export function sanitizeBox(raw: unknown): BoxLook {
	const s = (raw && typeof raw === "object" ? raw : {}) as Partial<BoxLook>;
	const num = (v: unknown, min: number, max: number, d: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : d);
	return {
		open: s.open === true,
		lines: s.lines === 2 || s.lines === 3 ? s.lines : 1,
		text: s.text !== false,
		sideways: s.sideways === true,
		x: num(s.x, 0, 5000, BOX_LOOK.x),
		y: num(s.y, 0, 5000, BOX_LOOK.y),
		w: num(s.w, BOX_MIN.w, 3000, BOX_LOOK.w),
		h: num(s.h, BOX_MIN.h, 3000, BOX_LOOK.h),
	};
}

/** The panel's place inside a reader of this size: whole, whatever it was on a larger screen. */
export function fitBox(b: Pick<BoxLook, "x" | "y" | "w" | "h">, room: { w: number; h: number }): { x: number; y: number; w: number; h: number } {
	const w = Math.max(BOX_MIN.w, Math.min(b.w, room.w - 8));
	const h = Math.max(BOX_MIN.h, Math.min(b.h, room.h - 8));
	return { w, h, x: Math.max(4, Math.min(b.x, room.w - w - 4)), y: Math.max(4, Math.min(b.y, room.h - h - 4)) };
}

const APART = ["#1c7ed6", "#e8590c", "#2f9e44", "#c2255c", "#6741d9", "#0c8599", "#f08c00", "#862e9c", "#5c940d", "#c92a2a", "#364fc7", "#087f5b"];

/** The color of an arrow entering the box: its mother's, or one no other arrow there has. */
export function colorApart(own: string, taken: readonly string[]): string {
	const used = new Set(taken.map((c) => c.toLowerCase()));
	if (!used.has(own.toLowerCase())) return own;
	return APART.find((c) => !used.has(c)) ?? APART[taken.length % APART.length]!;
}

export interface BoxItem {
	/** The mother's highlight. */
	id: string;
	color: string;
	text: string;
	page: string;
}

export interface BoxHost {
	t(key: I18nKey, vars?: Record<string, string | number>): string;
	/** Colors on the page are drawn darker: the same here. */
	paint(color: string): string;
	look(): BoxLook;
	change(patch: Partial<BoxLook>): void;
	items(): BoxItem[];
	/** A tap: its whole text. */
	show(id: string, x: number, y: number): void;
	/** Held over the book: what would be hit lights up. */
	over(id: string, x: number, y: number): void;
	/** Let go over the book. */
	drop(id: string, x: number, y: number): void;
	holdMs(): number;
}

const SLOP = 8;

export class ArrowBox {
	private el: HTMLElement | null = null;
	private list: HTMLElement | null = null;
	private ghost: HTMLElement | null = null;
	private stop: (() => void) | null = null;

	constructor(
		private readonly parent: HTMLElement,
		private readonly host: BoxHost,
	) {}

	destroy(): void {
		this.stop?.();
		this.el?.remove();
		this.el = this.list = null;
	}

	/** Draws the panel again (its scroll stays). */
	render(): void {
		const look = this.host.look();
		this.stop?.();
		if (!look.open) return this.destroy();
		const kept = this.list ? { top: this.list.scrollTop, left: this.list.scrollLeft } : null;
		const el = (this.el ??= this.parent.createDiv({ cls: "opc-reader-box" }));
		el.empty();
		el.toggleClass("is-sideways", look.sideways);
		el.toggleClass("has-text", look.text);
		el.style.setProperty("--opc-lines", String(look.lines));
		this.place();
		const { t } = this.host;
		const items = this.host.items();
		el.toggleClass("is-empty", !items.length);
		const head = el.createDiv({ cls: "opc-reader-box-head" });
		setIcon(head.createSpan({ cls: "opc-reader-box-grip", attr: { "aria-label": t("reader.box.move") } }), "grip-vertical");
		head.createSpan({ cls: "opc-reader-box-title", text: String(items.length) });
		const button = (icon: string, label: string, run: () => void, on = false) => {
			const b = head.createEl("button", { cls: "clickable-icon", attr: { "aria-label": label } });
			setIcon(b, icon);
			b.toggleClass("is-active", on);
			b.addEventListener("click", run);
			return b;
		};
		button("type", t("reader.box.text"), () => this.host.change({ text: !look.text }), look.text).dataset.box = "text";
		const lines = button("", t(look.sideways ? "reader.box.rows" : "reader.box.columns", { n: look.lines }), () => this.host.change({ lines: ((look.lines % 3) + 1) as 1 | 2 | 3 }));
		lines.dataset.box = "lines";
		lines.setText(`×${look.lines}`);
		button(look.sideways ? "move-horizontal" : "move-vertical", t("reader.box.way"), () => this.host.change({ sideways: !look.sideways, ...(look.sideways ? { w: BOX_LOOK.w, h: BOX_LOOK.h } : { w: 460, h: 90 + look.lines * 36 }) })).dataset.box = "way";
		button("x", t("reader.box.close"), () => this.host.change({ open: false })).dataset.box = "close";
		this.attachHead(head);
		const list = (this.list = el.createDiv({ cls: "opc-reader-box-list" }));
		if (!items.length) list.createDiv({ cls: "opc-reader-box-empty", text: t("reader.box.empty") });
		items.forEach((it, i) => {
			const row = list.createDiv({ cls: "opc-reader-box-item", attr: { "data-key": it.id, "aria-label": it.text.slice(0, 120) } });
			row.style.setProperty("--opc-color", this.host.paint(it.color));
			const sign = row.createSpan({ cls: "opc-reader-box-sign" });
			setIcon(sign, "arrow-up-right");
			sign.createSpan({ text: String(i + 1) });
			if (look.text) row.createSpan({ cls: "opc-reader-box-text", text: it.text.replace(/\s+/g, " ").slice(0, 160) });
			if (look.text && it.page) row.createSpan({ cls: "opc-reader-box-page", text: it.page });
			this.attachItem(row, it);
		});
		// The pen on the list takes arrows out; it never scrolls it (a finger does).
		list.addEventListener("touchstart", (e) => {
			if ((e.touches[0] as (Touch & { touchType?: string }) | undefined)?.touchType === "stylus") e.preventDefault();
		}, { passive: false });
		list.addEventListener("touchmove", (e) => {
			if (this.ghost) e.preventDefault();
		}, { passive: false });
		if (kept) {
			list.scrollTop = kept.top;
			list.scrollLeft = kept.left;
		}
		const grip = el.createDiv({ cls: "opc-reader-box-size", attr: { "aria-label": t("reader.box.size") } });
		this.follow(grip, (dx, dy, from) => ({ w: from.w + dx, h: from.h + dy }));
	}

	/** Where it stands now: inside the reader. */
	private place(over: Partial<BoxLook> = {}): { x: number; y: number; w: number; h: number } {
		const at = fitBox({ ...this.host.look(), ...over }, { w: this.parent.clientWidth, h: this.parent.clientHeight });
		if (this.el) Object.assign(this.el.style, { left: `${at.x}px`, top: `${at.y}px`, width: `${at.w}px`, height: `${at.h}px` });
		return at;
	}

	/** The reader changed its size. */
	refit(): void {
		if (this.el) this.place();
	}

	private attachHead(head: HTMLElement): void {
		this.follow(head, (dx, dy, from) => ({ x: from.x + dx, y: from.y + dy }));
	}

	/** A handle that moves or sizes the panel while dragged; kept at the end. */
	private follow(handle: HTMLElement, to: (dx: number, dy: number, from: { x: number; y: number; w: number; h: number }) => Partial<BoxLook>): void {
		handle.addEventListener("pointerdown", (e) => {
			if (!e.isPrimary || (e.target as HTMLElement).closest("button")) return;
			e.preventDefault();
			this.stop?.();
			const from = this.place();
			let at: Partial<BoxLook> | null = null;
			const move = (m: PointerEvent) => {
				if (m.pointerId !== e.pointerId) return;
				at = this.place(to(m.clientX - e.clientX, m.clientY - e.clientY, from));
			};
			const end = (m: PointerEvent) => {
				if (m.pointerId !== e.pointerId) return;
				this.stop?.();
				if (at) this.host.change(at);
			};
			this.listen(move, end, end);
		});
	}

	private listen(move: (e: PointerEvent) => void, up: (e: PointerEvent) => void, cancel: (e: PointerEvent) => void, also?: () => void): void {
		window.addEventListener("pointermove", move);
		window.addEventListener("pointerup", up);
		window.addEventListener("pointercancel", cancel);
		this.stop = () => {
			this.stop = null;
			window.removeEventListener("pointermove", move);
			window.removeEventListener("pointerup", up);
			window.removeEventListener("pointercancel", cancel);
			this.ghost?.remove();
			this.ghost = null;
			also?.();
		};
	}

	/**
	 * An arrow of the list: a tap shows its text; dragged onto the page it makes a square. The pen
	 * and the mouse drag at once, a finger across the list or after a hold (along it, it scrolls).
	 */
	private attachItem(row: HTMLElement, it: BoxItem): void {
		row.addEventListener("pointerdown", (e) => {
			if (!e.isPrimary || (e.pointerType === "mouse" && e.button !== 0)) return;
			if (e.pointerType !== "touch") e.preventDefault();
			this.stop?.();
			let last = { x: e.clientX, y: e.clientY };
			const lift = () => {
				if (this.ghost) return;
				const g = (this.ghost = this.parent.createDiv({ cls: "opc-reader-box-ghost" }));
				g.style.setProperty("--opc-color", this.host.paint(it.color));
				setIcon(g, "arrow-up-right");
				carry();
			};
			const carry = () => {
				const r = this.parent.getBoundingClientRect();
				this.ghost!.style.transform = `translate(${last.x - r.left}px, ${last.y - r.top}px)`;
				this.host.over(it.id, last.x, last.y);
			};
			const timer = e.pointerType === "touch" ? window.setTimeout(lift, this.host.holdMs()) : 0;
			const move = (m: PointerEvent) => {
				if (m.pointerId !== e.pointerId) return;
				last = { x: m.clientX, y: m.clientY };
				if (this.ghost) return carry();
				if (Math.hypot(last.x - e.clientX, last.y - e.clientY) > SLOP) lift();
			};
			const up = (m: PointerEvent) => {
				if (m.pointerId !== e.pointerId) return;
				const carried = !!this.ghost;
				this.stop?.();
				if (!carried) return this.host.show(it.id, m.clientX, m.clientY);
				const r = this.el?.getBoundingClientRect();
				// Back on the panel: nothing happens.
				if (r && m.clientX >= r.left && m.clientX <= r.right && m.clientY >= r.top && m.clientY <= r.bottom) return;
				this.host.drop(it.id, m.clientX, m.clientY);
			};
			this.listen(move, up, (m) => void (m.pointerId === e.pointerId && this.stop?.()), () => {
				window.clearTimeout(timer);
				this.host.over(it.id, -1, -1);
			});
		});
	}
}
