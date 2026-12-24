/**
 * A picture opened alone (23 Dec): it fills the view and zooms without limit (pinch, the wheel, the
 * buttons), moves with a finger or the mouse, a double tap fits it again; ×, Esc or a tap beside it
 * closes it. The note's picture stays small on the page.
 */
import { setIcon } from "obsidian";

const MIN = 0.02;
const MAX = 400;

export interface ImageViewText {
	close: string;
	zoomIn: string;
	zoomOut: string;
	fit: string;
}

export function openImageView(area: HTMLElement, src: string, text: ImageViewText): HTMLElement {
	const pane = openZoomPane(area, "opc-smd-image-view", text, (root) => {
		const img = root.createEl("img", { attr: { src, alt: "", draggable: "false" } });
		return { el: img, size: () => ({ w: img.naturalWidth || 1, h: img.naturalHeight || 1 }), ready: img.complete ? Promise.resolve() : new Promise<void>((ok) => img.addEventListener("load", () => ok(), { once: true })) };
	});
	return pane.root;
}

export interface ZoomPane {
	root: HTMLElement;
	bar: HTMLElement;
	fit(): void;
	/** Shows a part of the content (content px) in the middle, at a readable size. */
	focus(r: { x: number; y: number; w: number; h: number }, k?: number): void;
	close(): void;
}

/**
 * A view over the note that shows one thing alone (a picture, the note's map, 24 Dec), which zooms
 * without limit (pinch, wheel, buttons), moves with a finger or the mouse; a double tap fits it
 * again; ×, Esc or a tap beside it closes it.
 */
