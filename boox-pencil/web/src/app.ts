/**
 * The app: the list of sheets, one sheet open in the plugin's Infinite paper, and the exchange with
 * the notes of Obsidian. Everything on the sheet is the plugin's own code (see README).
 */
import "./dom";
import { CanvasHooks } from "../../../src/core/canvas-hooks";
import { trackCanvasRects } from "../../../src/core/canvas-rect";
import { CanvasTracker } from "../../../src/core/canvas-tracker";
import { CanvasUi } from "../../../src/core/canvas-ui";
import { PublicEvents } from "../../../src/core/events";
import { createHistoryApi } from "../../../src/core/history";
import { MenuKinds } from "../../../src/core/menu-kinds";
import type { AnyModule } from "../../../src/core/module";
import { ModuleManager } from "../../../src/core/module-manager";
import { Patcher } from "../../../src/core/patcher";
import { ShortcutStore } from "../../../src/core/shortcuts/store";
import { createCanvasDataApi } from "../../../src/data/access";
import { createTranslator } from "../../../src/i18n";
import type { CanvasLike } from "../../../src/internals/types";
import { inkHost } from "../../../src/modules/drawing/api";
import { drawingModule } from "../../../src/modules/drawing";
import type { DrawingSettings } from "../../../src/modules/drawing/toolbar";
import { edgeRoutingModule } from "../../../src/modules/edge-routing";
import { layersModule } from "../../../src/modules/layers/index";
import { infinitePaperModule } from "../../../src/modules/infinite-paper";
import { infinitePaperHost } from "../../../src/modules/infinite-paper/api";
import { lassoModule } from "../../../src/modules/lasso";
import { nodeBordersModule } from "../../../src/modules/node-borders";
import { noteGraphModule } from "../../../src/modules/note-graph";
import { noteGraphHost } from "../../../src/modules/note-graph/api";
import { inkWordsModule } from "../../../src/modules/ink-words";
import { inkWordsHost } from "../../../src/modules/ink-words/api";
import { countTags } from "../../../src/modules/ink-words/tags";
import { cleanFolder, NameModal } from "../../../src/modules/infinite-paper/marks";
import { inkRead, makeReader, type NativeReader } from "./ink-reader";
import { libraryHost } from "../../../src/modules/reader/api";
import { STUDY_VIEW } from "../../../src/modules/reader/study-view";
import { readerModule } from "../../../src/modules/reader";
import { renameLinks } from "../../../src/modules/note-graph/logic";
import { pagesModule } from "../../../src/modules/pages";
import { showFirstPage } from "../../../src/modules/infinite-paper/boox-import";
import { booxCanvas, readBooxNotes } from "../../../src/modules/infinite-paper/boox-note";
import { randomId } from "../../../src/modules/shared";
import { paperModule } from "../../../src/modules/paper";
import { sanitizeSettings } from "../../../src/settings/settings";
import { BoardView } from "./board";
import { type AppFile, FILE_URL, files, native, SOUNDS } from "./files";
import { showSheet, startInkBridge, watchSurfaces, type NativeInk } from "./ink-bridge";
import { setPencilLook } from "./onyx-pencil";
import { slowScreen } from "../../../src/modules/infinite-paper/api";
import { App, arrayBufferToBase64, Menu, Modal, Notice, over, Plugin, setIcon, WorkspaceLeaf } from "./obsidian";
import { SidePanel } from "./side";
import { openGuide } from "./guide";
import { say } from "./texts";

const SETTINGS = "settings.json";
const MODULES = [drawingModule, paperModule, pagesModule, lassoModule, nodeBordersModule, edgeRoutingModule, infinitePaperModule, layersModule, noteGraphModule, inkWordsModule, readerModule] as unknown as AnyModule[];

const app = new App();
const obsidianApp = app as unknown as import("obsidian").App;
const plugin = new Plugin(app);
const root = document.body.createDiv({ cls: "app-root" });
const homeEl = root.createDiv({ cls: "app-home" });
/** The sheet, and beside it or under it the panel with a book or another sheet. */
const work = root.createDiv({ cls: "app-work" });
const sheetEl = work.createDiv({ cls: "app-sheet" });
const bar = sheetEl.createDiv({ cls: "app-bar" });
const leaf = new WorkspaceLeaf(app, sheetEl.createDiv({ cls: "app-leaf" }));
let view: BoardView;
const side = new SidePanel(app, work, {
	say,
	sheet: () => (document.body.hasClass("is-sheet") ? view.file : null),
	closed: () => {
		if (!view.file) drawHome();
	},
	library: () => plugin.runCommand("reader:library"),
});

// ---- the plugin's modules

