/**
 * The other thing a window can show (31 Dec): not a page of a PDF but any file of the vault in any
 * of its views: a canvas on one of its pages, in the columns, the grid, the map or the paper, a
 * note, an enhanced note, a book. It is a real Obsidian view (core/panel-leaf), so everything in it
 * works as in a tab. What is saved is how the tab was: its view, place and zoom.
 */
import { TFile, type App, type WorkspaceLeaf } from "obsidian";
import { canvasModes, readModes } from "../../core/canvas-modes";
import { logError } from "../../core/log";
import { closePanelLeaf, openPanelLeaf, panelChanged } from "../../core/panel-leaf";
import { viewMemory, type CanvasSpot } from "../../core/view-memory";
import type { I18nKey } from "../../i18n";
import { isCanvasView } from "../../internals/guards";
import type { CanvasLike } from "../../internals/types";
import { pagesHost } from "../pages/api";

export interface SavedView {
	file: string;
	/** Obsidian's name of the view ("canvas", "markdown", …). */
	type: string;
	/** A canvas: its page, place and zoom, and the views open on it. */
	spot?: CanvasSpot;
	/** Any other view: its own state, and where it is scrolled to. */
	state?: Record<string, unknown>;
	eph?: Record<string, unknown>;
}

const real = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const plain = (v: unknown): Record<string, unknown> | undefined => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);

export function sanitizeView(raw: unknown): SavedView | null {
	const v = plain(raw);
	if (!v || typeof v.file !== "string" || !v.file || typeof v.type !== "string" || !v.type) return null;
	const s = plain(v.spot);
	const modes = readModes(s?.modes);
	const spot = s && real(s.x) && real(s.y) && real(s.zoom) ? { page: typeof s.page === "string" ? s.page : "", x: s.x, y: s.y, zoom: s.zoom, ...(modes.length ? { modes } : {}) } : null;
	return { file: v.file, type: v.type, ...(spot ? { spot } : {}), ...(plain(v.state) ? { state: plain(v.state)! } : {}), ...(plain(v.eph) ? { eph: plain(v.eph)! } : {}) };
}

/** Plain data only (a view's state may hold anything). */
function copy(v: unknown): Record<string, unknown> | undefined {
	try {
		return plain(JSON.parse(JSON.stringify(v ?? null)));
	} catch {
		return undefined;
	}
}

/** What a leaf shows now, to open it again just so (null: it shows no file). */
export function readView(leaf: WorkspaceLeaf): SavedView | null {
	const view = leaf.view as typeof leaf.view & { file?: TFile | null };
	if (!view?.file) return null;
	const file = view.file.path;
	if (isCanvasView(view)) {
		const c = view.canvas;
		const modes = canvasModes.read(c);
		return { file, type: view.getViewType(), spot: { page: pagesHost.api?.current(c) ?? "", x: Math.round(c.tx), y: Math.round(c.ty), zoom: Math.round(c.tZoom * 1000) / 1000, ...(modes.length ? { modes } : {}) } };
	}
	const state = copy(leaf.getViewState().state);
	// (Where the cursor was would call the keyboard up.)
	const { focus: _focus, cursor: _cursor, ...eph } = copy(view.getEphemeralState()) ?? {};
	return { file, type: view.getViewType(), ...(state ? { state } : {}), ...(Object.keys(eph).length ? { eph } : {}) };
}

const wait = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));
type Viewport = { tx: number; ty: number; tZoom: number; x: number; y: number; zoom: number };

/** The page, the place and the views of a canvas just opened. */
async function placeCanvas(canvas: CanvasLike, spot: CanvasSpot, gone: () => boolean): Promise<void> {
	const modes = spot.modes ?? [];
	// Its cards, its size and the modules of its views may come a moment later.
	const ready = () => canvas.nodes.size > 0 && canvas.wrapperEl.clientWidth > 0 && modes.every((m) => canvasModes.has(m.id));
	for (let i = 0; i < 40 && !ready() && !gone(); i++) await wait(75);
	if (gone()) return;
	const api = pagesHost.api;
	if (api && api.current(canvas) !== spot.page) api.show(canvas, spot.page);
	const v = canvas as unknown as Viewport;
	const stand = () => {
		v.tx = v.x = spot.x;
		v.ty = v.y = spot.y;
		v.tZoom = v.zoom = spot.zoom;
		canvas.zoomCenter = null;
		canvas.markViewportChanged();
	};
	stand();
	// The core frames the whole board once, soon after it first shows: this place wins, until it is touched.
	let touched = false;
	const touch = () => (touched = true);
	const el = canvas.wrapperEl;
	el.addEventListener("pointerdown", touch, true);
	el.addEventListener("wheel", touch, { capture: true, passive: true });
	for (let i = 0; i < 6 && !touched && !gone(); i++) {
		await wait(60);
		if (!touched && !gone() && Math.hypot(v.tx - spot.x, v.ty - spot.y) + Math.abs(v.tZoom - spot.zoom) > 0.01) stand();
	}
	el.removeEventListener("pointerdown", touch, true);
	el.removeEventListener("wheel", touch, true);
	if (!gone()) canvasModes.open(canvas, modes);
}

