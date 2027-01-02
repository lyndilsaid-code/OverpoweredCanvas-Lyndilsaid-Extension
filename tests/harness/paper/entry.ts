import { readGridPages } from "../../../src/modules/grid-pages/look";
import { spaceHost } from "../../../src/modules/space-3d/host";
import "./shim";
import { applyPatch, NODE_SHAPE, ROOT_SHAPE } from "../../../src/data/validate";
import { DEFAULT_PRESETS } from "../../../src/modules/schema/auto";
import { drawingModule } from "../../../src/modules/drawing/index";
import { lassoModule } from "../../../src/modules/lasso/index";
import { lassoHost } from "../../../src/modules/lasso/api";
import { DRAWING_DEFAULTS } from "../../../src/modules/drawing/toolbar";
import { inkHost } from "../../../src/modules/drawing/api";
import { InfinitePaper } from "../../../src/modules/infinite-paper/view";
import { paperHost } from "../../../src/modules/paper/api";
import { pagesHost } from "../../../src/modules/pages/api";
import { pagesModule } from "../../../src/modules/pages/index";
import { infinitePaperHost } from "../../../src/modules/infinite-paper/api";
import { en } from "../../../src/i18n/locales/en";
import { noteBlocksHost, viewTargets } from "../../../src/modules/note-blocks/api";

const listeners = new Map<string, ((...a: any[]) => void)[]>();
const extra = new Map<string, any>();
const nodes = new Map<string, any>();
let canvas: any;
const emit = (name: string, ...a: any[]) => (listeners.get(name) ?? []).forEach((f) => f(...a));
function addNode(s: any) {
	const n: any = { id: s.id, x: s.x, y: s.y, width: s.width, height: s.height, color: s.color ?? "", canvas, text: s.text ?? "", zIndex: nodes.size, nodeEl: document.createElement("div"),
		getData() { return { id: n.id, type: s.type ?? "text", text: n.text, ...(s.label === undefined ? {} : { label: s.label }), x: n.x, y: n.y, width: n.width, height: n.height, ...(extra.get(n.id) ? { "x-opc": extra.get(n.id) } : {}) }; },
		moveAndResize(b: any) { Object.assign(n, { x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) }); emit("node-moved", n); },
		resize(b: any) { n.moveAndResize({ x: n.x, y: n.y, ...b }); },
		moveTo(p: any) { n.x = p.x; n.y = p.y; }, render() {}, getBBox() { return { minX: n.x, minY: n.y, maxX: n.x + n.width, maxY: n.y + n.height }; }, setColor(c: string) { n.color = c; },
		setData(d: any) { if (typeof d.text === "string") n.text = d.text; emit("node-set-data", n); } };
	if (s.type === "group") { n.nodeEl.classList.add("canvas-node-group"); n.label = s.label ?? ""; }
	nodes.set(n.id, n);
	if (s["x-opc"]) extra.set(n.id, s["x-opc"]);
	emit("node-added", n);
	return n;
}
let madeN = 0;
(window as any).setup = (spec: any[] = []) => {
	const wrapper = document.getElementById("wrap")!;
	wrapper.innerHTML = "";
	nodes.clear(); extra.clear();
	const canvasEl = wrapper.createDiv({ cls: "canvas" });
	canvas = { config: { defaultTextNodeDimensions: { width: 250, height: 60 } }, createTextNode: (o: any) => addNode({ id: `new${++madeN}`, text: o.text ?? "", x: o.pos.x, y: o.pos.y, width: o.size?.width ?? 250, height: o.size?.height ?? 60 }), wrapperEl: wrapper, canvasEl, nodes, edges: new Map(), selection: new Set(), readonly: false, x: 0, y: 0, zoom: 0, scale: 1, data: {},
		getData: () => ({ nodes: [...nodes.values()].map((n) => n.getData()), edges: [...canvas.edges.values()].map((e: any) => e.getData()) }),
		getIntersectingNodes(b: any) { return [...nodes.values()].filter((n) => n.x <= b.maxX && n.x + n.width >= b.minX && n.y <= b.maxY && n.y + n.height >= b.minY); },
		importData(d: any) { const out = new Set(); for (const nd of d.nodes) out.add(addNode(nd)); for (const ed of d.edges ?? []) { const e: any = { id: ed.id, canvas, from: { node: nodes.get(ed.fromNode), side: ed.fromSide, end: "none" }, to: { node: nodes.get(ed.toNode), side: ed.toSide, end: "arrow" }, color: "", label: "", lineGroupEl: document.createElement("div"), lineEndGroupEl: document.createElement("div"), getData() { return { ...ed }; }, setData() {} }; canvas.edges.set(e.id, e); emit("node-moved", e.from.node); } return out; },
		removeEdge(e: any) { canvas.edges.delete(e.id); emit("edge-removed", e); }, removeNode(n: any) { nodes.delete(n.id); emit("node-removed", n); }, requestSave() {}, undo() {}, redo() {}, posFromEvt: (e: any) => ({ x: canvas.x + (e.clientX - 600) / canvas.scale, y: canvas.y + (e.clientY - 400) / canvas.scale }), setViewport(x: number, y: number, z: number) { canvas.tx = canvas.x = x; canvas.ty = canvas.y = y; canvas.tZoom = canvas.zoom = z; canvas.scale = 2 ** z; }, markViewportChanged() { const c = canvas; if ((window as any).coreClamp !== undefined && c.tZoom > (window as any).coreClamp) c.tZoom = c.zoom = (window as any).coreClamp; c.scale = 2 ** c.zoom; c.marks = (c.marks ?? 0) + 1; }, deselectAll() { canvas.selection.clear(); }, selectAll(s: any) { canvas.selection = new Set(s); }, cardMenuEl: document.createElement("div"), tx: 0, ty: 0, tZoom: 0, canvasRect: { left: 0, top: 0, width: 1200, height: 800, cx: 600, cy: 400 }, view: { file: { path: "p.canvas" } } };
	for (const s of spec) addNode(s);
	return canvas;
};
const t = (k: string, vars?: Record<string, unknown>) => String((en as any)[k] ?? k).replace(/\{(\w+)\}/g, (m, v) => (vars && v in vars ? String(vars[v]) : m));
const noop = () => () => {};
const ctx: any = new Proxy({
	t, settings: { ...DRAWING_DEFAULTS, edgeAsk: true, schemaPens: true, schemaAutoDots: true, schemaPresets: DEFAULT_PRESETS.map((p) => ({ ...p })) }, moduleId: "drawing", app: { vault: { getName: () => "v" }, workspace: { on: noop } },
	data: { isWritable: () => true, edge: (e: any) => ({ get: () => e.extra ?? {}, set() {} }), node: (n: any) => ({ get: () => extra.get(n.id) ?? {}, set: (p: any) => { extra.set(n.id, (applyPatch(extra.get(n.id), p, NODE_SHAPE) ?? {}) as any); emit("node-extra-change", nodes.get(n.id) ?? n); } }), root: () => ({ get: () => (window as any).rootData ?? {}, set: (p: any) => { (window as any).rootData = applyPatch((window as any).rootData, p, ROOT_SHAPE) ?? {}; } }) },
	history: { transaction: (_c: any, f: any) => f(), batch: (f: any) => f() },
	events: { emit() {} },
	on: (name: string, f: any) => { listeners.set(name, [...(listeners.get(name) ?? []), f]); },
	isShortcut: () => false,
	addMenuButton: (spec: any) => { ((window as any).menuButtons ??= []).push(spec); return () => {}; },
	activeCanvas: () => canvas,
	updateSettings: async (p: any) => Object.assign(ctx.settings, p),
}, { get: (o: any, k: string) => (k in o ? o[k] : noop) });
drawingModule.enable(ctx);
(lassoModule as any).enable(ctx);
(window as any).lassoHost = lassoHost;
(window as any).open = (start?: any) => {
	const paper = new InfinitePaper(ctx.app, ctx, canvas, { close() {}, moved() {} }, start ?? null);
	for (const ev of ["node-extra-change", "node-added", "node-removed", "node-moved"]) ctx.on(ev, () => paper.boardChanged());
	Object.assign(window as any, { paper, nodes, extra, inkHost, paperHost, pagesHost, addNode, canvasRef: canvas });
	infinitePaperHost.paper = (c: any) => (c === canvas ? paper : null);
	return paper;
};
Object.assign(window as any, { paperHost, pagesHost, addNode, nodes });
const deep = (): any => new Proxy(function () {}, { get: (_t: any, k: any) => (k === "then" || k === Symbol.toPrimitive ? undefined : deep()), apply: () => deep() });
const withDeep = (o: any): any => new Proxy(o, { get: (t: any, k: any) => (k in t ? t[k] : deep()) });
(window as any).enablePages = () => {
	const pctx: any = new Proxy({ ...ctx, settings: { ...(pagesModule as any).defaultSettings }, moduleId: "pages", onCanvas: (f: any) => f(canvas), decorateNodes: () => {}, app: withDeep({ ...ctx.app, vault: withDeep({ getName: () => "v" }), metadataCache: { fileToLinktext: () => "p" }, workspace: new Proxy({ on: noop, getLeavesOfType: () => [], trigger() {}, onLayoutReady: (f: any) => f() }, { get: (o: any, k: string) => (k in o ? o[k] : noop) }) }) }, { get: (o: any, k: string) => (k in o ? o[k] : noop) });
	(pagesModule as any).enable(pctx);
};
// Blocks from the drawer or a note: a card of 120x60 at the point (the real module sizes it to its text).
let blockN = 0;
// An item with children makes their cards too, each joined to its mother (as the real module).
(noteBlocksHost as any).place = (_c: any, item: any, _at: any, pos: any) => {
	const made: any[] = [];
	const walk = (it: any, x: number, y: number, mother: any) => {
		const n = addNode({ id: `blk${++blockN}`, text: it.text, x: x - 60, y: y - 30, width: 120, height: 60 });
		made.push(n);
		if (mother) canvas.importData({ nodes: [], edges: [{ id: `eb${blockN}`, fromNode: mother.id, fromSide: "right", toNode: n.id, toSide: "left" }] });
		it.children?.forEach((c: any, i: number) => walk(c, x + 200, y + i * 80, n));
	};
	walk(item, pos.x, pos.y, null);
	return made;
};
(window as any).ready = true;