async function startModules(): Promise<ModuleManager> {
	const raw = (() => {
		try {
			return JSON.parse(native.read(SETTINGS) || "{}") as unknown;
		} catch {
			return {};
		}
	})();
	const settings = sanitizeSettings(raw);
	for (const def of MODULES) settings.modules[def.id] = { enabled: true, settings: settings.modules[def.id]?.settings ?? {} };
	// The app is the paper: every note opens in it.
	const paper = settings.modules["infinite-paper"]!.settings;
	paper.openAll = true;
	// Every book opens in the reader: there is nothing else for it here.
	settings.modules.reader!.settings.pdfDefault = true;
	// Nothing lies behind the paper here, and the schema's tools are for cards: their buttons wait in "Customize".
	paper.barPlace ??= { pin: "off", close: "off", schema: "off" };
	const translate = createTranslator("en");
	const saveSettings = () => {
		native.write(SETTINGS, JSON.stringify(settings));
		return Promise.resolve();
	};
	const patcher = new Patcher();
	const history = createHistoryApi();
	const tracker = new CanvasTracker(obsidianApp, (problems) => console.error("board", problems));
	trackCanvasRects(tracker);
	const hooks = new CanvasHooks(patcher, tracker);
	const shortcuts = new ShortcutStore(() => settings.shortcuts, saveSettings, false);
	const ui = new CanvasUi(hooks, tracker, shortcuts);
	const menus = new MenuKinds();
	const data = createCanvasDataApi(
		history,
		() => new Notice(say("failOpen")),
		(change) => {
			if ("node" in change) hooks.emit("node-extra-change", change.node);
			else if ("edge" in change) hooks.emit("edge-extra-change", change.edge);
			else hooks.emit("root-extra-change", change.root);
		},
	);
	const modules = new ModuleManager(
		{
			app: obsidianApp,
			plugin: plugin as unknown as import("obsidian").Plugin,
			patcher,
			tracker,
			hooks,
			ui,
			data,
			history,
			events: new PublicEvents(obsidianApp.workspace),
			settings,
			shortcuts,
			menus,
			openShortcuts: () => {},
			t: () => translate,
			saveSettings,
		},
		MODULES,
	);
	await modules.startAll();
	return modules;
}

// ---- a sheet

function openSheet(file: AppFile): boolean {
	// Shown first: the sheet is fitted to the size it has on screen.
	document.body.addClass("is-sheet");
	view.canvas.onResize();
	try {
		view.openFile(file);
	} catch (e) {
		console.error(e);
		new Notice(say("failOpen"));
		view.file = null;
		document.body.removeClass("is-sheet");
		return false;
	}
	if (!tabs.includes(file)) tabs.push(file);
	keepTabs();
	drawBar();
	app.workspace.trigger("file-open", file);
	app.workspace.trigger("layout-change");
	takePen(view);
	return true;
}

/** The app is for writing: the pen is ready, and fingers move the sheet. */
function takePen(board: BoardView): void {
	const { file, contentEl } = board;
	window.setTimeout(() => {
		if (board.file === file && !contentEl.querySelector(".opc-ink-toolbar")) contentEl.querySelector<HTMLElement>(".opc-card-drawing")?.click();
	}, 150);
}

/** The sheets a link or the graph left behind: the arrow goes back to them, last one first. */
let trail: AppFile[] = [];

/** The sheets kept open, in the order of their tabs over the sheet (as Obsidian's tabs); kept for the next time. */
let tabs: AppFile[] = [];
const TABS = "sheet-tabs";
function keepTabs(): void {
	const there = files.all();
	tabs = tabs.filter((f) => there.includes(f));
	app.saveLocalStorage(TABS, tabs.map((f) => f.path));
}
function readTabs(): void {
	const kept = app.loadLocalStorage(TABS);
	tabs = (Array.isArray(kept) ? kept : []).map((p) => files.all().find((f) => f.path === p)).filter((f): f is AppFile => !!f);
}

/** To the sheet of another tab: the arrow leads to the list again. */
function toTab(file: AppFile): void {
	if (view.file === file) return;
	trail = [];
	if (view.file) leaveSheet();
	openSheet(file);
}

/** Closes a tab; its sheet is saved. The one beside it is shown, or the list after the last. */
function closeTab(file: AppFile): void {
	const at = tabs.indexOf(file);
	tabs = tabs.filter((f) => f !== file);
	trail = trail.filter((f) => f !== file);
	keepTabs();
	if (view.file !== file) return drawBar();
	const next = tabs[Math.min(at, tabs.length - 1)];
	if (next) toTab(next);
	else goHome();
}

/** Another sheet in a tab of its own: a new one, or one there is. */
function moreTabs(el: HTMLElement): void {
	const menu = new Menu();
	menu.addItem((i) => i.setTitle(say("new")).setIcon("file-plus-2").onClick(() => {
		const was = view.file;
		const file = newSheet(was?.folder ?? "");
		toTab(file);
	}));
	if (tabs.length > 1)
		menu.addItem((i) => i.setTitle(say("closeOthers")).setIcon("x").onClick(() => {
			tabs = tabs.filter((f) => f === view.file);
			trail = [];
			keepTabs();
			drawBar();
		}));
	menu.addSeparator();
	const rest = files.all().filter((f) => !tabs.includes(f)).sort((a, b) => (files.info(b).changed ?? 0) - (files.info(a).changed ?? 0));
	for (const f of rest.slice(0, 12)) menu.addItem((i) => i.setTitle(f.folder ? `${f.basename} · ${f.folder}` : f.basename).setIcon("file").onClick(() => toTab(f)));
	const r = el.getBoundingClientRect();
	menu.showAtPosition({ x: r.left, y: r.bottom + 4 });
}

const newSheet = (folder: string) => files.create(say("sheet"), JSON.stringify({ nodes: [], edges: [], "x-opc": { v: 1, paperView: true } }), folder);

/** From a sheet to another one (a link, the graph). */
function goTo(file: AppFile): void {
	const was = view.file;
	if (was === file) return;
	if (was) {
		leaveSheet();
		trail.push(was);
	}
	openSheet(file);
}