/** Opens a saved view in a leaf, as it was. Throws when its file is gone. */
export async function showView(app: App, leaf: WorkspaceLeaf, saved: SavedView, gone: () => boolean = () => false): Promise<void> {
	const file = app.vault.getAbstractFileByPath(saved.file);
	if (!(file instanceof TFile)) throw new Error(saved.file);
	await leaf.setViewState({ type: saved.type, state: { ...saved.state, file: saved.file }, active: false }, saved.eph);
	// (A view whose module is off now: the file as Obsidian opens it.)
	if (!gone() && leaf.view.getViewType() !== saved.type) await leaf.openFile(file, { active: false });
	if (gone()) return;
	panelChanged(app);
	if (isCanvasView(leaf.view) && saved.spot) await placeCanvas(leaf.view.canvas, saved.spot, gone);
}

/** The view in a tab: the one its file is open in (with no other view of the board on it), or a new one. */
export async function openInTab(app: App, saved: SavedView): Promise<void> {
	const { workspace } = app;
	let leaf: WorkspaceLeaf | null = null;
	workspace.iterateRootLeaves((l) => {
		if (!leaf && l.view.getViewType() === saved.type && (l.view as { file?: TFile | null }).file?.path === saved.file && !(isCanvasView(l.view) && canvasModes.read(l.view.canvas).length)) leaf = l;
	});
	// A canvas just opened goes to its remembered place: this one, from now on.
	if (saved.spot && !leaf) {
		viewMemory.setCanvas(saved.file, saved.spot);
		viewMemory.setModes(saved.file, saved.spot.modes ?? []);
	}
	const to = leaf ?? workspace.getLeaf("tab");
	workspace.setActiveLeaf(to, { focus: true });
	await showView(app, to, saved);
}

const MODES: Record<string, I18nKey> = {
	columns: "presentation.section.columns",
	grid: "autoLayout.algorithm.grid",
	map: "infiniteMap.name",
	"map table": "reader.window.table",
	"map cards": "infiniteMap.walk.name",
	space: "space.title",
	flash: "flash.name",
	"grid-pages": "gridPages.title",
};

/** "Cardiology · Column view" */
export function viewName(t: (key: I18nKey) => string, v: SavedView): string {
	const name = (v.file.split("/").pop() ?? v.file).replace(/\.[^.]+$/, "");
	const mode = v.spot?.modes?.map((m) => MODES[`${m.id} ${String(m.state.view)}`] ?? MODES[m.id]).filter((k): k is I18nKey => !!k).pop();
	return mode ? `${name} · ${t(mode)}` : name;
}

/** Looks for changes in the panel this often: views do not tell when they scroll. */
const LOOK_MS = 1500;

export class LeafSurface {
	readonly el: HTMLElement;
	private leaf: WorkspaceLeaf | null = null;
	private gone = false;
	private timer = 0;
	private sizes: ResizeObserver | null = null;
	/** The user moved in it, perhaps. */
	onStatus: (() => void) | null = null;

	constructor(
		private readonly app: App,
		parent: HTMLElement,
		/** What to say when Obsidian cannot show it. */
		private readonly failed: (error: unknown) => void,
	) {
		this.el = parent.createDiv({ cls: "opc-reader-window-leaf" });
	}

	async open(saved: SavedView): Promise<void> {
		try {
			if (!this.leaf) {
				const leaf = (this.leaf = openPanelLeaf(this.app, this.el));
				this.timer = window.setInterval(() => this.onStatus?.(), LOOK_MS);
				this.sizes = new ResizeObserver(() => (leaf as unknown as { onResize?(): void }).onResize?.());
				this.sizes.observe(this.el);
			}
			await showView(this.app, this.leaf, saved, () => this.gone);
		} catch (e) {
			if (this.gone) return;
			logError("[overpowered-canvas] panel: opening a view", e);
			this.failed(e);
			throw e;
		}
	}

	view(): SavedView | null {
		return this.leaf && !this.gone ? readView(this.leaf) : null;
	}

	destroy(): void {
		this.gone = true;
		window.clearInterval(this.timer);
		this.sizes?.disconnect();
		if (this.leaf) closePanelLeaf(this.app, this.leaf);
		this.leaf = null;
		this.el.remove();
	}
}