export function openZoomPane(area: HTMLElement, cls: string, text: ImageViewText, make: (root: HTMLElement) => { el: HTMLElement; size: () => { w: number; h: number }; ready: Promise<void> }, onTap?: (target: HTMLElement) => boolean): ZoomPane {
	// One at a time: the one open closes (with its keys).
	(area.querySelector(":scope > .opc-smd-zoom-pane") as (HTMLElement & { opcClose?: () => void }) | null)?.opcClose?.();
	const doc = area.ownerDocument;
	const win = doc.defaultView ?? window;
	const root = area.createDiv({ cls: `opc-smd-zoom-pane ${cls}` });
	const { el: img, size, ready } = make(root);
	img.addClass("opc-smd-zoom-content");
	const bar = root.createDiv({ cls: "opc-smd-image-bar" });
	let cam = { x: 0, y: 0, k: 1 };
	const apply = () => {
		img.style.transform = `translate(${cam.x}px, ${cam.y}px) scale(${cam.k})`;
	};
	const fit = () => {
		const { w, h } = size();
		const k = Math.min((root.clientWidth - 40) / w, (root.clientHeight - 80) / h, 4);
		cam = { k, x: (root.clientWidth - w * k) / 2, y: (root.clientHeight - h * k) / 2 };
		apply();
	};
	const focus = (r: { x: number; y: number; w: number; h: number }, want?: number) => {
		const k = want ?? Math.min(1.2, Math.max(0.15, Math.min((root.clientWidth * 0.28) / Math.max(1, r.w), (root.clientHeight * 0.08) / Math.max(1, r.h))));
		cam = { k, x: root.clientWidth / 2 - (r.x + r.w / 2) * k, y: root.clientHeight / 2 - (r.y + r.h / 2) * k };
		apply();
	};
	const zoomAt = (px: number, py: number, f: number) => {
		const k = Math.min(MAX, Math.max(MIN, cam.k * f));
		const r = k / cam.k;
		cam = { k, x: px - (px - cam.x) * r, y: py - (py - cam.y) * r };
		apply();
	};
	const close = () => {
		win.removeEventListener("keydown", onKey, true);
		root.remove();
	};
	const onKey = (e: KeyboardEvent) => {
		if (e.key === "Escape") {
			e.preventDefault();
			e.stopPropagation();
			close();
		}
	};
	win.addEventListener("keydown", onKey, true);
	(root as HTMLElement & { opcClose?: () => void }).opcClose = close;
	const button = (icon: string, label: string, run: () => void, cls: string) => {
		const b = bar.createEl("button", { cls: `clickable-icon ${cls}`, attr: { "aria-label": label } });
		setIcon(b, icon);
		b.addEventListener("pointerdown", (e) => e.stopPropagation());
		b.addEventListener("click", (e) => {
			e.stopPropagation();
			run();
		});
	};
	const mid = () => ({ x: root.clientWidth / 2, y: root.clientHeight / 2 });
	button("zoom-out", text.zoomOut, () => zoomAt(mid().x, mid().y, 1 / 1.6), "opc-smd-image-out");
	button("maximize", text.fit, fit, "opc-smd-image-fit");
	button("zoom-in", text.zoomIn, () => zoomAt(mid().x, mid().y, 1.6), "opc-smd-image-in");
	button("x", text.close, close, "opc-smd-image-close");
	void ready.then(fit);
	// Fingers, the pen and the mouse: one moves it, two pinch; a tap beside the content closes.
	const pts = new Map<number, { x: number; y: number }>();
	let start: { cam: typeof cam; d: number; cx: number; cy: number; x: number; y: number } | null = null;
	let moved = false;
	let lastTap = 0;
	let downAt: EventTarget | null = null;
	const local = (e: PointerEvent) => {
		const r = root.getBoundingClientRect();
		return { x: e.clientX - r.left, y: e.clientY - r.top };
	};
	const begin = () => {
		const list = [...pts.values()];
		const a = list[0]!;
		const b = list[1] ?? a;
		start = { cam: { ...cam }, d: Math.max(1, Math.hypot(b.x - a.x, b.y - a.y)), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, x: a.x, y: a.y };
	};
	root.addEventListener("pointerdown", (e) => {
		if (bar.contains(e.target as Node)) return;
		e.preventDefault();
		e.stopPropagation();
		try {
			root.setPointerCapture?.(e.pointerId);
		} catch {
			/* a pointer the browser no longer knows */
		}
		pts.set(e.pointerId, local(e));
		if (pts.size === 1) {
			moved = false;
			downAt = e.target;
		}
		begin();
	});
	root.addEventListener("pointermove", (e) => {
		if (!pts.has(e.pointerId) || !start) return;
		e.preventDefault();
		pts.set(e.pointerId, local(e));
		const list = [...pts.values()];
		if (list.length >= 2) {
			const a = list[0]!;
			const b = list[1]!;
			const d = Math.max(1, Math.hypot(b.x - a.x, b.y - a.y));
			const cx = (a.x + b.x) / 2;
			const cy = (a.y + b.y) / 2;
			const k = Math.min(MAX, Math.max(MIN, start.cam.k * (d / start.d)));
			const r = k / start.cam.k;
			cam = { k, x: cx - (start.cx - start.cam.x) * r, y: cy - (start.cy - start.cam.y) * r };
			moved = true;
		} else {
			const a = list[0]!;
			if (Math.hypot(a.x - start.x, a.y - start.y) > 6) moved = true;
			cam = { ...start.cam, x: start.cam.x + a.x - start.x, y: start.cam.y + a.y - start.y };
		}
		apply();
	});
	const end = (e: PointerEvent) => {
		if (!pts.has(e.pointerId)) return;
		const at = local(e);
		pts.delete(e.pointerId);
		if (pts.size) return begin();
		start = null;
		if (moved) return;
		const now = performance.now();
		if (now - lastTap < 320) {
			lastTap = 0;
			// A double tap: fitted again, or (already fitted) closer there.
			const k0 = cam.k;
			fit();
			if (Math.abs(cam.k - k0) < 0.01) zoomAt(at.x, at.y, 2.5);
			return;
		}
		lastTap = now;
		if (onTap && downAt instanceof HTMLElement && img.contains(downAt) && onTap(downAt)) return;
		// A tap beside the content closes it.
		const r = img.getBoundingClientRect();
		const box = root.getBoundingClientRect();
		const x = at.x + box.left;
		const y = at.y + box.top;
		if (x < r.left || x > r.right || y < r.top || y > r.bottom) window.setTimeout(() => lastTap && close(), 330);
	};
	root.addEventListener("pointerup", end);
	root.addEventListener("pointercancel", end);
	root.addEventListener(
		"wheel",
		(e) => {
			e.preventDefault();
			e.stopPropagation();
			const p = { x: e.clientX - root.getBoundingClientRect().left, y: e.clientY - root.getBoundingClientRect().top };
			if (e.ctrlKey || e.metaKey || Math.abs(e.deltaY) > Math.abs(e.deltaX)) zoomAt(p.x, p.y, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002)));
			else {
				cam = { ...cam, x: cam.x - e.deltaX };
				apply();
			}
		},
		{ passive: false },
	);
	return { root, bar, fit, focus, close };
}