/** Every sheet on screen is written now. */
function saveAll(): void {
	for (const v of BoardView.open) void v.save();
}

/** Saves and leaves the sheet; its new handwriting is read then, when the settings say so. */
function leaveSheet(): void {
	const path = view.file?.path;
	view.leave();
	if (path) inkWordsHost.api?.closed(path);
}

function goBack(): void {
	const last = trail.pop();
	if (!last || !files.all().includes(last)) return goHome();
	leaveSheet();
	openSheet(last);
}

function goHome(): void {
	trail = [];
	leaveSheet();
	side.close();
	app.workspace.closeDrawer();
	document.body.removeClass("is-sheet");
	drawHome();
}

const button = (parent: HTMLElement, icon: string, label: string, act: (el: HTMLElement) => void, text = ""): HTMLElement => {
	const el = parent.createEl("button", { cls: text ? "app-button" : "clickable-icon app-icon", attr: { "aria-label": label } });
	setIcon(el.createSpan(), icon);
	if (text) el.createSpan({ text });
	el.addEventListener("click", () => act(el));
	return el;
};

function drawBar(): void {
	bar.empty();
	const file = view.file;
	if (!file) return;
	button(bar, "arrow-left", trail.length ? say("backTo", { name: trail[trail.length - 1]!.basename }) : say("back"), goBack);
	const strip = bar.createDiv({ cls: "app-tabs", attr: { role: "tablist" } });
	for (const f of tabs) {
		const here = f === file;
		const tab = strip.createDiv({ cls: "app-tab" });
		tab.toggleClass("is-here", here);
		const name = tab.createEl("button", { cls: here ? "app-tab-name app-name" : "app-tab-name", text: f.basename, attr: { role: "tab", "aria-selected": String(here) } });
		name.addEventListener("click", () => toTab(f));
		if (here && tabs.length > 1) button(tab, "x", say("closeTab"), () => closeTab(f));
		if (here) window.setTimeout(() => tab.scrollIntoView({ block: "nearest", inline: "nearest" }), 0);
	}
	button(bar, "plus", say("moreTabs"), moreTabs);
	button(bar, "panel-right", say("beside"), () => (side.shown ? side.close() : side.choose()));
	button(bar, "send", say("send"), (el) => exchangeMenu(file, el));
}

// While a recording goes on the screen must stay on; the web view has no wake lock of its own.
const awake = (on: boolean) => (native as unknown as { awake?(on: boolean): void }).awake?.(on);
Object.defineProperty(navigator, "wakeLock", {
	configurable: true,
	value: {
		request: () => {
			awake(true);
			return Promise.resolve({ release: () => Promise.resolve(awake(false)) });
		},
	},
});

// ---- the list

/** The folder of sheets shown, and the tag they are chosen by. */
let homeDir = "";
let homeTag = "";
/** The books' own shelves are in the library. */
const LIBRARY = "Library";
const sheetFolders = () => {
	const out = new Set<string>();
	for (const f of files.all()) for (let p = f.folder; p; p = p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "") out.add(p);
	for (const f of files.folders()) if (f && f !== LIBRARY && f !== SOUNDS && !f.startsWith(`${LIBRARY}/`)) out.add(f);
	return [...out].sort((a, b) => a.localeCompare(b));
};

function newFolder(): void {
	new NameModal(app as never, say("newFolder"), say("folderName"), "", say("save"), (name) => {
		const path = cleanFolder(homeDir ? `${homeDir}/${name}` : name);
		if (!cleanFolder(name)) return;
		files.shelve(path);
		homeDir = path;
		drawHome();
	}).open();
}

/** Puts a sheet into a folder: one there is, or a new one. */
function moveTo(file: AppFile, el: HTMLElement): void {
	const menu = new Menu();
	const go = (folder: string) => {
		files.move(file, folder ? `${folder}/${file.name}` : file.name);
		drawHome();
	};
	if (file.folder) menu.addItem((i) => i.setTitle(say("noFolder")).setIcon("home").onClick(() => go("")));
	for (const f of sheetFolders()) if (f !== file.folder) menu.addItem((i) => i.setTitle(f).setIcon("folder").onClick(() => go(f)));
	menu.addItem((i) => i.setTitle(say("newFolder")).setIcon("folder-plus").onClick(() =>
		new NameModal(app as never, say("newFolder"), say("folderName"), "", say("save"), (name) => cleanFolder(name) && go(cleanFolder(name))).open(),
	));
	const r = el.getBoundingClientRect();
	menu.showAtPosition({ x: r.left, y: r.bottom + 4 });
}

/** Another name for a folder, or its sheets put back one step up and the folder gone. */
function folderMenu(path: string, el: HTMLElement): void {
	const menu = new Menu();
	const up = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
	menu.addItem((i) => i.setTitle(say("rename")).setIcon("pencil").onClick(() =>
		new NameModal(app as never, say("rename"), say("folderName"), path.slice(up ? up.length + 1 : 0), say("save"), (name) => {
			const to = cleanFolder(up ? `${up}/${name}` : name);
			if (!cleanFolder(name) || to === path) return;
			files.move(files.folder(path)!, to);
			drawHome();
		}).open(),
	));
	menu.addItem((i) => i.setTitle(say("dissolve")).setIcon("folder-minus").onClick(() => {
		files.dissolve(path);
		drawHome();
	}));
	const r = el.getBoundingClientRect();
	menu.showAtPosition({ x: r.left, y: r.bottom + 4 });
}

