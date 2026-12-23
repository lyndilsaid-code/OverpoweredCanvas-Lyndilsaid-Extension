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
	area.querySelector(":scope > .opc-smd-image-view")?.remove();
	const doc = area.ownerDocument;
	const win = doc.defaultView ?? window;
	const root = area.createDiv({ cls: "opc-smd-image-view" });
	const img = root.createEl("img", { attr: { src, alt: "", draggable: "false" } });
	const bar = root.createDiv({ cls: "opc-smd-image-bar" });
	let cam = { x: 0, y: 0, k: 1 };
	const apply = () => {
		img.style.transform = `translate(${cam.x}px, ${cam.y}px) scale(${cam.k})`;
	};
	const fit = () => {
		const w = img.naturalWidth || 1;
		const h = img.naturalHeight || 1;
		const k = Math.min((root.clientWidth - 40) / w, (root.clientHeight - 80) / h, 4);
		cam = { k, x: (root.clientWidth - w * k) / 2, y: (root.clientHeight - h * k) / 2 };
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
	if (img.complete) fit();
	else img.addEventListener("load", fit, { once: true });
	// Fingers, the pen and the mouse: one moves it, two pinch; a tap beside the picture closes.
	const pts = new Map<number, { x: number; y: number }>();
	let start: { cam: typeof cam; d: number; cx: number; cy: number; x: number; y: number } | null = null;
	let moved = false;
	let lastTap = 0;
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
		e.preventDefault();
		e.stopPropagation();
		root.setPointerCapture?.(e.pointerId);
		pts.set(e.pointerId, local(e));
		if (pts.size === 1) moved = false;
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
			// A double tap: fitted again, or (already fitted) twice as close there.
			const k0 = cam.k;
			fit();
			if (Math.abs(cam.k - k0) < 0.01) zoomAt(at.x, at.y, 2.5);
			return;
		}
		lastTap = now;
		// A tap beside the picture closes it.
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
	return root;
}
