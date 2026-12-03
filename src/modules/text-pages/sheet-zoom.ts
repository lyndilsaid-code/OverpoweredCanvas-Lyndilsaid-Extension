/**
 * Zoom for A4 sheets (text pages and notes with pages): the sheet fits the view whole, or fits its
 * width (then it scrolls up and down), and can be made bigger or smaller with the buttons beside
 * the sheet counter or by pinching with two fingers.
 */
import { setIcon } from "obsidian";
import { navControl } from "../../ui/nav-controls";
import type { I18nKey } from "../../i18n";
import { SHEET_HEIGHT, SHEET_WIDTH } from "./sheets";
import { sheetsHost } from "./sheets-host";

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 4;
const STEP = 1.25;

/** How big the sheet is for a view of `width` × `height`: whole sheet or whole width, times `zoom`. */
export function zoomedScale(width: number, height: number, fit: "page" | "width", zoom: number): number {
	if (width <= 0 || height <= 0) return 1;
	const base = fit === "width" ? width / SHEET_WIDTH : Math.min(1.5, width / SHEET_WIDTH, height / SHEET_HEIGHT);
	return base * Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

export interface SheetZoom {
	/** Sizes the sheet for the view again. */
	fit(): void;
	/** Whether the sheet is wider than the view (a sideways swipe then scrolls, it doesn't turn the sheet). */
	scrollsSideways(): boolean;
	destroy(): void;
}

/** Zoom buttons in `nav`, pinch on `stage`, and the sheet's scale on `box` and `frame`. */
export function attachSheetZoom(stage: HTMLElement, box: HTMLElement, frame: HTMLElement, nav: HTMLElement, t: (key: I18nKey) => string): SheetZoom {
	let zoom = 1;
	const fit = () => {
		const mode = sheetsHost.fit;
		const scale = zoomedScale(stage.clientWidth - 16, stage.clientHeight - 16, mode, zoom);
		frame.setCssProps({ "--opc-sheet-scale": String(scale) });
		box.setCssProps({ "--opc-sheet-scale": String(scale) });
		stage.toggleClass("is-scrolling", mode === "width" || zoom > 1);
		fitButton.toggleClass("is-active", mode === "width");
		setIcon(fitButton, mode === "width" ? "move-horizontal" : "scan");
		fitButton.setAttr("aria-label", t(mode === "width" ? "textPages.zoom.fitPage" : "textPages.zoom.fitWidth"));
	};
	const setZoom = (next: number) => {
		zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next));
		fit();
	};
	const tools = nav.createDiv({ cls: "opc-sheet-zoom" });
	const button = (icon: string, label: I18nKey, run: () => void) => {
		const b = tools.createEl("button", { cls: "clickable-icon", attr: { "aria-label": t(label) } });
		setIcon(b, icon);
		navControl(b, run);
		return b;
	};
	button("zoom-out", "textPages.zoom.out", () => setZoom(zoom / STEP));
	const fitButton = button("scan", "textPages.zoom.fitWidth", () => {
		zoom = 1;
		sheetsHost.setFit(sheetsHost.fit === "width" ? "page" : "width");
	});
	button("zoom-in", "textPages.zoom.in", () => setZoom(zoom * STEP));
	// Two fingers: pinch to zoom (the page itself must not zoom).
	let pinch: { distance: number; zoom: number } | null = null;
	const distance = (e: TouchEvent) => Math.hypot(e.touches[0]!.clientX - e.touches[1]!.clientX, e.touches[0]!.clientY - e.touches[1]!.clientY);
	const start = (e: TouchEvent) => {
		if (e.touches.length === 2) pinch = { distance: Math.max(1, distance(e)), zoom };
	};
	const move = (e: TouchEvent) => {
		if (!pinch || e.touches.length !== 2) return;
		e.preventDefault();
		setZoom(pinch.zoom * (distance(e) / pinch.distance));
	};
	const end = (e: TouchEvent) => {
		if (e.touches.length < 2) pinch = null;
	};
	stage.addEventListener("touchstart", start, { passive: true });
	stage.addEventListener("touchmove", move, { passive: false });
	stage.addEventListener("touchend", end);
	stage.addEventListener("touchcancel", end);
	// Ctrl/Cmd + wheel (a trackpad pinch on a computer).
	stage.addEventListener(
		"wheel",
		(e) => {
			if (!e.ctrlKey && !e.metaKey) return;
			e.preventDefault();
			setZoom(zoom * Math.exp(-e.deltaY / 300));
		},
		{ passive: false },
	);
	const resize = new ResizeObserver(fit);
	resize.observe(stage);
	sheetsHost.fitListeners.add(fit);
	fit();
	return {
		fit,
		scrollsSideways: () => stage.scrollWidth > stage.clientWidth + 1,
		destroy: () => {
			resize.disconnect();
			sheetsHost.fitListeners.delete(fit);
		},
	};
}