// Enhanced Markdown: the surface alone, with a stub host (the file is a string here).
import { MdSurface } from "../../../src/modules/super-markdown/surface";
import { readStyles } from "../../../src/modules/super-markdown/convert";
(window as any).openMd = async (text: string, settings: any = {}) => {
	const wrapper = document.getElementById("wrap")!;
	wrapper.innerHTML = "";
	(document.body as any).addClass?.("opc-mod-super-markdown");
	document.body.classList.add("opc-mod-super-markdown");
	const s: any = { format: "A4", formatW: 210, formatH: 297, ruleWidth: 3, margin: 19, gap: 40, textSize: 16, maxZoom: 100, tapEdit: true, tool: "text", penColor: "#1e1e1e", penSize: 2, hlColor: "#ffd43b", hlSize: 16, showIndex: true, levelColors: false, colorScope: "items", colorTarget: "text", colors: [], indentMode: "normal", offIndent: 3, offWidth: 80, scale: 1, landscape: false, columns: 1, book: false, bookLevel: 2, pageFlow: "down", colGap: 8, tapFirst: "select", convStyles: readStyles(null), convTap: "open", convTarget: "children", convDepth: 0, autoLinks: true, autoLinkMin: 3, autoLinkCase: false, autoLinkFirst: false, portals: true, portalSide: "right", portalAuto: false, smartPen: true, smartBox: true, smartUnderline: true, penSaved: [], hlSaved: [], font: "", fontsUsed: [], smartDivider: true, markWidth: 1.5, underlineStyle: "single", reanchor: true, zoomMode: "alone", widthMode: "fit", continuous: false, justify: false, marginTop: 19, marginBottom: 19, splitText: true, splitObjects: "split", fillGaps: true, ...settings };
	const md: any = { file: text, writes: [] as string[][], inkSaves: 0, opened: [] as string[], canvases: [] as any[], copied: "" };
	const comp = () => ({ load() {}, unload() {}, addChild() {} });
	const surface = new MdSurface(wrapper, {
		t, settings: () => s, saveTool: (p: any) => Object.assign(s, p),
		render: async (m: string, el: HTMLElement) => {
			const h = /^(#{1,6}) (.*)$/.exec(m);
			if (h) { el.createEl(("h" + h[1]!.length) as any, { text: h[2]! }); return; }
			const rows = m.split("\n");
			if (rows.length > 1 && rows.every((r) => r.trim().startsWith("|"))) {
				const table = el.createEl("table");
				rows.filter((r) => !/^\|?\s*:?-+/.test(r.trim().replace(/^\|/, ""))).forEach((r, k) => {
					const tr = table.createEl("tr");
					for (const c of r.trim().replace(/^\||\|$/g, "").split("|")) tr.createEl(k ? "td" : "th", { text: c.trim() });
				});
				return;
			}
			for (const line of m.split("\n")) {
				const p = el.createEl("p");
				const emb = /!\[\[(.+?)\]\]/.exec(line);
				if (emb) { p.appendText(line.slice(0, emb.index)); const sp = p.createSpan({ cls: "internal-embed", attr: { src: emb[1]!.split("|")[0]! } }); sp.setText(emb[1]!); p.appendText(line.slice(emb.index! + emb[0].length)); continue; }
				// Bold and links, as Obsidian shows them.
				const put = (at: HTMLElement, x: string) => {
					const m = /\*\*(.+?)\*\*|\[\[(.+?)\]\]|`(.+?)`/.exec(x);
					if (!m) return void at.appendText(x);
					at.appendText(x.slice(0, m.index));
					if (m[1] !== undefined) put(at.createEl("strong"), m[1]);
					else if (m[3] !== undefined) at.createEl("code", { text: m[3] });
					else at.createEl("a", { cls: "internal-link", text: m[2]!, attr: { "data-href": m[2]!, href: m[2]! } });
					put(at, x.slice(m.index + m[0].length));
				};
				put(p, line);
			}
		},
		component: comp as any,
		write: (before: string, after: string) => { md.writes.push([before, after]); if (md.file === before) md.file = after; },
		saveInk: () => { md.inkSaves++; },
		saveAttachment: async (name: string) => name, createDrawing: async () => "Drawing 1.canvas", pictureDrawing: async (src: string) => { md.pictures = [...(md.pictures ?? []), src]; return `${src.replace(/\.\w+$/, "")} drawing.canvas`; }, openDrawing: (l: string) => md.opened.push(l),
		openLink: (href: string) => md.opened.push(href),
		openPartCanvas: async (path: string | null, canvas: any, name: string, fresh: boolean) => { md.canvases.push({ path, canvas, name, fresh }); return path ?? `Parts/${name}.canvas`; },
		copyText: (x: string) => { md.copied = x; },
		noteNames: () => (settings.names ?? []).map((n: string) => ({ name: n, target: n })),
		isSelf: (path: string) => !path || path === "Self",
		notice: (m: string) => console.log("NOTICE", m),
		isDark: () => false,
	});
	await surface.setText(text);
	Object.assign(window as any, { smd: surface, md, smdSettings: s });
	await new Promise((r) => setTimeout(r, 50));
	return true;
};

// The infinite mind map on the same stub board (cards and edges from setup + importData).
import { InfiniteMap } from "../../../src/modules/infinite-map/view";
import { INFINITE_MAP_DEFAULTS } from "../../../src/modules/infinite-map/settings";
(window as any).openMap = (settings: any = {}, table = false, host: any = {}) => {
	const s: any = { ...INFINITE_MAP_DEFAULTS, ...settings };
	document.body.classList.add("opc-mod-infinite-map");
	const map = new InfiniteMap(ctx.app, ctx, canvas, { settings: () => s, updateSettings: (p: any) => { Object.assign(s, p); map.refreshAll(); }, close() {}, table, ...host });
	for (const ev of ["node-extra-change", "node-added", "node-removed", "node-moved"]) ctx.on(ev, () => map.boardChanged());
	Object.assign(window as any, { imap: map, imapSettings: s });
	return true;
};

// The enhanced Markdown sheets for a text that is not a file (a mind map's branch shown as text).
import { superMdHost } from "../../../src/modules/super-markdown/api";
superMdHost.mount = async (parent: HTMLElement, text: string, _path: string, write: (a: string, b: string) => void) => {
	document.body.classList.add("opc-mod-super-markdown");
	const s: any = { format: "A4", formatW: 210, formatH: 297, ruleWidth: 3, margin: 19, gap: 40, textSize: 16, maxZoom: 100, tapEdit: true, tool: "text", penColor: "#1e1e1e", penSize: 2, hlColor: "#ffd43b", hlSize: 16, showIndex: true, levelColors: false, colorScope: "items", colorTarget: "text", colors: [], indentMode: "normal", offIndent: 3, offWidth: 80, scale: 1, landscape: false, columns: 1, book: false, bookLevel: 2, pageFlow: "down", colGap: 8, tapFirst: "select", convStyles: readStyles(null), convTap: "open", convTarget: "children", convDepth: 0, autoLinks: true, autoLinkMin: 3, autoLinkCase: false, autoLinkFirst: false, portals: true, portalSide: "right", portalAuto: false, smartPen: true, smartBox: true, smartUnderline: true, penSaved: [], hlSaved: [], font: "", fontsUsed: [], smartDivider: true, markWidth: 1.5, underlineStyle: "single", reanchor: true, zoomMode: "alone" };
	const comp = () => ({ load() {}, unload() {}, addChild() {} });
	const surface = new MdSurface(parent, {
		t, settings: () => s, saveTool: (p: any) => Object.assign(s, p),
		render: async (m: string, el: HTMLElement) => { const h = /^(#{1,6}) (.*)$/.exec(m); if (h) { el.createEl(("h" + h[1]!.length) as any, { text: h[2]! }); return; } for (const line of m.split("\n")) el.createEl("p", { text: line }); },
		component: comp as any, write, saveInk: () => {}, saveAttachment: async (n: string) => n, createDrawing: async () => "", pictureDrawing: async () => "", openDrawing: () => {}, openLink: () => {},
		openPartCanvas: async () => "", copyText: () => {}, noteNames: () => [], isSelf: (p: string) => !p, notice: (m: string) => console.log("NOTICE", m), isDark: () => false,
	} as any);
	await surface.setText(text);
	(window as any).branchSheets = surface;
	return { el: surface.el, setText: (x: string) => surface.setText(x), destroy: () => surface.destroy() };
};

// The reader on a PDF (the view itself, with a stub vault: the book's bytes are given, its highlights kept in memory).
import { ReaderView } from "../../../src/modules/reader/view";
import { READER_DEFAULTS } from "../../../src/modules/reader/settings";
import { Books } from "../../../src/modules/reader/books";
import { ocrHost } from "../../../src/modules/reader/ocr-read";
(window as any).ocrHost = ocrHost;
// `others`: more books in the vault, by path: { b64, saved }.
(window as any).openReader = async (b64: string, settings: any = {}, saved: any = null, others: Record<string, { b64: string; saved?: any }> = {}) => {
	const wrapper = document.getElementById("wrap")!;
	wrapper.innerHTML = "";
	document.body.classList.add("opc-mod-reader");
	const data = (b: string) => Uint8Array.from(atob(b), (c) => c.charCodeAt(0));
	const bytes = data(b64);
	const files = new Map<string, string>();
	if (saved) files.set("Book.pdf.highlights.json", JSON.stringify(saved));
	const writes: string[] = [];
	const bookFile = (path: string): any => Object.assign(new (TFileShim as any)(), { path, extension: "pdf", basename: path.replace(/\.pdf$/, ""), parent: { path: "" }, stat: { mtime: 0, size: 1 } });
	const file: any = bookFile("Book.pdf");
	const books = new Map<string, { file: any; bytes: Uint8Array }>([["Book.pdf", { file, bytes }]]);
	for (const [p, o] of Object.entries(others)) {
		books.set(p, { file: bookFile(p), bytes: data(o.b64) });
		if (o.saved) files.set(`${p}.highlights.json`, JSON.stringify(o.saved));
	}
	const vault: any = {
		readBinary: async (f: any) => (books.get(f.path)?.bytes ?? bytes).slice().buffer,
		getFiles: () => [...[...books.values()].map((b) => b.file), ...[...files.keys()].map((p) => Object.assign(new (TFileShim as any)(), { path: p }))],
		getAbstractFileByPath: (p: string) => books.get(p)?.file ?? (files.has(p) ? Object.assign(new (TFileShim as any)(), { path: p }) : null),
		read: async (f: any) => files.get(f.path) ?? "",
		cachedRead: async (f: any) => files.get(f.path) ?? "",
		create: async (p: string, text: string) => { files.set(p, text); writes.push(text); },
		modify: async (f: any, text: string) => { files.set(f.path, text); writes.push(text); },
	};
	const app: any = { vault, metadataCache: { fileToLinktext: (f: any) => f.path, getFirstLinkpathDest: (t: string) => books.get(t)?.file ?? null, resolvedLinks: {} }, workspace: (window as any).fakeWorkspace?.(vault) ?? { on: noop } };
	const rctx: any = new Proxy({ t, app, settings: { ...READER_DEFAULTS, ...settings }, events: { emit() {} }, updateSettings: async (p: any) => { const prev = { ...rctx.settings }; Object.assign(rctx.settings, p); view.settingsChanged(rctx.settings, prev); (window as any).outside?.settingsChanged(); } }, { get: (o: any, k: string) => (k in o ? o[k] : noop) });
	const host: any = { ctx: rctx, refs: { of: async () => new Map() }, openLibrary() {}, openReference() {}, books: new Books(app), notes: new BookNotes(app), openPlace: (b: any, sub: string) => (window as any).openedPlaces.push([b.path, sub]) };
	(window as any).openedPlaces = [];
	const dragged: any[] = [];
	(noteBlocksHost as any).drag = (texts: string[], _x: number, _y: number, _id: any, done: any, opts: any) => { dragged.push({ texts, opts }); (window as any).endDrag = done; if (!(window as any).dragHeld) done?.(null); };
	const view: any = new ReaderView({} as any, host);
	view.app = app;
	view.containerEl = wrapper;
	view.contentEl = wrapper.createDiv();
	view.contentEl.style.cssText = "position:relative;width:1200px;height:800px;display:flex;flex-direction:column";
	view.file = file;
	view.onload();
	await view.onLoadFile(file);
	// The saved windows over another view: the same books and settings.
	(window as any).openOutside = () => ((window as any).outside = new OutsideWindows({ ctx: rctx, books: host.books, openPlace: host.openPlace, readerInFront: () => false }));
	(window as any).outside?.destroy();
	(window as any).outside = null;
	Object.assign(window as any, { readerSettings: rctx.settings, reader: view, readerFiles: files, readerWrites: writes, dragged, viewTargets });
	return true;
};
import { TFile as TFileShim } from "obsidian";
import { BookNotes } from "../../../src/modules/reader/book-notes";
import { OutsideWindows } from "../../../src/modules/reader/outside";
import { readerWindowsHost } from "../../../src/modules/reader/api";
import { canvasModes } from "../../../src/core/canvas-modes";
import { inPanel, panelLeaves } from "../../../src/core/panel-leaf";
import { CanvasTracker } from "../../../src/core/canvas-tracker";
import { pagesHost } from "../../../src/modules/pages/api";
/** Tabs and panels as Obsidian has them, with a canvas (its viewport, page, one view "columns") and a note: enough to save and open a view. */
(window as any).withTabs = (files: string[]) => {
	const page = new WeakMap<object, string>();
	const columns = new Map<object, any>();
	pagesHost.api = { ...(pagesHost.api as any), current: (c: any) => page.get(c) ?? "", show: (c: any, p: string) => void page.set(c, p) };
	canvasModes.register({ id: "columns", rank: 1, state: (c) => columns.get(c) ?? null, open: (c, s) => void columns.set(c, { ...s }) });
	const listeners: Record<string, any[]> = {};
	(window as any).fakeWorkspace = (vault: any) => {
		const old = vault.getAbstractFileByPath;
		vault.getAbstractFileByPath = (p: string) => (files.includes(p) ? Object.assign(new (TFileShim as any)(), { path: p }) : old(p));
		const tabs: any[] = [];
		const leafIn = (parent: HTMLElement) => {
			const containerEl = parent.createDiv({ cls: "workspace-leaf" });
			containerEl.style.cssText = "flex:1 1 0;min-width:0;height:100%";
			const leaf: any = { containerEl, view: { getViewType: () => "empty", containerEl }, eph: {}, detach: () => { leaf.gone = true; containerEl.remove(); } };
			leaf.getViewState = () => ({ type: leaf.view.getViewType(), state: { ...leaf.state } });
			leaf.setViewState = async ({ type, state }: any, eph: any) => {
				if (leaf.broken) throw new Error("no such view");
				const file = vault.getAbstractFileByPath(state.file);
				Object.assign(leaf, { state, eph: eph ?? {} });
				containerEl.empty();
				const el = containerEl.createDiv({ cls: `fake-${type}`, text: state.file });
				el.style.cssText = "width:100%;height:100%;background:#335";
				const view: any = { getViewType: () => type, file, leaf, containerEl: el, getEphemeralState: () => ({ ...leaf.eph, focus: true }) };
				if (type === "canvas") {
					const c: any = { ...Object.fromEntries("requestPushHistory getData setData importData requestSave pushHistory applyHistory undo redo markDirty requestFrame setViewport".split(" ").map((k) => [k, () => {}])), readonly: false, selection: new Set(), data: {}, history: {}, edges: new Map(), view, wrapperEl: el, nodes: new Map(), tx: 0, ty: 0, tZoom: 0, x: 0, y: 0, zoom: 0, markViewportChanged() {} };
					view.canvas = c;
					// As the core does: the cards a moment later, then the whole board framed once.
					setTimeout(() => c.nodes.set("n", {}), 120);
					setTimeout(() => Object.assign(c, { tx: 5, ty: 5, tZoom: -3 }), 260);
				}
				leaf.view = view;
			};
			return leaf;
		};
		const ws: any = {
			activeLeaf: null, rootSplit: {}, on: (n: string, f: any) => ((listeners[n] ??= []).push(f), { n, f }), offref() {}, onLayoutReady: (f: any) => f(),
			trigger: (n: string) => listeners[n]?.forEach((f) => f()), getMostRecentLeaf: () => tabs[tabs.length - 1] ?? null, setActiveLeaf: (l: any) => (ws.activeLeaf = l),
			getLeavesOfType: (type: string) => tabs.filter((l) => l.view.getViewType() === type), iterateRootLeaves: (f: any) => tabs.forEach(f),
			createLeafInParent: (split: any) => { const l = leafIn(split.containerEl); l.broken = (window as any).leafBroken; return l; },
			getLeaf: () => { const l = leafIn(document.getElementById("wrap")!); tabs.push(l); return l; },
		};
		const seen: any[] = [];
		new CanvasTracker({ workspace: ws } as any, () => {}).subscribe((c) => { seen.push(c); return () => void seen.splice(seen.indexOf(c), 1); });
		Object.assign(window as any, { ws, tabs, seen, columns, pageOf: page, panelLeaves, inPanel });
		return ws;
	};
};
(window as any).readerWindowsHost = readerWindowsHost;

// Session 10: the grid (classic or zoom) on the fake board, with the presentation module's options.
import { embeddedSpot, TocView, type TocKind, type TocOptions } from "../../../src/modules/presentation/toc";
(window as any).openGrid = (kind: TocKind, spec: any[], edges: any[], arrangement: any, patch: Partial<TocOptions> = {}) => {
	const c = (window as any).setup(spec);
	for (const ed of edges) {
		const e: any = { id: ed.id, canvas: c, from: { node: c.nodes.get(ed.fromNode), side: "right", end: "none" }, to: { node: c.nodes.get(ed.toNode), side: "left", end: "arrow" }, color: "", label: "", lineGroupEl: document.createElement("div"), lineEndGroupEl: document.createElement("div"), getData() { return { ...ed, fromSide: "right", toSide: "left" }; }, setData() {} };
		c.edges.set(e.id, e);
	}
	(window as any).rootData = { tocLayouts: arrangement };
	const opts: TocOptions = { mode: "free", perRow: 3, cellWidth: 200, actualSize: false, fontSize: 0, group: { width: 2, line: "solid", radius: 12 }, palette: [], levels: [], frame: { background: "", border: "", borderWidth: 2, radius: 12, padding: 0, minWidth: 240 }, rememberView: false, openSize: 28, cascade: false, cascadeDir: "right", zoomGrid: { actualSize: true, groupLook: "frames", paint: "fill" }, ...patch };
	(window as any).gridOpts = opts;
	document.body.addClass("opc-mod-presentation");
	if (!ctx.inspect?.activeModules) ctx.inspect = { activeModules: () => [], isActive: () => false };
	const view = new TocView(ctx.app, ctx, c, () => (window as any).gridOpts, (p: any) => Object.assign((window as any).gridOpts, p), () => {}, { page: "", parent: "" }, kind);
	(window as any).grid = view;
	return view;
};

// Flash cards (session 13): the map's cards in decks.
import { FlashView, type FlashOptions } from "../../../src/modules/flashcards/view";
(window as any).openFlash = (spec: any[], edges: any[], patch: Partial<FlashOptions> = {}, start: string | null = null) => {
	const c = (window as any).setup(spec);
	for (const ed of edges) {
		const e: any = { id: ed.id, canvas: c, from: { node: c.nodes.get(ed.fromNode), side: "right", end: "none" }, to: { node: c.nodes.get(ed.toNode), side: "left", end: "arrow" }, color: "", label: "", lineGroupEl: document.createElement("div"), lineEndGroupEl: document.createElement("div"), getData() { return { ...ed, fromSide: "right", toSide: "left" }; }, setData() {} };
		c.edges.set(e.id, e);
	}
	const opts: FlashOptions = { grouping: "family", order: "outline", layout: "stack", keepColors: true, minDeck: 4, perColumn: 4, cover: "auto", onlyDue: false, together: false, map: true, mapNear: false, atEnd: "ask", ...patch };
	(window as any).flashOpts = opts;
	document.body.addClass("opc-mod-presentation", "opc-mod-flashcards");
	if (!ctx.inspect?.activeModules) ctx.inspect = { activeModules: () => [], isActive: () => false };
	c.selectOnly = (n: any) => (c.selection = new Set([n]));
	c.zoomToSelection = () => ((window as any).zoomedTo = [...c.selection][0]?.id);
	const view = new FlashView(ctx.app, ctx, c, () => (window as any).flashOpts, (p: any) => Object.assign((window as any).flashOpts, p), () => ((window as any).flashClosed = true), start);
	Object.assign(window as any, { flash: view, extra });
	return view;
};

// Grid pages (session 14): grids placed on sheets.
import { GridPagesView, type GridPagesOptions } from "../../../src/modules/grid-pages/view";
(window as any).openGridPages = (spec: any[], edges: any[], rootData: any = {}, start: string | null = null, patch: Partial<GridPagesOptions> = {}, whole = false) => {
	const c = (window as any).setup(spec);
	for (const ed of edges) {
		const e: any = { id: ed.id, canvas: c, from: { node: c.nodes.get(ed.fromNode), side: "right", end: "none" }, to: { node: c.nodes.get(ed.toNode), side: "left", end: "arrow" }, color: "", label: "", lineGroupEl: document.createElement("div"), lineEndGroupEl: document.createElement("div"), getData() { return { ...ed, fromSide: "right", toSide: "left" }; }, setData() {} };
		c.edges.set(e.id, e);
	}
	(window as any).rootData = rootData;
	document.body.addClass("opc-mod-presentation", "opc-mod-grid-pages");
	if (!ctx.inspect?.activeModules) ctx.inspect = { activeModules: () => [], isActive: () => false };
	const opts: GridPagesOptions = readGridPages({ border: 2, ...patch });
	const view = new GridPagesView(ctx.app, ctx, c, () => opts, () => ((window as any).gpClosed = true), start, (p) => void Object.assign(opts, p), whole);
	if (!(window as any).gp)
		for (const ev of ["node-extra-change", "node-added", "node-removed", "node-moved"])
			ctx.on(ev, (n: any) => {
				const x = extra.get(n.id);
				if (x?.kind === "ink") (window as any).gp.inkChanged(x.anchor, !!x.page?.startsWith("~"));
			});
	(window as any).gp = view;
	return view;
};

// 3D view (session 15): the map's cards in space.
import { SpaceView } from "../../../src/modules/space-3d/view";
(window as any).spaceHost = spaceHost;
(window as any).openSpace = (spec: any[], edges: any[], start: string | null = null, patch: Partial<SpaceOptions> = {}) => {
	const c = (window as any).setup(spec);
	for (const ed of edges) {
		const e: any = { id: ed.id, canvas: c, from: { node: c.nodes.get(ed.fromNode), side: "right", end: "none" }, to: { node: c.nodes.get(ed.toNode), side: "left", end: "arrow" }, color: "", label: "", lineGroupEl: document.createElement("div"), lineEndGroupEl: document.createElement("div"), getData() { return { ...ed, fromSide: "right", toSide: "left" }; }, setData() {} };
		c.edges.set(e.id, e);
	}
	c.selectOnly = (n: any) => (c.selection = new Set([n]));
	c.zoomToSelection = () => ((window as any).zoomedTo = [...c.selection][0]?.id);
	document.body.addClass("opc-mod-presentation", "opc-mod-space-3d");
	if (!ctx.inspect?.activeModules) ctx.inspect = { activeModules: () => [], isActive: () => false };
	const opts: SpaceOptions = { ...SPACE_DEFAULTS, ...patch };
	(window as any).spaceOpts = opts;
	const view = new SpaceView(ctx.app, ctx, c, () => opts, (p) => Object.assign(opts, p), () => ((window as any).spaceClosed = true), start, (m, f) => ((window as any).went = [m, f]));
	(window as any).space = view;
	return view;
};

// Rooms (session 16): the 3D view's second way.
import { SPACE_DEFAULTS, type SpaceOptions } from "../../../src/modules/space-3d/options";
import { RoomsView } from "../../../src/modules/space-3d/rooms-view";
(window as any).openRooms = (spec: any[], edges: any[], rootData: any = {}, start: string | null = null) => {
	const c = (window as any).setup(spec);
	for (const ed of edges) {
		const e: any = { id: ed.id, canvas: c, from: { node: c.nodes.get(ed.fromNode), side: "right", end: "none" }, to: { node: c.nodes.get(ed.toNode), side: "left", end: "arrow" }, color: "", label: "", lineGroupEl: document.createElement("div"), lineEndGroupEl: document.createElement("div"), getData() { return { ...ed, fromSide: "right", toSide: "left" }; }, setData() {} };
		c.edges.set(e.id, e);
	}
	(window as any).rootData = rootData;
	c.selectOnly = (n: any) => (c.selection = new Set([n]));
	c.zoomToSelection = () => ((window as any).zoomedTo = [...c.selection][0]?.id);
	document.body.addClass("opc-mod-presentation", "opc-mod-space-3d");
	if (!ctx.inspect?.activeModules) ctx.inspect = { activeModules: () => [], isActive: () => false };
	const opts: SpaceOptions = { ...SPACE_DEFAULTS, mode: "rooms" };
	const view = (((window as any).roomsOpts = opts), new RoomsView(ctx.app, ctx, c, () => opts, (p: any) => Object.assign(opts, p), () => ((window as any).roomsClosed = true), (m, f) => (((window as any).went = [m, f]), m === "map" && ((window as any).toMap = f ?? "none")), start));
	(window as any).rooms = view;
	return view;
};

// The marks of a note on what is rendered elsewhere, and the flash cards' cover.
import { dressMarks, placeMarks } from "../../../src/modules/super-markdown/word-marks";
import { cover } from "../../../src/modules/flashcards/cloze";
Object.assign(window as any, { wordMarks: { dressMarks, placeMarks, cover } });

// How a card is read and painted for the 3D blocks.
import { paintSheet, readSheet } from "../../../src/modules/space-3d/sheet";
Object.assign(window as any, { sheets: { readSheet, paintSheet } });

// The views' bars: folded to the side and customized (the bar-buttons module, with its settings in memory).
import { barButtonsHost } from "../../../src/modules/bar-buttons/api";
import { sanitizeBarSettings } from "../../../src/modules/bar-buttons/logic";
import { ViewBars } from "../../../src/modules/bar-buttons/view-bar";
(window as any).withBars = (settings: any = {}) => {
	document.body.classList.add("opc-mod-bar-buttons");
	const own: any = { t, app: ctx.app, settings: sanitizeBarSettings(settings), updateSettings: async (p: any) => { Object.assign(own.settings, p); bars.refresh(); } };
	const bars = new ViewBars(own);
	barButtonsHost.viewBar = (el, id, o) => bars.mount(el, id, o);
	(window as any).barSettings = own.settings;
};
(globalThis as any).createSpan ??= (o: any) => document.createElement("div").createSpan(o);

// The whole bar-buttons module on a board with its two bars (as Obsidian has them).
import { barButtonsModule } from "../../../src/modules/bar-buttons";
import { mountWindowsButton } from "../../../src/modules/reader/board-button";
(window as any).mountWindowsButton = mountWindowsButton;
(window as any).enableBars = (settings: any = {}) => {
	const wrap = canvas.wrapperEl as HTMLElement;
	canvas.cardMenuEl = wrap.createDiv({ cls: "canvas-card-menu" });
	canvas.canvasControlsEl = wrap.createDiv({ cls: "canvas-controls" });
	for (const k of ["file", "note"]) canvas.cardMenuEl.createDiv({ cls: "canvas-card-menu-button", attr: { "aria-label": k } });
	for (const k of ["zoom", "undo"]) canvas.canvasControlsEl.createDiv({ cls: "canvas-control-group" }).createDiv({ cls: "canvas-control-item", attr: { "aria-label": k } });
	const own: any = new Proxy({ t, app: ctx.app, settings: sanitizeBarSettings(settings), updateSettings: async (p: any) => { Object.assign(own.settings, p); }, menus: { setScope() {}, onShow: () => () => {} }, onCanvas: (f: any) => f(canvas), canvases: () => [canvas] }, { get: (o: any, k: string) => (k in o ? o[k] : noop) });
	void barButtonsModule.enable(own);
	document.body.classList.add("opc-mod-bar-buttons");
};

// Every view of a canvas as its real module opens it, and what view memory keeps of them (session 2 of the 29 Dec plan).
import { canvasModes } from "../../../src/core/canvas-modes";
import { viewMemory } from "../../../src/core/view-memory";
import { infiniteMapModule } from "../../../src/modules/infinite-map/index";
import { infinitePaperModule } from "../../../src/modules/infinite-paper/index";
import { space3dModule } from "../../../src/modules/space-3d/index";
import { flashcardsModule } from "../../../src/modules/flashcards/index";
import { gridPagesModule } from "../../../src/modules/grid-pages/index";
import { presentationModule } from "../../../src/modules/presentation/index";
import { viewMemoryModule } from "../../../src/modules/view-memory/index";
(window as any).enableModes = (path = "Map.canvas") => {
	const store = ((window as any).kept ??= new Map<string, any>());
	const app = withDeep({
		vault: withDeep({ getName: () => "v", on: noop }),
		workspace: withDeep({ on: noop, getLeavesOfType: () => [], trigger() {} }),
		loadLocalStorage: (k: string) => store.get(k) ?? null,
		saveLocalStorage: (k: string, v: any) => (v === null ? store.delete(k) : store.set(k, JSON.parse(JSON.stringify(v)))),
	});
	canvas.setReadonly ??= (v: boolean) => void (canvas.readonly = v);
	canvas.view ??= {};
	canvas.view.file = { path };
	document.body.classList.add("opc-mod-presentation", "opc-mod-flashcards", "opc-mod-grid-pages", "opc-mod-space-3d", "opc-mod-infinite-map");
	if (!ctx.inspect?.activeModules) ctx.inspect = { activeModules: () => [], isActive: () => false };
	const extras: any = { register: noop, registerEvent: noop, registerInterval: noop, registerDomEvent: noop, addCommand: noop, onSettingsChange: noop, decorateNodes: noop, patch: noop, onCanvas: (f: any) => void f(canvas), canvases: () => [canvas], menus: withDeep({}) };
	for (const m of [viewMemoryModule, infinitePaperModule, infiniteMapModule, space3dModule, flashcardsModule, gridPagesModule, presentationModule] as any[]) {
		const heard: any[] = [];
		const own: any = new Proxy({ ...extras, app, moduleId: m.id, settings: structuredClone(m.defaultSettings), onSettingsChange: (f: any) => void heard.push(f), updateSettings: async (p: any) => { const prev = { ...own.settings }; Object.assign(own.settings, p); for (const f of heard) f(own.settings, prev); } }, { get: (o: any, k: string) => (k in o ? o[k] : ctx[k]) });
		(((window as any).moduleSettings ??= {}) as any)[m.id] = own;
		m.enable(own);
	}
	Object.assign(window as any, { canvasModes, viewMemory, readModes: () => canvasModes.read(canvas), openModes: (kept: any) => canvasModes.open(canvas, kept) });
};

// Arrows between views (31 Dec): the real module over the open board or view, with a second map of plain cards on the right.
import { linkArrowsModule } from "../../../src/modules/link-arrows";
import { endAt } from "../../../src/modules/link-arrows/ends";
import { linkArrowsHost } from "../../../src/core/arrow-ends";
(window as any).noteBlocksHost = noteBlocksHost;
(window as any).linkArrowsHost = linkArrowsHost;
(window as any).openArrows = (spec: any[] = [], links: [string, string][] = []) => {
	document.getElementById("other-map")?.remove();
	const first = canvas;
	first.view = { file: Object.assign(new (TFileShim as any)(), { path: "One.canvas", basename: "One" }) };
	const wrapperEl = document.body.createDiv({ attr: { id: "other-map" }, cls: "canvas-wrapper" });
	wrapperEl.style.cssText = "position:fixed;right:0;top:0;width:360px;height:500px;background:#223;z-index:50";
	const second: any = { ...first, wrapperEl, nodes: new Map(), edges: new Map(), view: { file: Object.assign(new (TFileShim as any)(), { path: "Two.canvas", basename: "Two" }) } };
	for (const s of spec) {
		const nodeEl = wrapperEl.createDiv({ cls: "canvas-node", text: s.text ?? "" });
		nodeEl.style.cssText = `position:absolute;left:${s.x}px;top:${s.y}px;width:${s.width}px;height:${s.height}px;background:#446`;
		const n: any = { ...s, color: s.color ?? "", canvas: second, nodeEl, getData: () => ({ id: s.id, type: s.type ?? "text", text: n.text, x: n.x, y: n.y, width: n.width, height: n.height, ...(extra.get(s.id) ? { "x-opc": extra.get(s.id) } : {}) }), setData: (d: any) => void Object.assign(n, d) };
		if (s["x-opc"]) extra.set(s.id, s["x-opc"]);
		second.nodes.set(s.id, n);
	}
	links.forEach(([a, b], i) => second.edges.set(`o${i}`, { id: `o${i}`, from: { node: second.nodes.get(a) }, to: { node: second.nodes.get(b) }, getData: () => ({ id: `o${i}`, fromNode: a, toNode: b, fromSide: "right", toSide: "left" }), setData() {} }));
	// New cards are joined to their mother, as the real module does.
	(noteBlocksHost as any).place = (c: any, item: any, at: any, pos: any) => {
		const made: any[] = [];
		const walk = (it: any, mother: any) => {
			const n = addNode({ id: `k${++madeN}`, text: it.text, x: pos.x, y: pos.y + made.length * 80, width: 120, height: 60 });
			n.resize = (r: any) => Object.assign(n, r);
			made.push(n);
			if (mother) c.importData({ nodes: [], edges: [{ id: `ek${madeN}`, fromNode: mother.id, fromSide: "right", toNode: n.id, toSide: "left" }] });
			it.children?.forEach((k: any) => walk(k, n));
		};
		walk(item, at?.node ?? null);
		return made;
	};
	const actx: any = new Proxy({ ...ctx, settings: {}, moduleId: "link-arrows", app: { ...ctx.app, metadataCache: { fileToLinktext: (f: any) => f.path } }, canvases: () => [second, first], onCanvas: (f: any) => f(first), register: (f: any) => void offs.push(f) }, { get: (o: any, k: string) => (k in o ? o[k] : noop) });
	const offs: any[] = [];
	(window as any).closeArrows?.();
	(window as any).closeArrows = () => { offs.forEach((f) => f()); (window as any).closeArrows = null; };
	linkArrowsModule.enable(actx);
	Object.assign(window as any, { second, first, linkArrowsHost, arrowEnd: (x: number, y: number) => { const e = endAt(actx, x, y); return e ? (e.kind === "card" ? `${e.canvas === second ? "two" : "one"} ${e.spot.id}` : `place ${e.spot.key}`) : null; } });
};

// Cards dragged between two maps (31 Dec 19:46): the other map is a board of its own, new cards are made by the real module.
import { cardCarryHost } from "../../../src/core/card-carry";
import { fitMenu } from "../../../src/ui/menu-fit";
import { carryModeHost } from "../../../src/core/carry-modes";
import { noteBlocksModule } from "../../../src/modules/note-blocks";
(window as any).fitMenu = fitMenu;
(window as any).openCarry = (spec: any[] = [], links: [string, string][] = []) => {
	(window as any).openArrows(spec, links);
	const { second, first } = window as any;
	(window as any).canvasRef = first;
	const add = (d: any) => {
		const nodeEl = second.wrapperEl.createDiv({ cls: "canvas-node", text: d.text ?? "" });
		nodeEl.style.cssText = `position:absolute;left:${d.x}px;top:${d.y}px;width:${d.width}px;height:${d.height}px;background:#446`;
		const n: any = { ...d, color: d.color ?? "", canvas: second, nodeEl, getData: () => ({ id: n.id, type: n.type ?? "text", text: n.text, x: n.x, y: n.y, width: n.width, height: n.height, color: n.color, ...(extra.get(n.id) ? { "x-opc": extra.get(n.id) } : {}) }), setData: (v: any) => Object.assign(n, v), setColor: (v: string) => (n.color = v), moveTo: (v: any) => Object.assign(n, v), moveAndResize: (v: any) => Object.assign(n, v), resize: (v: any) => Object.assign(n, v) };
		if (d["x-opc"]) extra.set(d.id, d["x-opc"]);
		second.nodes.set(n.id, n);
		return n;
	};
	let made = 0;
	const at = (e: any) => { const r = second.wrapperEl.getBoundingClientRect(); return { x: (e.clientX ?? e.x) - r.left, y: (e.clientY ?? e.y) - r.top }; };
	Object.assign(second, {
		selection: new Set(),
		createTextNode: (o: any) => add({ id: `s${++made}`, text: o.text, x: o.pos.x, y: o.pos.y, width: o.size.width, height: o.size.height }),
		importData(d: any) {
			for (const n of d.nodes) add(n);
			for (const e of d.edges ?? []) { const x: any = { id: e.id, label: e.label, from: { node: second.nodes.get(e.fromNode), side: e.fromSide }, to: { node: second.nodes.get(e.toNode), side: e.toSide }, getData: () => ({ id: e.id, fromNode: e.fromNode, toNode: e.toNode, label: x.label }), setData: (v: any) => (x.label = v.label) }; second.edges.set(e.id, x); }
			return new Set();
		},
		removeEdge: (e: any) => second.edges.delete(e.id),
		removeNode: (n: any) => { second.nodes.delete(n.id); n.nodeEl.remove(); for (const e of [...second.edges.values()] as any[]) if (e.from.node === n || e.to.node === n) second.edges.delete(e.id); },
		posFromClient: at, posFromEvt: at,
	});
	// Both keep a history of their own, a step per change, as the app's maps do.
	let inside = 0;
	const push = (c: any) => { const d = JSON.parse(JSON.stringify(c.getData())); if (JSON.stringify(d) === JSON.stringify(c.history.data[c.history.current])) return; c.history.data.splice(c.history.current + 1); c.history.data.push(d); c.history.current = c.history.data.length - 1; };
	const restore = (c: any, way: number) => {
		const d = c.history.data[c.history.current + way];
		if (!d) return;
		c.history.current += way;
		for (const n of [...c.nodes.values()]) if (!d.nodes.some((x: any) => x.id === n.id)) c.removeNode(n);
		const nodes = d.nodes.filter((x: any) => !c.nodes.has(x.id));
		for (const e of [...c.edges.values()] as any[]) if (!d.edges.some((x: any) => x.id === e.id)) c.edges.delete(e.id);
		c.importData({ nodes: structuredClone(nodes), edges: d.edges.filter((x: any) => !c.edges.has(x.id)) });
		emit("history-apply", c, way < 0 ? "undo" : "redo");
	};
	second.getData = () => ({ nodes: [...second.nodes.values()].map((n: any) => n.getData()), edges: [...second.edges.values()].map((e: any) => e.getData()) });
	for (const c of [first, second]) {
		c.history = { data: [], current: -1 };
		push(c);
		Object.assign(c, { requestPushHistory: Object.assign(() => {}, { run: () => push(c), cancel: () => {} }), undo: () => restore(c, -1), redo: () => restore(c, 1) });
	}
	ctx.history.transaction = (c: any, f: any) => { inside++; try { return f(); } finally { if (!--inside && c?.history?.data) push(c); } };
	const offs: any[] = [];
	const deep: any = new Proxy({}, { get: (_o, k) => (k === "getLeavesOfType" ? () => [] : noop) });
	const nctx: any = new Proxy({ ...ctx, settings: { ...(noteBlocksModule as any).defaultSettings, follow: "none" }, moduleId: "note-blocks", app: { ...ctx.app, workspace: deep }, canvases: () => [second, first], onCanvas: noop, addStatusBarItem: () => Object.assign(document.createElement("div"), { onClickEvent() {} }), register: (f: any) => void offs.push(f) }, { get: (o: any, k: string) => (k in o ? o[k] : noop) });
	document.body.addClass("opc-mod-note-blocks", "opc-mod-link-arrows");
	noteBlocksModule.enable(nctx);
	const close = (window as any).closeArrows;
	(window as any).closeCarry = () => { close?.(); offs.forEach((f) => f()); };
	second.wrapperEl.style.zIndex = "5000";
	// The map and the grid, as their modules register them.
	const open = (x: number, y: number) => {
		for (const v of [(window as any).imap, (window as any).grid]) if (v?.el.isConnected) { const s = v.spotAt(x, y); if (s) return s; }
		return embeddedSpot(x, y);
	};
	(HTMLElement.prototype as any).isShown ??= function (this: HTMLElement) { return this.isConnected && this.offsetParent !== null; };
	viewTargets.add(open);
	offs.push(() => viewTargets.delete(open));
	Object.assign(window as any, { cardCarryHost, carryModeHost, noteBlocksHost });
};