function drawHome(): void {
	homeEl.empty();
	homeEl.createEl("h1", { text: say("title") });
	const row = homeEl.createDiv({ cls: "app-actions" });
	button(row, "file-plus-2", say("new"), () => openSheet(newSheet(homeDir)), say("new")).addClass("mod-cta");
	button(row, "folder-open", say("open"), () => native.pick(), say("open"));
	button(row, "notebook-pen", say("boox"), () => native.pickBooks("note"), say("boox"));
	button(row, "text-search", say("search"), () => inkWordsHost.api?.search(), say("search"));
	button(row, "waypoints", say("graph"), () => noteGraphHost.api?.open(), say("graph"));
	button(row, "library", say("books"), () => side.openLibrary(), say("books"));
	button(row, "folder-plus", say("newFolder"), newFolder, say("newFolder"));
	button(row, "circle-help", say("guide"), () => openGuide(app), say("guide"));
	const every = files.all();
	const folders = sheetFolders();
	if (homeDir && !folders.includes(homeDir)) homeDir = "";
	const tags = countTags(every.map((f) => ({ tags: [{ tags: files.info(f).tags ?? [] }] })));
	if (homeTag && !tags.some(([t]) => t === homeTag)) homeTag = "";
	if (tags.length) {
		const chips = homeEl.createDiv({ cls: "app-tags", attr: { role: "group", "aria-label": say("tags") } });
		for (const [tag, n] of tags) {
			const b = chips.createEl("button", { cls: "app-tag", text: `#${tag} ${n}`, attr: { "aria-pressed": String(tag === homeTag) } });
			b.addEventListener("click", () => {
				homeTag = tag === homeTag ? "" : tag;
				drawHome();
			});
		}
	}
	if (homeDir && !homeTag) {
		const head = homeEl.createDiv({ cls: "app-item app-folder-head" });
		const up = homeDir.includes("/") ? homeDir.slice(0, homeDir.lastIndexOf("/")) : "";
		button(head, "arrow-left", say("folderUp"), () => {
			homeDir = up;
			drawHome();
		});
		head.createDiv({ cls: "app-item-name", text: homeDir });
	}
	// A tag finds its sheets in every folder.
	if (!homeTag)
		for (const f of folders.filter((p) => (homeDir ? p.startsWith(`${homeDir}/`) && !p.slice(homeDir.length + 1).includes("/") : !p.includes("/")))) {
			const item = homeEl.createDiv({ cls: "app-item" });
			setIcon(item.createSpan({ cls: "app-folder-icon" }), "folder");
			const main = item.createDiv({ cls: "app-item-main" });
			main.createDiv({ cls: "app-item-name", text: f.slice(homeDir ? homeDir.length + 1 : 0) });
			main.createDiv({ cls: "app-item-info", text: say("sheets", { n: String(every.filter((x) => x.folder === f || x.folder.startsWith(`${f}/`)).length) }) });
			main.addEventListener("click", () => {
				homeDir = f;
				drawHome();
			});
			button(item, "ellipsis-vertical", say("folderMenu"), (el) => folderMenu(f, el));
		}
	const all = every.filter((f) => (homeTag ? files.info(f).tags?.includes(homeTag) : f.folder === homeDir));
	if (!every.length) homeEl.createEl("p", { cls: "app-empty", text: say("empty") });
	for (const file of all) {
		const info = files.info(file);
		const item = homeEl.createDiv({ cls: "app-item" });
		const main = item.createDiv({ cls: "app-item-main" });
		main.createDiv({ cls: "app-item-name", text: file.basename });
		const when = info.changed ? new Date(info.changed).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "";
		main.createDiv({ cls: "app-item-info", text: [when, homeTag ? file.folder : "", (info.tags ?? []).map((t) => `#${t}`).join(" "), info.link ? say("linked", { name: info.link.name }) : ""].filter(Boolean).join(" · ") });
		main.addEventListener("click", () => openSheet(file));
		button(item, "ellipsis-vertical", say("send"), (el) => exchangeMenu(file, el, true));
	}
	const fast = native as unknown as Partial<NativeInk>;
	if (fast.fastInk?.()) {
		button(homeEl, "gauge", say("check"), () => speedCheck(fast), say("check")).addClass("app-check");
		if (fast.openTest) button(homeEl, "pencil", say("test"), () => fast.openTest!(), say("test")).addClass("app-check");
	}
	homeEl.createEl("p", { cls: "app-version", text: `${native.version()} · WebView ${/Chrome\/(\d+)/.exec(navigator.userAgent)?.[1] ?? "?"}` });
}

