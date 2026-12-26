/**
 * Every small window of the enhanced Markdown view (lists under a button, the tables and
 * diagrams panel, the general index, a mark's menu) stays inside the view, can be dragged by its
 * grip and resized from its corner (23 Dec: some went past the screen's edge and could not be read).
 * One code path for all of them: the view watches for windows added to it.
 */

const EDGE = 8;
/** The height of the view's bar. */
const BAR = 46;

/** Keeps a box of size (w, h) at (x, y) inside an area of (aw, ah), with a margin. */
export function clampBox(x: number, y: number, w: number, h: number, aw: number, ah: number, edge = EDGE): { x: number; y: number; w: number; h: number } {
	const mw = Math.max(80, aw - edge * 2);
	const mh = Math.max(80, ah - edge * 2);
	const cw = Math.min(w, mw);
	const ch = Math.min(h, mh);
	return { x: Math.max(edge, Math.min(x, aw - edge - cw)), y: Math.max(edge, Math.min(y, ah - edge - ch)), w: cw, h: ch };
}

/** Fits a window into its view, and gives it a grip and a corner (once). */
export function fitWindow(pop: HTMLElement, area: HTMLElement): void {
	const aw = area.clientWidth;
	const ah = area.clientHeight;
	if (!aw || !ah) return;
	if (!pop.querySelector(":scope > .opc-smd-pop-grip")) addHandles(pop, area);
	const x = pop.offsetLeft;
	const y = pop.offsetTop;
	// Never taller or wider than the view: what does not fit scrolls inside the window.
	pop.style.maxWidth = `${Math.max(120, Math.min(400, aw - EDGE * 2))}px`;
	// Room is left for the bar at the top.
	pop.style.maxHeight = `${Math.max(120, ah - EDGE * 2 - BAR)}px`;
	const b = clampBox(x, y, pop.offsetWidth, pop.offsetHeight, aw, ah);
	if (b.x !== x) pop.style.left = `${b.x}px`;
	if (b.y !== y) pop.style.top = `${b.y}px`;
	if (pop.offsetTop + pop.offsetHeight > ah - EDGE) pop.style.maxHeight = `${Math.max(120, ah - EDGE - pop.offsetTop)}px`;
}

function addHandles(pop: HTMLElement, area: HTMLElement): void {
	const grip = pop.ownerDocument.createElement("div");
	grip.className = "opc-smd-pop-grip";
	pop.prepend(grip);
	const corner = pop.createDiv({ cls: "opc-smd-pop-corner" });
	const drag = (handle: HTMLElement, move: (dx: number, dy: number, start: { x: number; y: number; w: number; h: number }) => void) => {
		handle.addEventListener("pointerdown", (e) => {
			e.preventDefault();
			e.stopPropagation();
			const start = { x: pop.offsetLeft, y: pop.offsetTop, w: pop.offsetWidth, h: pop.offsetHeight };
			const sx = e.clientX;
			const sy = e.clientY;
			const id = e.pointerId;
			const win = pop.ownerDocument.defaultView ?? window;
			const onMove = (ev: PointerEvent) => {
				if (ev.pointerId !== id) return;
				ev.preventDefault();
				move(ev.clientX - sx, ev.clientY - sy, start);
			};
			const onUp = (ev: PointerEvent) => {
				if (ev.pointerId !== id) return;
				win.removeEventListener("pointermove", onMove, true);
				win.removeEventListener("pointerup", onUp, true);
				win.removeEventListener("pointercancel", onUp, true);
			};
			win.addEventListener("pointermove", onMove, true);
			win.addEventListener("pointerup", onUp, true);
			win.addEventListener("pointercancel", onUp, true);
		});
	};
	drag(grip, (dx, dy, s) => {
		const b = clampBox(s.x + dx, s.y + dy, s.w, s.h, area.clientWidth, area.clientHeight);
		pop.style.left = `${b.x}px`;
		pop.style.top = `${b.y}px`;
	});
	drag(corner, (dx, dy, s) => {
		const w = Math.max(160, Math.min(s.w + dx, area.clientWidth - EDGE - s.x));
		const h = Math.max(100, Math.min(s.h + dy, area.clientHeight - EDGE - s.y));
		pop.addClass("is-sized");
		pop.style.width = `${w}px`;
		pop.style.height = `${h}px`;
		pop.style.maxWidth = "none";
		pop.style.maxHeight = "none";
	});
}

/** Watches a view: each window added to it (directly) is fitted, and fitted again when it changes size. */
export function watchWindows(area: HTMLElement, selector = ".opc-smd-pop"): () => void {
	const win = area.ownerDocument.defaultView ?? window;
	// Fitted in the next frame: changing the size inside the observer's own call made it report again and again.
	const sizes = new win.ResizeObserver((list) => {
		win.requestAnimationFrame(() => {
			for (const r of list) {
				const pop = r.target as HTMLElement;
				if (pop.isConnected && !pop.hasClass("is-sized")) fitWindow(pop, area);
			}
		});
	});
	const seen = new WeakSet<HTMLElement>();
	const mo = new win.MutationObserver((list) => {
		for (const m of list)
			for (const n of Array.from(m.addedNodes)) {
				if (!(n instanceof win.HTMLElement) || !n.matches(selector) || seen.has(n)) continue;
				seen.add(n);
				fitWindow(n, area);
				sizes.observe(n);
			}
	});
	mo.observe(area, { childList: true });
	return () => {
		mo.disconnect();
		sizes.disconnect();
	};
}
