/**
 * The drawer (Lyndilsaid Extension): a floating panel over any view that holds phrases,
 * references and quotes to place later. Its content is a normal note of the vault: the drawer's
 * own note, or a note put in the drawer (a note that only collects PDF++ quotes, say). Each
 * heading, bullet and paragraph is an entry; dragging one (or several picked ones) puts it on a
 * canvas (with the child / sibling targets) or into a note, without its highlight marks and with
 * its links. Used entries stay, dimmed. Blocks dragged from a note onto the drawer are added to it.
 * "Empty the drawer" lets the note go (and can delete a note that was only a container).
 */
import { Component, Keymap, MarkdownRenderer, Menu, Modal, Notice, Setting, TFile, normalizePath, setIcon, type App } from "obsidian";
import { defineModule, type ModuleContext } from "../../core/module";
import { logError } from "../../core/log";
import { DEFAULT_FILES_FOLDER } from "../../settings/settings";
import { drawerHost, noteBlocksHost } from "../note-blocks/api";
import { drawerEntries, entryBlock, entryColor, entryKey, withoutBlock, withoutHighlights, type DrawerEntry } from "./items";

interface DrawerSettings {
	/** The note shown in the drawer ("" = the drawer's own note in the data folder). */
	note: string;
	/** Entries already placed somewhere, by note: keys of their text. */
	used: Record<string, string[]>;
}

const DEFAULTS: DrawerSettings = { note: "", used: {} };
const OWN_NOTE = "Drawer.md";
/** A finger held this long (ms) on an entry picks it up; moving earlier scrolls the list. */
const HOLD_MS = 250;
/** A mouse press that moves this far (px) is a drag. */
const SLOP = 6;
const PLACE_KEY = "opc-drawer-place";

interface Place {
	x: number;
	y: number;
	w: number;
	h: number;
	open: boolean;
	collapsed: boolean;
}

function loadPlace(): Place | null {
	try {
		const raw = window.localStorage.getItem(PLACE_KEY);
		const p = raw ? (JSON.parse(raw) as Partial<Place>) : null;
		if (!p || [p.x, p.y, p.w, p.h].some((v) => typeof v !== "number" || !Number.isFinite(v))) return null;
		return { x: p.x!, y: p.y!, w: p.w!, h: p.h!, open: !!p.open, collapsed: !!p.collapsed };
	} catch {
		return null;
	}
}

function savePlace(p: Place): void {
	try {
		window.localStorage.setItem(PLACE_KEY, JSON.stringify(p));
	} catch {
		// Private mode or blocked storage: the drawer opens at its default place next time.
	}
}

/** Asks before emptying the drawer; a note put in the drawer can be deleted with it. */
class EmptyModal extends Modal {
	constructor(
		app: App,
		private readonly t: ModuleContext<DrawerSettings>["t"],
		private readonly own: boolean,
		private readonly name: string,
		private readonly run: (deleteNote: boolean) => void,
	) {
		super(app);
	}
	override onOpen(): void {
		const { contentEl, t } = this;
		this.titleEl.setText(t("drawer.empty.title"));
		contentEl.createEl("p", { text: this.own ? t("drawer.empty.own") : t("drawer.empty.note", { name: this.name }) });
		const row = new Setting(contentEl);
		row.addButton((b) => b.setButtonText(t("drawer.empty.cancel")).onClick(() => this.close()));
		row.addButton((b) =>
			b
				.setButtonText(t("drawer.empty.go"))
				.setCta()
				.onClick(() => {
					this.close();
					this.run(false);
				}),
		);
		if (!this.own)
			row.addButton((b) =>
				b
					.setButtonText(t("drawer.empty.delete"))
					.setWarning()
					.onClick(() => {
						this.close();
						this.run(true);
					}),
			);
	}
	override onClose(): void {
		this.contentEl.empty();
	}
}