function exchangeMenu(file: AppFile, el: HTMLElement, manage = false): void {
	void view.save();
	const link = files.info(file).link;
	const menu = new Menu();
	if (link) {
		menu.addItem((i) => i.setTitle(say("sendTo", { name: link.name })).setIcon("send").onClick(() => send(file)));
		menu.addItem((i) => i.setTitle(say("take")).setIcon("download").onClick(() => take(file)));
	}
	menu.addItem((i) => i.setTitle(say("sendNew")).setIcon("file-plus-2").onClick(() => sendNew(file)));
	menu.addItem((i) => i.setTitle(say("share")).setIcon("share-2").onClick(() => native.share(file.name, toBase64(files.read(file)), "application/json")));
	// The sheet only points to its recordings: each goes by itself.
	const text = files.read(file);
	for (const f of files.every())
		if (f.folder === SOUNDS && text.includes(f.name))
			menu.addItem((i) => i.setTitle(say("shareSound", { name: f.basename })).setIcon("mic").onClick(() => void files.bytes(f).then((b) => files.share(f.name, arrayBufferToBase64(b)))));
	if (!manage && (native as unknown as Partial<NativeInk>).fastInk?.()) {
		menu.addSeparator();
		menu.addItem((i) => i.setTitle(say("hand")).setIcon("hand").onClick(() => speedCheck(native as unknown as Partial<NativeInk>)));
		menu.addItem((i) => i.setTitle(say("clean")).setIcon("refresh-cw").onClick(() => window.setTimeout(() => (native as unknown as Partial<NativeInk>).clean?.(), 60)));
		menu.addItem((i) => i.setTitle(say("shareLog")).setIcon("gauge").onClick(shareLog));
	}
	if (manage) {
		menu.addSeparator();
		menu.addItem((i) => i.setTitle(say("rename")).setIcon("pencil").onClick(() => rename(file)));
		menu.addItem((i) => i.setTitle(say("moveTo")).setIcon("folder-input").onClick(() => window.setTimeout(() => moveTo(file, el), 0)));
		menu.addItem((i) => i.setTitle(say("copy")).setIcon("copy").onClick(() => {
			files.create(file.basename, files.read(file), file.folder);
			drawHome();
		}));
		menu.addItem((i) => i.setTitle(say("remove")).setIcon("trash-2").setWarning(true).onClick(() =>
			ask(say("remove"), say("removeAsk", { name: file.basename }), [[say("remove"), () => {
				void app.fileManager.trashFile(file);
				drawHome();
			}]]),
		));
	}
	const r = el.getBoundingClientRect();
	menu.showAtPosition({ x: r.left, y: r.bottom + 4 });
}

const toBase64 = (text: string) => {
	let out = "";
	for (const b of new TextEncoder().encode(text)) out += String.fromCharCode(b);
	return btoa(out);
};

function ask(title: string, text: string, choices: [string, () => void][]): void {
	const m = new Modal(app);
	m.setTitle(title);
	m.contentEl.createEl("p", { text });
	const row = m.contentEl.createDiv({ cls: "app-choices" });
	for (const [label, act] of [...choices, [say("cancel"), () => {}] as [string, () => void]])
		row.createEl("button", { text: label, cls: "app-button" }).addEventListener("click", () => {
			m.close();
			act();
		});
	m.open();
}

function rename(file: AppFile): void {
	const m = new Modal(app);
	m.setTitle(say("rename"));
	const input = m.contentEl.createEl("input", { type: "text", cls: "app-input" });
	input.value = file.basename;
	const done = () => {
		m.close();
		if (input.value.trim() && input.value.trim() !== file.basename) {
			const old = file.basename;
			files.change(file, { name: files.free(input.value) });
			renamed(old, file.basename);
		}
		drawHome();
	};
	input.addEventListener("keydown", (e) => e.key === "Enter" && done());
	m.contentEl.createDiv({ cls: "app-choices" }).createEl("button", { text: say("save"), cls: "app-button mod-cta" }).addEventListener("click", done);
	m.open();
	input.focus();
	input.select();
}

/** The other sheets' links to a renamed one follow it, as in Obsidian. */
function renamed(from: string, to: string): void {
	for (const f of files.all()) {
		const text = files.read(f);
		if (!text.includes(`[[${from}`)) continue;
		try {
			const data = JSON.parse(text) as { nodes?: { text?: unknown }[] };
			let any = false;
			for (const n of data.nodes ?? []) {
				if (typeof n.text !== "string") continue;
				const next = renameLinks(renameLinks(n.text, from, to), `${from}.canvas`, `${to}.canvas`);
				any ||= next !== n.text;
				n.text = next;
			}
			if (any) files.write(f, JSON.stringify(data, null, "\t"));
		} catch (e) {
			console.error(e);
		}
	}
}

// ---- the exchange with Obsidian

/** A short mark of a text: tells whether the note changed since the last exchange. */
export function mark(text: string): string {
	let a = 0x811c9dc5;
	let b = 5381;
	for (let i = 0; i < text.length; i++) {
		const c = text.charCodeAt(i);
		a = Math.imul(a ^ c, 0x01000193);
		b = (Math.imul(b, 33) + c) | 0;
	}
	return `${text.length}-${(a >>> 0).toString(36)}-${(b >>> 0).toString(36)}`;
}
const isCanvas = (text: string): boolean => {
	if (!text.trim()) return true;
	try {
		const d = JSON.parse(text) as { nodes?: unknown; edges?: unknown } | null;
		return !!d && typeof d === "object" && !Array.isArray(d) && (d.nodes === undefined || Array.isArray(d.nodes)) && (d.edges === undefined || Array.isArray(d.edges));
	} catch {
		return false;
	}
};

