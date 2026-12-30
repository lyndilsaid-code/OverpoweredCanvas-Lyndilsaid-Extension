/**
 * Holding a tool says what it does instead of running it (29 Dec: "so many tools"). One listener
 * on the window looks after every bar and menu of the plugin; the texts are the `help.<key>`
 * strings, found by the label the button shows (its `<key>` in the same language).
 */
import { setIcon } from "obsidian";
import type { Translate } from "../../i18n";

const HOLD_MS = 550;
const MOVE_PX = 9;
/** Tools: buttons that say their name, and menu items. */
const TOOLS = "button[aria-label], .clickable-icon[aria-label], .canvas-control-item[aria-label], .canvas-card-menu-button[aria-label], .opc-family-item, .menu .menu-item";
/** Where they are. */
const PLACES = '[class*="opc-"], .canvas-wrapper, .menu';
/** Presses that already mean something when held, and arrows pressed over and over. */
const NOT = "[data-opc-hold], .opc-3d-nav, .opc-walk-pad, .opc-tutorial, .opc-help";

export interface HelpEntry {
	/** The label as a pattern: `{n}` stands for anything. */
	pattern: RegExp;
	/** Its fixed beginning, to find labels that go on ("Page width: fit the screen"). */
	start: string;
	help: string;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function helpEntries(labels: readonly { label: string; help: string }[]): HelpEntry[] {
	return labels.map(({ label, help }) => ({
		pattern: new RegExp(`^${label.split(/\{\w+\}/).map(escape).join(".*")}$`, "s"),
		start: label.split(/\{\w+\}/)[0]!.trim(),
		help,
	}));
}

/** What a tool with this label does: the label itself, else the longest one it starts with. */
export function helpFor(entries: readonly HelpEntry[], label: string): string {
	const exact = entries.find((e) => e.pattern.test(label));
	if (exact) return exact.help;
	let best: HelpEntry | null = null;
	for (const e of entries) if (e.start.length > 3 && label.startsWith(e.start) && !/[\p{L}\p{N}]/u.test(label[e.start.length] ?? "") && e.start.length > (best?.start.length ?? 0)) best = e;
	return best?.help ?? "";
}

export class HoldHelp {
	private panel: HTMLElement | null = null;
	private timer = 0;
	private down: { id: number; x: number; y: number } | null = null;
	/** The press shows the panel: its release does nothing else. */
	private held = false;

	constructor(
		private readonly win: Window,
		private readonly t: Translate,
		private readonly entries: () => HelpEntry[],
		private readonly on: () => boolean,
	) {
		win.addEventListener("pointerdown", this.onDown, true);
		win.addEventListener("pointermove", this.onMove, true);
		win.addEventListener("pointerup", this.onUp, true);
		win.addEventListener("pointercancel", this.onUp, true);
		for (const type of ["click", "mouseup", "contextmenu", "touchend"]) win.addEventListener(type, this.swallow, true);
	}

	destroy(): void {
		const { win } = this;
		win.removeEventListener("pointerdown", this.onDown, true);
		win.removeEventListener("pointermove", this.onMove, true);
		win.removeEventListener("pointerup", this.onUp, true);
		win.removeEventListener("pointercancel", this.onUp, true);
		for (const type of ["click", "mouseup", "contextmenu", "touchend"]) win.removeEventListener(type, this.swallow, true);
		win.clearTimeout(this.timer);
		this.close();
	}

	private readonly onDown = (e: PointerEvent): void => {
		this.win.clearTimeout(this.timer);
		this.down = null;
		// (A release that never came: a new press starts anew.)
		this.held = false;
		const target = e.target as HTMLElement | null;
		if (this.panel && !this.panel.contains(target)) this.close();
		if (!this.on() || !e.isPrimary || e.button > 0 || !target?.closest) return;
		const tool = target.closest<HTMLElement>(TOOLS);
		if (!tool || tool.closest(NOT) || !tool.closest(PLACES)) return;
		this.down = { id: e.pointerId, x: e.clientX, y: e.clientY };
		this.timer = this.win.setTimeout(() => this.show(tool), HOLD_MS);
	};

	private readonly onMove = (e: PointerEvent): void => {
		const d = this.down;
		if (d && e.pointerId === d.id && Math.hypot(e.clientX - d.x, e.clientY - d.y) > MOVE_PX) this.cancel();
	};

	private readonly onUp = (e: PointerEvent): void => {
		if (e.pointerId === this.down?.id) this.cancel();
		// The click of this release comes right after it.
		if (this.held) this.win.setTimeout(() => (this.held = false), 350);
	};

	private cancel(): void {
		this.down = null;
		this.win.clearTimeout(this.timer);
	}

	private readonly swallow = (e: Event): void => {
		if (!this.held) return;
		e.preventDefault();
		e.stopImmediatePropagation();
		if (e.type === "click") this.held = false;
	};

	private show(tool: HTMLElement): void {
		if (!tool.isConnected || !this.down) return;
		const label = (tool.getAttribute("aria-label") ?? tool.querySelector(".menu-item-title")?.textContent ?? tool.textContent ?? "").trim();
		if (!label) return;
		this.held = true;
		this.close();
		const el = tool.ownerDocument.body.createDiv({ cls: "opc-help", attr: { role: "tooltip" } });
		const head = el.createDiv({ cls: "opc-help-name" });
		const svg = tool.querySelector("svg");
		if (svg) head.appendChild(svg.cloneNode(true));
		else setIcon(head.createSpan(), "info");
		head.createSpan({ text: label });
		const help = helpFor(this.entries(), label);
		if (help) el.createDiv({ cls: "opc-help-text", text: help });
		el.createDiv({ cls: "opc-help-tap", text: this.t("barButtons.hold.tap") });
		const r = tool.getBoundingClientRect();
		const w = el.offsetWidth;
		const h = el.offsetHeight;
		const left = Math.max(8, Math.min(this.win.innerWidth - w - 8, r.left + r.width / 2 - w / 2));
		const above = r.top - h - 8;
		el.setCssStyles({ left: `${left}px`, top: `${above >= 8 ? above : Math.min(this.win.innerHeight - h - 8, r.bottom + 8)}px` });
		this.panel = el;
	}

	private close(): void {
		this.panel?.remove();
		this.panel = null;
	}
}