export const drawerModule = defineModule<DrawerSettings>({
	id: "drawer",
	name: "drawer.name",
	description: "drawer.desc",
	group: "extension",
	defaultEnabled: true,
	defaultSettings: DEFAULTS,
	sanitizeSettings: (raw) => {
		const r = (raw ?? {}) as Partial<DrawerSettings>;
		const used: Record<string, string[]> = {};
		if (r.used && typeof r.used === "object")
			for (const [k, v] of Object.entries(r.used)) if (Array.isArray(v)) used[k] = v.filter((x): x is string => typeof x === "string").slice(-2000);
		return { note: typeof r.note === "string" ? r.note : "", used };
	},

	enable(ctx) {
		const { app, t } = ctx;
		let panel: HTMLElement | null = null;
		let tab: HTMLElement | null = null;
		let list: HTMLElement | null = null;
		let titleEl: HTMLElement | null = null;
		let chips: HTMLElement | null = null;
		let component: Component | null = null;
		let query = "";
		let color: string | null = null;
		let picking = false;
		const picked = new Set<number>();
		let lines: string[] = [];
		let entries: DrawerEntry[] = [];
		let place: Place = loadPlace() ?? { x: Math.max(16, window.innerWidth - 360), y: 80, w: 340, h: Math.round(window.innerHeight * 0.6), open: false, collapsed: false };

		const ownPath = () => normalizePath(`${ctx.filesFolder() || DEFAULT_FILES_FOLDER}/${OWN_NOTE}`);
		const notePath = () => ctx.settings.note || ownPath();
		const isOwn = () => !ctx.settings.note || ctx.settings.note === ownPath();
		const noteFile = (): TFile | null => app.vault.getFileByPath(notePath());

		/** The drawer's note, made when first needed (its own note only). */
		const ensureNote = async (): Promise<TFile | null> => {
			const file = noteFile();
			if (file) return file;
			if (!isOwn()) return null;
			const path = ownPath();
			const folder = path.slice(0, path.lastIndexOf("/"));
			if (folder && !app.vault.getFolderByPath(folder)) await app.vault.createFolder(folder);
			return app.vault.create(path, "");
		};

		const usedSet = () => new Set(ctx.settings.used[notePath()] ?? []);
		const markUsed = (texts: readonly string[]) => {
			const key = notePath();
			const next = new Set(ctx.settings.used[key] ?? []);
			for (const text of texts) next.add(entryKey(text));
			void ctx.updateSettings({ used: { ...ctx.settings.used, [key]: [...next] } });
		};

		const keepOnScreen = () => {
			const W = window.innerWidth;
			const H = window.innerHeight;
			place.w = Math.min(Math.max(220, place.w), W - 16);
			place.h = Math.min(Math.max(160, place.h), H - 16);
			place.x = Math.min(Math.max(8, place.x), W - place.w - 8);
			place.y = Math.min(Math.max(8, place.y), H - place.h - 8);
		};

		const applyPlace = () => {
			keepOnScreen();
			panel?.setCssProps({ "--opc-drawer-x": `${place.x}px`, "--opc-drawer-y": `${place.y}px`, "--opc-drawer-w": `${place.w}px`, "--opc-drawer-h": `${place.h}px` });
			panel?.toggle(place.open && !place.collapsed);
			tab?.toggle(place.open && place.collapsed);
			tab?.setCssProps({ "--opc-drawer-y": `${place.y}px` });
			savePlace(place);
		};

		/** Follows a pointer from a press until its release (pointer and touch events: iPad). */
		const follow = (e: PointerEvent, onMove: (dx: number, dy: number) => void, onEnd?: () => void) => {
			const x0 = e.clientX;
			const y0 = e.clientY;
			const id = e.pointerId;
			const win = activeWindow;
			const move = (ev: PointerEvent) => {
				if (ev.pointerId !== id) return;
				ev.preventDefault();
				onMove(ev.clientX - x0, ev.clientY - y0);
			};
			const up = (ev: PointerEvent) => {
				if (ev.pointerId !== id) return;
				win.removeEventListener("pointermove", move, true);
				win.removeEventListener("pointerup", up, true);
				win.removeEventListener("pointercancel", up, true);
				onEnd?.();
			};
			win.addEventListener("pointermove", move, { capture: true, passive: false });
			win.addEventListener("pointerup", up, true);
			win.addEventListener("pointercancel", up, true);
		};

		// ---- Entries ----------------------------------------------------------------------

		const visible = (): DrawerEntry[] => {
			const q = query.trim().toLowerCase();
			return entries.filter((e) => (!q || e.text.toLowerCase().includes(q)) && (!color || entryColor(blockText(e)) === color));
		};
		const blockText = (e: DrawerEntry) => entryBlock(lines, e)?.text ?? e.text;

		const renderChips = () => {
			if (!chips) return;
			chips.empty();
			const colors = [...new Set(entries.map((e) => entryColor(blockText(e))).filter((c): c is string => !!c))];
			chips.toggle(colors.length > 0);
			for (const c of colors) {
				const chip = chips.createEl("button", { cls: "opc-drawer-chip", attr: { "aria-label": c, "aria-pressed": String(color === c) } });
				chip.setCssProps({ "--opc-chip": c.startsWith("#") || /^\d/.test(c) ? (/^\d+,\d+,\d+$/.test(c) ? `rgb(${c})` : c) : c });
				chip.toggleClass("is-on", color === c);
				chip.addEventListener("click", () => {
					color = color === c ? null : c;
					renderList();
				});
			}
		};

		const renderList = () => {
			if (!list) return;
			component?.unload();
			component = new Component();
			component.load();
			list.empty();
			renderChips();
			const used = usedSet();
			const shown = visible();
			if (!shown.length) {
				list.createDiv({ cls: "opc-drawer-empty", text: entries.length ? t("drawer.noMatch") : t("drawer.nothing") });
				return;
			}
			for (const entry of shown) {
				const row = list.createDiv({ cls: `opc-drawer-entry is-${entry.kind}` });
				row.setCssProps({ "--opc-depth": String(entry.depth) });
				row.toggleClass("is-used", entry.kind !== "heading" && used.has(entryKey(withoutHighlights(blockText(entry)))));
				row.toggleClass("is-picked", picked.has(entry.line));
				const body = row.createDiv({ cls: "opc-drawer-text markdown-rendered" });
				void MarkdownRenderer.render(app, entry.text, body, notePath(), component).catch((err) => logError("[overpowered-canvas] drawer: render", err));
				wireEntry(row, entry);
			}
		};

		const load = async () => {
			const file = noteFile();
			titleEl?.setText(isOwn() ? t("drawer.title") : (file?.basename ?? ctx.settings.note));
			lines = file ? (await app.vault.cachedRead(file)).split("\n") : [];
			entries = drawerEntries(lines);
			for (const line of [...picked]) if (!entries.some((e) => e.line === line)) picked.delete(line);
			renderList();
		};

		/** What a press on an entry drags: the picked entries (in their order) when it is one of them, else itself. */
		const dragged = (entry: DrawerEntry): DrawerEntry[] => (picking && picked.has(entry.line) ? entries.filter((e) => picked.has(e.line)) : [entry]);

		const startDrag = (entry: DrawerEntry, x: number, y: number, pointerId: number) => {
			const drag = noteBlocksHost.drag;
			if (!drag) return void new Notice(t("drawer.needsNoteBlocks"));
			const texts = dragged(entry).map((e) => withoutHighlights(blockText(e)));
			drag(texts, x, y, pointerId, (where) => {
				if (where !== "canvas" && where !== "note") return;
				markUsed(texts);
				picked.clear();
				renderList();
			});
		};

		const wireEntry = (row: HTMLElement, entry: DrawerEntry) => {
			row.addEventListener("pointerdown", (e) => {
				if (e.pointerType === "mouse" && e.button !== 0) return;
				// Links in an entry open as usual.
				if ((e.target as HTMLElement).closest("a")) return;
				const x0 = e.clientX;
				const y0 = e.clientY;
				const touch = e.pointerType !== "mouse";
				let started = false;
				let timer = 0;
				const begin = (x: number, y: number) => {
					if (started) return;
					started = true;
					window.clearTimeout(timer);
					cleanup();
					startDrag(entry, x, y, e.pointerId);
				};
				const onMove = (ev: PointerEvent) => {
					if (ev.pointerId !== e.pointerId) return;
					const far = Math.hypot(ev.clientX - x0, ev.clientY - y0) > SLOP;
					// A finger that moves before the hold scrolls the list.
					if (far && touch) return cleanup();
					if (far) begin(ev.clientX, ev.clientY);
				};
				const onUp = (ev: PointerEvent) => {
					if (ev.pointerId !== e.pointerId) return;
					cleanup();
					if (started || !picking) return;
					if (picked.has(entry.line)) picked.delete(entry.line);
					else picked.add(entry.line);
					row.toggleClass("is-picked", picked.has(entry.line));
				};
				const cleanup = () => {
					window.clearTimeout(timer);
					row.removeEventListener("pointermove", onMove);
					row.removeEventListener("pointerup", onUp);
					row.removeEventListener("pointercancel", cleanup);
				};
				row.addEventListener("pointermove", onMove);
				row.addEventListener("pointerup", onUp);
				row.addEventListener("pointercancel", cleanup);
				if (touch) timer = window.setTimeout(() => begin(x0, y0), HOLD_MS);
			});
			row.addEventListener("contextmenu", (e) => {
				e.preventDefault();
				entryMenu(entry, e);
			});
		};

		const entryMenu = (entry: DrawerEntry, e: MouseEvent) => {
			const menu = new Menu();
			menu.addItem((i) =>
				i
					.setTitle(t("drawer.remove"))
					.setIcon("trash-2")
					.onClick(() => void removeEntries(dragged(entry))),
			);
			menu.showAtMouseEvent(e);
		};

		// ---- Changing the note --------------------------------------------------------------

		const removeEntries = async (gone: DrawerEntry[]) => {
			const file = noteFile();
			if (!file || !gone.length) return;
			await app.vault.process(file, (data) => {
				let out = data.split("\n");
				// From the bottom up, so earlier lines keep their numbers.
				for (const e of [...gone].sort((a, b) => b.line - a.line)) {
					const block = entryBlock(out, e);
					if (block) out = withoutBlock(out, block.from, block.to);
				}
				return out.join("\n");
			});
			picked.clear();
		};

		const removeUsed = () => {
			const used = usedSet();
			void removeEntries(entries.filter((e) => e.kind !== "heading" && used.has(entryKey(withoutHighlights(blockText(e))))));
		};

		const add = (text: string) => {
			void (async () => {
				const file = await ensureNote();
				if (!file) return void new Notice(t("drawer.noNote"));
				// A block arrives as a bullet (a list keeps its own bullets).
				const own = text.split("\n");
				const bullet = /^[ \t]*([-+*]|\d{1,9}[.)])[ \t]/.test(own[0] ?? "") ? own.join("\n") : own.map((l, i) => (i === 0 ? `- ${l}` : `  ${l}`)).join("\n");
				await app.vault.process(file, (data) => (data.trim() ? `${data.replace(/\s+$/, "")}\n${bullet}\n` : `${bullet}\n`));
				if (!place.open || place.collapsed) new Notice(t("drawer.added"));
			})().catch((e) => logError("[overpowered-canvas] drawer: add", e));
		};

		const putNote = (file: TFile) => {
			void ctx.updateSettings({ note: file.path }).then(() => {
				open();
				void load();
			});
		};

		const empty = () => {
			const file = noteFile();
			const own = isOwn();
			new EmptyModal(app, t, own, file?.basename ?? "", (deleteNote) => {
				void (async () => {
					const key = notePath();
					const used = { ...ctx.settings.used };
					delete used[key];
					if (own) {
						if (file) await app.vault.modify(file, "");
						await ctx.updateSettings({ used });
					} else {
						await ctx.updateSettings({ note: "", used });
						// Into the system or Obsidian trash, as set in Obsidian: never gone for good here.
						if (deleteNote && file) await app.fileManager.trashFile(file);
					}
					picked.clear();
					await load();
				})().catch((e) => logError("[overpowered-canvas] drawer: empty", e));
			}).open();
		};

		// ---- The panel ---------------------------------------------------------------------

		const button = (parent: HTMLElement, icon: string, label: string, onClick: (e: MouseEvent) => void) => {
			const b = parent.createEl("button", { cls: "clickable-icon opc-drawer-button", attr: { "aria-label": label } });
			setIcon(b, icon);
			b.addEventListener("click", (e) => {
				e.stopPropagation();
				onClick(e);
			});
			return b;
		};

		const moreMenu = (e: MouseEvent) => {
			const menu = new Menu();
			const active = app.workspace.getActiveFile();
			if (active && active.extension === "md" && active.path !== notePath())
				menu.addItem((i) =>
					i
						.setTitle(t("drawer.putNote", { name: active.basename }))
						.setIcon("file-input")
						.onClick(() => putNote(active)),
				);
			if (!isOwn())
				menu.addItem((i) =>
					i
						.setTitle(t("drawer.ownNote"))
						.setIcon("archive")
						.onClick(() => void ctx.updateSettings({ note: "" }).then(load)),
				);
			menu.addItem((i) =>
				i
					.setTitle(t("drawer.openNote"))
					.setIcon("file-text")
					.onClick(() => {
						void ensureNote().then((f) => f && app.workspace.getLeaf("split").openFile(f));
					}),
			);
			if (picked.size)
				menu.addItem((i) =>
					i
						.setTitle(t("drawer.removePicked", { count: picked.size }))
						.setIcon("trash-2")
						.onClick(() => void removeEntries(entries.filter((x) => picked.has(x.line)))),
				);
			menu.addItem((i) =>
				i
					.setTitle(t("drawer.removeUsed"))
					.setIcon("eraser")
					.onClick(removeUsed),
			);
			menu.addSeparator();
			menu.addItem((i) =>
				i
					.setTitle(t("drawer.empty.title"))
					.setIcon("archive-x")
					.onClick(empty),
			);
			menu.showAtMouseEvent(e);
		};

		const build = () => {
			const doc = activeDocument;
			panel = doc.body.createDiv({ cls: "opc-drawer" });
			const head = panel.createDiv({ cls: "opc-drawer-head" });
			const grip = head.createDiv({ cls: "opc-drawer-grip" });
			setIcon(grip.createSpan({ cls: "opc-drawer-icon" }), "archive");
			titleEl = grip.createSpan({ cls: "opc-drawer-title" });
			const pickBtn = button(head, "list-checks", t("drawer.pick"), () => {
				picking = !picking;
				if (!picking) picked.clear();
				pickBtn.toggleClass("is-active", picking);
				panel?.toggleClass("is-picking", picking);
				renderList();
			});
			button(head, "more-horizontal", t("drawer.more"), moreMenu);
			button(head, "panel-right-close", t("drawer.collapse"), () => {
				place.collapsed = true;
				applyPlace();
			});
			button(head, "x", t("drawer.close"), () => close());
			const search = panel.createDiv({ cls: "opc-drawer-search" });
			const input = search.createEl("input", { attr: { type: "search", placeholder: t("drawer.search"), dir: "auto" } });
			input.addEventListener("input", () => {
				query = input.value;
				renderList();
			});
			chips = panel.createDiv({ cls: "opc-drawer-chips" });
			list = panel.createDiv({ cls: "opc-drawer-list" });
			// Links in entries (a PDF++ quote's page link) open like in a note.
			list.addEventListener("click", (e) => {
				const a = (e.target as HTMLElement).closest<HTMLAnchorElement>("a.internal-link");
				if (!a) return;
				e.preventDefault();
				const href = a.dataset.href ?? a.getAttribute("href") ?? "";
				if (href) void app.workspace.openLinkText(href, notePath(), Keymap.isModEvent(e));
			});
			const resize = panel.createDiv({ cls: "opc-drawer-resize", attr: { "aria-label": t("drawer.resize") } });
			// Move by the title, resize by the corner.
			grip.addEventListener("pointerdown", (e) => {
				const start = { ...place };
				e.preventDefault();
				follow(e, (dx, dy) => {
					place.x = start.x + dx;
					place.y = start.y + dy;
					applyPlace();
				});
			});
			resize.addEventListener("pointerdown", (e) => {
				const start = { ...place };
				e.preventDefault();
				e.stopPropagation();
				follow(e, (dx, dy) => {
					place.w = start.w + dx;
					place.h = start.h + dy;
					applyPlace();
				});
			});
			tab = doc.body.createDiv({ cls: "opc-drawer-tab", attr: { "aria-label": t("drawer.expand") } });
			setIcon(tab, "archive");
			tab.addEventListener("click", () => {
				place.collapsed = false;
				applyPlace();
			});
		};

		const open = () => {
			if (!panel) build();
			place.open = true;
			place.collapsed = false;
			applyPlace();
			void load();
		};
		const close = () => {
			place.open = false;
			applyPlace();
		};
		const toggle = () => (place.open && !place.collapsed ? close() : open());

		drawerHost.isOpen = () => place.open && !!panel;
		drawerHost.isOver = (x, y) => {
			for (const el of [panel, tab]) {
				if (!el || !el.isShown()) continue;
				const r = el.getBoundingClientRect();
				if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return true;
			}
			return false;
		};
		drawerHost.add = add;
		ctx.register(() => {
			drawerHost.isOpen = () => false;
			drawerHost.isOver = () => false;
			drawerHost.add = () => {};
			component?.unload();
			panel?.remove();
			tab?.remove();
		});

		// The note changed (here, in another pane, by sync): show it again.
		ctx.registerEvent(
			app.vault.on("modify", (f) => {
				if (panel && f.path === notePath()) void load();
			}),
		);
		ctx.registerEvent(
			app.vault.on("rename", (f, old) => {
				if (ctx.settings.note && old === ctx.settings.note) {
					const used = { ...ctx.settings.used, [f.path]: ctx.settings.used[old] ?? [] };
					delete used[old];
					void ctx.updateSettings({ note: f.path, used });
				}
			}),
		);
		ctx.registerEvent(
			app.vault.on("delete", (f) => {
				if (ctx.settings.note && f.path === ctx.settings.note) void ctx.updateSettings({ note: "" }).then(() => panel && load());
			}),
		);
		ctx.registerEvent(
			app.workspace.on("file-menu", (menu, file) => {
				if (!(file instanceof TFile) || file.extension !== "md" || file.path === notePath()) return;
				menu.addItem((i) =>
					i
						.setTitle(t("drawer.putInDrawer"))
						.setIcon("archive")
						.onClick(() => putNote(file)),
				);
			}),
		);
		ctx.registerDomEvent(window, "resize", () => panel && applyPlace());

		ctx.addRibbonIcon("archive", t("drawer.toggle"), toggle);
		ctx.addCommand({ id: "toggle", name: t("drawer.toggle"), icon: "archive", callback: toggle });
		ctx.addCommand({
			id: "put-note",
			name: t("drawer.putInDrawer"),
			icon: "file-input",
			checkCallback: (checking) => {
				const file = app.workspace.getActiveFile();
				if (!file || file.extension !== "md" || file.path === notePath()) return false;
				if (!checking) putNote(file);
				return true;
			},
		});
		ctx.addCommand({ id: "empty", name: t("drawer.empty.title"), icon: "archive-x", callback: empty });

		app.workspace.onLayoutReady(() => {
			if (place.open) open();
		});
	},
});