/** Ours over the linked note, unless that one changed too: then the user chooses. */
function send(file: AppFile): void {
	const link = files.info(file).link;
	if (!link) return sendNew(file);
	const theirs = native.readLink(link.uri);
	if (!theirs) return void new Notice(say("failRead"));
	const mine = files.read(file);
	if (theirs === mine) return void new Notice(say("same"));
	const put = () => {
		if (!native.writeLink(link.uri, mine)) return void new Notice(say("failWrite"), 0);
		files.change(file, { link: { uri: link.uri, name: link.name, base: mark(mine) } });
		new Notice(say("saved", { name: link.name }));
	};
	if (mark(theirs) === link.base) put();
	else
		ask(say("changed", { name: link.name }), say("changedText"), [
			[say("keepMine"), put],
			[say("keepTheirs"), () => replaceWith(file, theirs)],
			[say("keepBoth"), () => sendNew(file)],
		]);
}
function take(file: AppFile): void {
	const link = files.info(file).link;
	if (!link) return;
	const theirs = native.readLink(link.uri);
	if (!theirs) return void new Notice(say("failRead"));
	const mine = files.read(file);
	if (theirs === mine) return void new Notice(say("same"));
	// Mine untouched since the last exchange: nothing of it can be lost.
	if (mark(mine) === link.base || mark(mine) === link.words) replaceWith(file, theirs);
	else if (mark(theirs) === link.base) ask(say("take"), say("changedText"), [[say("keepTheirs"), () => replaceWith(file, theirs)]]);
	else
		ask(say("changed", { name: link.name }), say("changedText"), [
			[say("keepTheirs"), () => replaceWith(file, theirs)],
			[say("keepBoth"), () => sendNew(file)],
		]);
}
function replaceWith(file: AppFile, text: string): void {
	if (!isCanvas(text)) return void new Notice(say("failOpen"));
	const link = files.info(file).link!;
	const shown = view.file === file;
	if (shown) leaveSheet();
	files.write(file, text);
	files.change(file, { link: { ...link, base: mark(text) } });
	if (shown) openSheet(file);
	else drawHome();
	new Notice(say("taken", { name: link.name }));
}
let sending: { file: AppFile; text: string } | null = null;
function sendNew(file: AppFile): void {
	const text = files.read(file);
	sending = { file, text };
	native.saveAs(file.name, text);
}

/** Pauses of the page longer than this (ms) are felt under the pen. */
const PAUSE = 80;
const pauses: number[] = [];
function watchPauses(): void {
	try {
		new PerformanceObserver((l) => {
			for (const e of l.getEntries()) {
				if (e.duration < PAUSE) continue;
				pauses.push(e.duration);
				(native as unknown as Partial<NativeInk>).note?.(`pagina occupata ${Math.round(e.duration)} ms`);
			}
		}).observe({ entryTypes: ["longtask"] });
	} catch {
		// This WebView does not measure them.
	}
}

/** In Italian on purpose: it is for the owner and for whoever repairs the app. */
function report(): string {
	const fast = native as unknown as Partial<NativeInk>;
	const s = slowScreen;
	const ms = (v: number) => `${Math.round(v)} ms`;
	return [
		`Foglio infinito ${native.version()}, WebView ${/Chrome\/(\d+)/.exec(navigator.userAgent)?.[1] ?? "?"}, ${new Date().toLocaleString("it")}`,
		`Schermo ${Math.round(innerWidth * devicePixelRatio)} x ${Math.round(innerHeight * devicePixelRatio)}, app aperta da ${Math.round(performance.now() / 1000)} s`,
		fast.report?.() ?? "",
		"",
		"PAGINA",
		`Foglio ridisegnato ${s.frames} volte: in media ${ms(s.total / Math.max(1, s.frames))}, massimo ${ms(s.longest)}`,
		`Pause della pagina oltre ${PAUSE} ms: ${pauses.length}${pauses.length ? `, la più lunga ${ms(Math.max(...pauses))}` : ""}`,
	].join("\n");
}
function shareLog(): void {
	const events = (native as unknown as Partial<NativeInk>).events?.() ?? "";
	const now = new Date();
	const two = (v: number) => String(v).padStart(2, "0");
	const name = `foglio-infinito-log-${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}.txt`;
	native.share(name, toBase64(`${report()}\n\nEVENTI\n${events}\n`), "text/plain");
}

