/**
 * Why a canvas's bars do not show (10 Dec: in one note they stayed invisible, even after a
 * restart, and the debug log could not be copied there). Looks at both bars, the elements above
 * them and every ancestor that can hide them, and says what it found in plain lines.
 */
import type { CanvasLike } from "../../internals/types";

const cls = (el: Element): string => {
	const c = el.getAttribute("class") ?? "";
	return `${el.tagName.toLowerCase()}${c ? "." + c.trim().split(/\s+/).slice(0, 4).join(".") : ""}`;
};

/** What hides `el` or an ancestor (up to the body): only values that are not the default. */
function hiders(el: HTMLElement): { out: string[]; hidden: boolean } {
	const out: string[] = [];
	let hidden = false;
	for (let e: HTMLElement | null = el; e && e !== e.doc.body; e = e.parentElement) {
		const cs = e.win.getComputedStyle(e);
		const odd: string[] = [];
		if (cs.display === "none") odd.push("display none");
		if (cs.visibility !== "visible") odd.push(`visibility ${cs.visibility}`);
		if (Number(cs.opacity) < 1) odd.push(`opacity ${cs.opacity}`);
		if (cs.display === "none" || cs.visibility !== "visible" || Number(cs.opacity) < 0.2) hidden = true;
		if (cs.transform && cs.transform !== "none") odd.push(`transform ${cs.transform}`);
		if (cs.filter && cs.filter !== "none") odd.push(`filter ${cs.filter}`);
		if (cs.clipPath && cs.clipPath !== "none") odd.push(`clip-path ${cs.clipPath}`);
		const zoom = (cs as unknown as { zoom?: string }).zoom;
		if (zoom && zoom !== "1" && zoom !== "normal") odd.push(`zoom ${zoom}`);
		if (cs.contentVisibility && cs.contentVisibility !== "visible") odd.push(`content-visibility ${cs.contentVisibility}`);
		if (odd.length) out.push(`${cls(e)}: ${odd.join(", ")}`);
	}
	return { out, hidden };
}

export interface BarsReport {
	/** Something wrong was found. */
	bad: boolean;
	lines: string[];
}

export function checkBars(canvas: CanvasLike): BarsReport {
	const lines: string[] = [];
	let bad = false;
	const w = canvas.wrapperEl;
	const win = w.win;
	lines.push(`note: ${canvas.view?.file?.path ?? "?"}`);
	lines.push(`board classes: ${[...w.classList].filter((c) => c.startsWith("opc-") || c.startsWith("is-") || c.startsWith("mod-")).join(" ") || "-"}`);
	lines.push(`views over the board: ${[...w.children].map((c) => cls(c)).filter((c) => c.includes("opc-")).join(" | ") || "-"}`);
	const wr = w.getBoundingClientRect();
	lines.push(`board: ${Math.round(wr.width)}x${Math.round(wr.height)} at ${Math.round(wr.left)},${Math.round(wr.top)}; window ${win.innerWidth}x${win.innerHeight}`);
	const bars: [string, HTMLElement | null | undefined][] = [
		["bottom bar", canvas.cardMenuEl],
		["side bar", canvas.canvasControlsEl],
	];
	for (const [name, el] of bars) {
		if (!el) {
			bad = true;
			lines.push(`${name}: MISSING (the board has no such element)`);
			continue;
		}
		if (!el.isConnected) {
			bad = true;
			lines.push(`${name}: DETACHED (not on the page)`);
			continue;
		}
		const r = el.getBoundingClientRect();
		const cs = win.getComputedStyle(el);
		lines.push(`${name}: ${Math.round(r.width)}x${Math.round(r.height)} at ${Math.round(r.left)},${Math.round(r.top)}, z-index ${cs.zIndex}${el.style.zIndex ? ` (set on the element: ${el.style.zIndex})` : ""}, position ${cs.position}, in ${el.parentElement ? cls(el.parentElement) : "?"}`);
		if (r.width < 4 || r.height < 4) {
			bad = true;
			lines.push(`  NO SIZE`);
		}
		if (r.right < 0 || r.bottom < 0 || r.left > win.innerWidth || r.top > win.innerHeight) {
			bad = true;
			lines.push(`  OFF SCREEN`);
		}
		const hide = hiders(el);
		if (hide.hidden) bad = true;
		for (const h of hide.out) lines.push(`  ${hide.hidden ? "HIDDEN" : "look"}: ${h}`);
		const kids = [...el.children] as HTMLElement[];
		const shownKids = kids.filter((k) => win.getComputedStyle(k).display !== "none");
		lines.push(`  buttons: ${shownKids.length} shown of ${kids.length}`);
		if (kids.length && !shownKids.length) bad = true;
		// What is on top at the bar's middle, and what covers it there.
		const x = r.left + r.width / 2;
		const y = r.top + r.height / 2;
		const top = w.doc.elementsFromPoint(x, y).slice(0, 4);
		lines.push(`  on top at its middle: ${top.map(cls).join(" > ") || "-"}`);
		if (top[0] && !el.contains(top[0])) {
			bad = true;
			lines.push(`  COVERED by ${cls(top[0])}`);
		}
		// Elements over the bar that let presses through (they can hide it and still be "pressable").
		for (const other of w.querySelectorAll<HTMLElement>(":scope > *, :scope > * > canvas")) {
			if (other === el || other.contains(el) || el.contains(other)) continue;
			const o = other.getBoundingClientRect();
			if (o.left > x || o.right < x || o.top > y || o.bottom < y) continue;
			const os = win.getComputedStyle(other);
			if (os.display === "none" || os.visibility !== "visible") continue;
			lines.push(`  also there: ${cls(other)} z-index ${os.zIndex}, pointer-events ${os.pointerEvents}, background ${os.backgroundColor}, opacity ${os.opacity}`);
		}
	}
	return { bad, lines };
}