/** What the Boox measured, and the two ways of the fast ink to compare. */
function speedCheck(fast: Partial<NativeInk>): void {
	const m = new Modal(app);
	m.setTitle(say("check"));
	const draw = () => {
		m.contentEl.empty();
		m.contentEl.createEl("p", { text: say("checkText") });
		const touch = m.contentEl.createDiv({ cls: "app-ways" });
		touch.createSpan({ text: say("hand") });
		for (const [way, key] of [[1, "hand1"], [2, "hand2"], [0, "hand0"]] as const) {
			const b = touch.createEl("button", { text: say(key) });
			b.toggleClass("mod-cta", fast.hand?.() === way);
			b.addEventListener("click", () => {
				fast.setHand?.(way);
				window.setTimeout(draw, 150);
			});
		}
		m.contentEl.createEl("p", { cls: "app-hint", text: say("handText") });
		const panel = m.contentEl.createDiv({ cls: "app-ways" });
		panel.createSpan({ text: say("panel") });
		for (const [way, key] of [[0, "panel0"], [1, "panel1"]] as const) {
			const b = panel.createEl("button", { text: say(key) });
			b.toggleClass("mod-cta", fast.panel?.() === way);
			b.addEventListener("click", () => {
				fast.setPanel?.(way);
				window.setTimeout(draw, 150);
			});
		}
		m.contentEl.createEl("p", { cls: "app-hint", text: say("panelText") });
		const tidy = m.contentEl.createDiv({ cls: "app-ways" });
		tidy.createSpan({ text: say("cleaning") });
		for (const [way, key] of [[0, "cleaning0"], [1, "cleaning1"], [2, "cleaning2"]] as const) {
			const b = tidy.createEl("button", { text: say(key) });
			b.toggleClass("mod-cta", fast.cleaning?.() === way);
			b.addEventListener("click", () => {
				fast.setCleaning?.(way);
				window.setTimeout(draw, 150);
			});
		}
		m.contentEl.createEl("p", { cls: "app-hint", text: say("cleaningText") });
		const row = m.contentEl.createDiv({ cls: "app-ways" });
		row.createSpan({ text: say("inkWay") });
		for (const [way, key] of [[1, "way1"], [2, "way2"], [0, "way0"]] as const) {
			const b = row.createEl("button", { text: say(key) });
			b.toggleClass("mod-cta", fast.method?.() === way);
			b.addEventListener("click", () => {
				fast.setMethod?.(way);
				window.setTimeout(draw, 150);
			});
		}
		const own = m.contentEl.createDiv({ cls: "app-ways" });
		own.createSpan({ text: say("pencilWay") });
		for (const [way, key] of [[1, "pencil1"], [2, "pencil2"], [0, "pencil0"]] as const) {
			const b = own.createEl("button", { text: say(key) });
			b.toggleClass("mod-cta", fast.pencilWay?.() === way);
			b.addEventListener("click", () => {
				fast.setPencilWay?.(way);
				window.setTimeout(() => {
					setPencilLook(fast.pencilWay?.() ?? 0);
					draw();
				}, 150);
			});
		}
		m.contentEl.createEl("p", { cls: "app-hint", text: say("pencilText") });
		button(m.contentEl, "share-2", say("shareLog"), shareLog, say("shareLog")).addClass("mod-cta");
		m.contentEl.createEl("pre", { cls: "app-report", text: report() });
	};
	draw();
	m.open();
}

/** One of the Boox's own notes becomes a sheet of ours; the file brought in is not kept. */
async function takeBooxNote(id: string, name: string): Promise<void> {
	const wait = new Notice(say("booxReading"), 0);
	try {
		const r = await fetch(FILE_URL + id);
		const notes = await readBooxNotes(new Uint8Array(await r.arrayBuffer()));
		const made = notes.map((n) => files.create(n.title, booxCanvas(n, randomId, (i) => say("booxPage", { n: String(i) })), homeDir));
		const left = notes.reduce((sum, n) => sum + n.skipped, 0);
		if (left) new Notice(say("booxLeft", { n: String(left) }), 12000);
		if (openSheet(made[0]!)) showFirstPage(() => view.canvas as unknown as CanvasLike, Math.max(0, notes[0]!.pages.findIndex((p) => p.strokes.length)));
	} catch (e) {
		console.warn("boox note", e);
		new Notice(say("booxFail", { name }), 0);
	} finally {
		wait.hide();
		native.remove(id);
	}
}

/** What the Android side calls back. */
const host = {
	inkRead,
	/** Books were copied from the tablet into a shelf ("" when one could not be). */
	books(folder: string, list: string): void {
		const all = JSON.parse(list) as { id: string; name: string }[];
		if (all.some((b) => !b.id)) new Notice(say("failBook"), 0);
		for (const b of all) if (b.id.endsWith(".note")) void takeBooxNote(b.id, b.name);
		const good = all.filter((b) => b.id && !b.id.endsWith(".note"));
		if (folder === "note") folder = "";
		const added = good.map((b) => files.adopt(b.id, files.freePath(`${folder || "Library"}/${b.name.replace(/[\\/:*?"<>|#^[\]]/g, "-")}`)));
		for (const f of added) app.vault.trigger("create", f);
		// One opened or handed over from another app is there to be read.
		if (!folder && added.length) side.open(added[0]!);
	},
	/** The highlights of a book, or the notes between its lines, made in Obsidian. */
	highlights(name: string, text: string): void {
		const isNotes = name.endsWith(".notes.json");
		const end = isNotes ? ".notes.json" : ".highlights.json";
		const book = files.every().find((f) => `${f.name}${end}` === name);
		let ok = false;
		try {
			const made = JSON.parse(text) as { highlights?: unknown; notes?: unknown } | null;
			ok = Array.isArray(isNotes ? made?.notes : made?.highlights);
		} catch {
			// Said below.
		}
		if (!book || !ok) return void new Notice(say(ok ? "noBook" : "failOpen"), 0);
		const put = () => {
			side.leaveBook(book);
			const there = files.get(`${book.path}${end}`);
			if (there) files.write(there, text);
			else files.put(`${book.path}${end}`, text);
			side.open(book);
		};
		if (files.get(`${book.path}${end}`)) ask(say(isNotes ? "bookNotes" : "highlights"), say(isNotes ? "bookNotesAsk" : "highlightsAsk", { name: book.basename }), [[say("keepTheirs"), put]]);
		else put();
	},
	/** A note chosen in Android's file chooser, or handed over by another app. */
	picked(uri: string, name: string, text: string): void {
		if (!isCanvas(text)) return void new Notice(say("failOpen"));
		const known = uri ? files.all().find((f) => files.info(f).link?.uri === uri) : undefined;
		if (known) {
			if (openSheet(known) && files.read(known) !== text) take(known);
			return;
		}
		const file = files.create(name.replace(/\.canvas$/i, ""), text || "{}");
		if (uri) files.change(file, { link: { uri, name, base: mark(text) } });
		openSheet(file);
	},
	/** The new note was saved there ("" when it was not). */
	saved(uri: string, name: string): void {
		const s = sending;
		sending = null;
		if (!s || !uri) return;
		files.change(s.file, { link: { uri, name, base: mark(s.text) } });
		new Notice(say("saved", { name }));
		if (!view.file) drawHome();
	},
	unreadable(): void {
		new Notice(say("failOpen"));
	},
	failed(): void {
		sending = null;
		new Notice(say("failWrite"), 0);
	},
	/** The tablet's storage did not take a note written a moment ago. */
	unsaved(): void {
		view.onSaveFailed();
	},
	/** The app goes to the background or the tablet to sleep: nothing may wait to be saved. */
	pause(): void {
		showSheet("app in pausa");
		saveAll();
	},
	/** The firmware missed a stroke: the sheet shows it. */
	show(): void {
		showSheet("tratto non preso dal Boox");
	},
	/** Android's back: closes what is open, then the sheet. False: nothing left, the app may close. */
	back(): boolean {
		const close = Array.from(document.querySelectorAll<HTMLElement>(".modal-close-button")).pop();
		const menu = document.querySelector<HTMLElement>(".menu-back");
		if (menu) menu.dispatchEvent(new PointerEvent("pointerdown"));
		else if (close?.isConnected) close.click();
		else if (side.shown) side.close();
		else if (view.file) goHome();
		else return false;
		return true;
	},
};
(window as unknown as { appHost: typeof host }).appHost = host;

async function start(): Promise<void> {
	document.body.addClass("theme-light", "is-mobile", "is-tablet", "is-android");
	files.load();
	view = new BoardView(leaf);
	view.onSaveFailed = () => new Notice(say("failSave"), 0);
	leaf.view = view;
	leaf.containerEl.replaceChildren(view.containerEl);
	view.load();
	app.workspace.main = leaf;
	app.workspace.views.set("canvas", (l) => {
		const board = new BoardView(l);
		board.onSaveFailed = view.onSaveFailed;
		board.onLoaded = () => takePen(board);
		return board;
	});
	// (The only Markdown notes here are the study books.)
	app.viewRegistry.registerExtensions(["md"], STUDY_VIEW);
	libraryHost.pick = (folder) => native.pickBooks(folder);
	libraryHost.share = (name, text) => files.shareText(name, text);
	app.workspace.openLink = (name) => {
		const file = files.get(name);
		if (file) goTo(file);
		else new Notice(say("elsewhere", { name }));
	};
	window.addEventListener("keydown", (e) => {
		const used = app.workspace.activeLeaf?.view;
		if (used instanceof BoardView && used !== view) return void (!(e.target as HTMLElement).closest?.("input, textarea, [contenteditable=true]") && used.scope?.run(e));
		if (view.file && !(e.target as HTMLElement).closest?.("input, textarea, [contenteditable=true]")) view.scope?.run(e);
	});
	document.addEventListener("visibilitychange", () => document.hidden && saveAll());
	if ("readerRead" in native)
		inkWordsHost.reader = makeReader(native as unknown as NativeReader, (path, before, after) => {
			// Only the words read were added: that is not a change of mine for the exchange with Obsidian.
			const file = files.get(path);
			const link = file && files.info(file).link;
			if (link && [link.base, link.words].includes(mark(before))) files.change(file, { link: { ...link, words: mark(after) } });
		});
	const modules = await startModules();
	// The graph reads the sheets as they are kept: the open one is written first.
	const graph = noteGraphHost.api;
	if (graph) {
		const open = graph.open;
		graph.open = (path) => {
			saveAll();
			open(path);
		};
	}
	watchSurfaces();
	// The sheet the pen is over: the page's own, the one beside it, or one in a floating panel.
	const canvas = () => {
		const { activeLeaf } = app.workspace;
		const at = [activeLeaf?.containerEl.isConnected ? activeLeaf.view : null, view, side.leaf.view].find((v): v is BoardView => v instanceof BoardView && !!v.file);
		return at ? (at.canvas as unknown as CanvasLike) : null;
	};
	watchPauses();
	startInkBridge(canvas, () => (modules.contextOf("drawing")?.settings as DrawingSettings | undefined) ?? null);
	readTabs();
	drawHome();
	(native as { ready?(): void }).ready?.();
	Object.assign(window as unknown as Record<string, unknown>, { appReady: true, appTest: { app, side, over, view, keep: () => void (plugin.commands.get("reader:keep-view") as { checkCallback(c: boolean): void }).checkCallback(false), show: openSheet, command: (id: string) => { const c = plugin.commands.get(id) as { checkCallback?(c: boolean): unknown; callback?(): unknown }; return c.checkCallback ? c.checkCallback(false) : c.callback?.(); }, files, modules, paper: () => infinitePaperHost.paper?.(canvas()!), tool: (t: string) => inkHost.api?.setTool?.(canvas()!, t) } });
}
void start();
