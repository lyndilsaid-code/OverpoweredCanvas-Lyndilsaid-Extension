import { betterDefaultsHost } from "./api";
import { Notice, Setting, type Menu } from "obsidian";
import { defineModule } from "../../core/module";
import type { CanvasEdgeLike, CanvasLike, CanvasNodeLike } from "../../internals/types";
import { BORDER_STYLES, CARD_FONTS, TEXT_ALIGNS, type OpcNode } from "../../data/schema";
import { nodeType, selectedNodes } from "../shared";
import type { I18nKey } from "../../i18n";
import { mergeWithDefaults } from "../../settings/settings";
import { borderCss, fillHost } from "../node-borders";
import { BackgroundDoubleClick, clampDoubleClickMs, DOUBLE_CLICK_PRESETS, type DoubleClickSpeed } from "./double-click";

interface BetterDefaultsSettings {
	alignToGrid: boolean;
	textNodeWidth: number;
	textNodeHeight: number;
	fileNodeWidth: number;
	fileNodeHeight: number;
	minNodeSize: number;
	disableFontScaling: boolean;
	doubleClickSpeed: DoubleClickSpeed;
	doubleClickMs: number;
	/** How new cards look (empty: as the board makes them). Anything chosen later wins. */
	newColor: string;
	newBackground: string;
	newBorder: string;
	newBorderWidth: number;
	newBorderColor: string;
	newFontSize: number;
	newFont: string;
	newAlign: string;
	/** A font of the system by name (wins over newFont) and the letter weight (100–900, 0: regular). */
	newFontFamily: string;
	newWeight: number;
	/** New connectors: color slot and thickness (0: the theme's). */
	newEdgeColor: string;
	newEdgeWidth: number;
}

const SLOTS = ["1", "2", "3", "4", "5", "6"];
const slotOr = (v: unknown, extra: readonly string[] = []): string => (typeof v === "string" && (SLOTS.includes(v) || extra.includes(v) || /^#[0-9a-f]{6}$/i.test(v)) ? v : "");
const numIn = (v: unknown, min: number, max: number): number => (typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? Math.round(v) : 0);

const DEFAULTS: BetterDefaultsSettings = {
	alignToGrid: true,
	textNodeWidth: 260,
	textNodeHeight: 60,
	fileNodeWidth: 400,
	fileNodeHeight: 400,
	minNodeSize: 40,
	disableFontScaling: false,
	doubleClickSpeed: "regular",
	doubleClickMs: DOUBLE_CLICK_PRESETS.regular,
	newColor: "",
	newBackground: "",
	newBorder: "",
	newBorderWidth: 0,
	newBorderColor: "",
	newFontSize: 0,
	newFont: "",
	newAlign: "",
	newFontFamily: "",
	newWeight: 0,
	newEdgeColor: "",
	newEdgeWidth: 0,
};

const SPEEDS: readonly DoubleClickSpeed[] = ["fast", "regular", "slow", "custom"];

const clampSize = (n: number, min: number) => (Number.isFinite(n) ? Math.min(5000, Math.max(min, Math.round(n))) : min);

/** A card dragged from the bottom bar lands only if it moved and is released over the board itself. */
function dropAllowed(canvas: CanvasLike, from: { x: number; y: number }, up: PointerEvent): boolean {
	if (Math.hypot(up.clientX - from.x, up.clientY - from.y) < 8) return false;
	const el = up.view?.document.elementFromPoint(up.clientX, up.clientY);
	return !el || !(canvas.cardMenuEl.contains(el) || canvas.canvasControlsEl.contains(el));
}

/** Grid-aligned new nodes, default sizes, minimum size, optional constant label size and the double-click speed. */
export const betterDefaultsModule = defineModule<BetterDefaultsSettings>({
	id: "better-defaults",
	name: "betterDefaults.name",
	description: "betterDefaults.desc",
	group: "core",
	defaultEnabled: true,
	defaultSettings: DEFAULTS,
	overlapsWith: ["advanced-canvas"],
	sanitizeSettings: (raw, defaults) => {
		const s = mergeWithDefaults(raw, defaults);
		return {
			...s,
			textNodeWidth: clampSize(s.textNodeWidth, 20),
			textNodeHeight: clampSize(s.textNodeHeight, 20),
			fileNodeWidth: clampSize(s.fileNodeWidth, 20),
			fileNodeHeight: clampSize(s.fileNodeHeight, 20),
			minNodeSize: clampSize(s.minNodeSize, 5),
			doubleClickSpeed: SPEEDS.includes(s.doubleClickSpeed) ? s.doubleClickSpeed : defaults.doubleClickSpeed,
			doubleClickMs: clampDoubleClickMs(s.doubleClickMs),
			newColor: slotOr(s.newColor),
			newBackground: slotOr(s.newBackground),
			newBorder: slotOr(s.newBorder, BORDER_STYLES),
			newBorderWidth: numIn(s.newBorderWidth, 1, 40),
			newBorderColor: slotOr(s.newBorderColor),
			newFontSize: numIn(s.newFontSize, 6, 200),
			newFont: slotOr(s.newFont, CARD_FONTS),
			newAlign: slotOr(s.newAlign, TEXT_ALIGNS),
			newFontFamily: typeof s.newFontFamily === "string" ? s.newFontFamily.slice(0, 120) : "",
			newWeight: numIn(s.newWeight, 100, 900),
			newEdgeColor: slotOr(s.newEdgeColor),
			newEdgeWidth: numIn(s.newEdgeWidth, 1, 40),
		};
	},

	enable(ctx) {
		const originals = new WeakMap<CanvasLike, { text: { width: number; height: number }; file: { width: number; height: number }; min: number }>();

		const apply = (canvas: CanvasLike) => {
			if (!originals.has(canvas))
				originals.set(canvas, {
					text: canvas.config.defaultTextNodeDimensions,
					file: canvas.config.defaultFileNodeDimensions,
					min: canvas.config.minContainerDimension,
				});
			const s = ctx.settings;
			canvas.config.defaultTextNodeDimensions = { width: s.textNodeWidth, height: s.textNodeHeight };
			canvas.config.defaultFileNodeDimensions = { width: s.fileNodeWidth, height: s.fileNodeHeight };
			canvas.config.minContainerDimension = s.minNodeSize;
		};

		ctx.onCanvas((canvas) => {
			apply(canvas);
			return () => {
				const o = originals.get(canvas);
				if (!o) return;
				canvas.config.defaultTextNodeDimensions = o.text;
				canvas.config.defaultFileNodeDimensions = o.file;
				canvas.config.minContainerDimension = o.min;
			};
		});

		const syncBodyClass = () => document.body.toggleClass("opc-no-font-scaling", ctx.settings.disableFontScaling);
		syncBodyClass();
		ctx.register(() => document.body.removeClass("opc-no-font-scaling"));
		ctx.onSettingsChange(() => {
			for (const canvas of ctx.canvases()) apply(canvas);
			syncBodyClass();
		});

		// Double-click on the background creates a card: our own detection replaces the browser's dblclick there.
		const interval = () => (ctx.settings.doubleClickSpeed === "custom" ? ctx.settings.doubleClickMs : DOUBLE_CLICK_PRESETS[ctx.settings.doubleClickSpeed]);
		ctx.onCanvas((canvas) => {
			const tracker = new BackgroundDoubleClick(interval);
			const el = canvas.wrapperEl;
			const listeners: { [K in keyof HTMLElementEventMap]?: (evt: HTMLElementEventMap[K]) => void } = {
				// The core listener is bound at construction (patching the prototype misses open canvases),
				// but it skips events whose default was prevented; capture listeners run first.
				dblclick: (evt) => {
					if (evt.target === el) evt.preventDefault();
				},
				pointerdown: (evt) =>
					tracker.pointerDown({
						id: evt.pointerId,
						x: evt.clientX,
						y: evt.clientY,
						time: evt.timeStamp,
						onBackground: evt.target === el,
						primary: evt.isPrimary,
						leftButton: evt.button === 0,
						mouse: evt.pointerType === "mouse",
					}),
				pointermove: (evt) => tracker.pointerMove(evt.pointerId, evt.clientX, evt.clientY),
				pointercancel: () => tracker.cancel(),
				pointerup: (evt) => {
					if (!tracker.pointerUp(evt.pointerId, evt.clientX, evt.clientY, evt.timeStamp)) return;
					if (canvas.readonly || canvas.isDragging) return;
					canvas.createTextNode({ pos: canvas.posFromEvt(evt), position: "center" });
				},
			};
			const entries = Object.entries(listeners) as [string, EventListener][];
			for (const [type, fn] of entries) el.addEventListener(type, fn, true);
			return () => {
				for (const [type, fn] of entries) el.removeEventListener(type, fn, true);
			};
		});

		// Holding a bottom-bar button starts a drag even without moving; releasing it there dropped a
		// card under the bar. A drop that barely moved, or ends on the bar or the controls, is dropped.
		const patchedDrag = new WeakSet<object>();
		ctx.onCanvas((canvas) => {
			const proto = Object.getPrototypeOf(canvas) as CanvasLike;
			if (patchedDrag.has(proto)) return;
			patchedDrag.add(proto);
			ctx.patch("canvas.dragTempNode", proto, {
				dragTempNode: (next) =>
					function (this: CanvasLike, evt: PointerEvent, size: { width: number; height: number }, onDrop: (pos: { x: number; y: number }) => void) {
						const win = evt.view ?? window;
						const from = { x: evt.clientX, y: evt.clientY };
						let release: PointerEvent | null = null;
						// Window capture runs before the core's drag end, which calls onDrop.
						const onUp = (e: PointerEvent) => {
							if (e.pointerId !== evt.pointerId) return;
							release = e;
							win.removeEventListener("pointerup", onUp, true);
						};
						win.addEventListener("pointerup", onUp, true);
						return next.call(this, evt, size, (pos) => {
							const up: PointerEvent | null = release;
							if (up && !dropAllowed(this, from, up)) return;
							onDrop(pos);
						});
					},
			});
		});

		// The gear of the side controls: its menu (snap, read-only, Customize the bars…) ends with
		// this plugin's settings. Added just before the menu shows, so it comes after every other item.
		const patchedGear = new WeakSet<object>();
		ctx.onCanvas((canvas) => {
			const proto = Object.getPrototypeOf(canvas) as CanvasLike & { showQuickSettingsMenu?(menu: Menu): void };
			if (patchedGear.has(proto) || typeof proto.showQuickSettingsMenu !== "function") return;
			patchedGear.add(proto);
			ctx.patch("canvas.showQuickSettingsMenu (plugin settings)", proto, {
				showQuickSettingsMenu: (next) =>
					function (this: CanvasLike, menu: Menu) {
						next.call(this, menu);
						// A little more room between each icon and its name (styles.css).
						(menu as Menu & { dom?: HTMLElement }).dom?.addClass("opc-gear-menu");
						const show = menu.showAtPosition.bind(menu);
						let added = false;
						menu.showAtPosition = (...args: Parameters<Menu["showAtPosition"]>) => {
							if (!added) {
								added = true;
								menu.addItem((item) =>
									item
										.setSection("opc-plugin-settings")
										.setTitle(ctx.t("betterDefaults.pluginSettings"))
										.setIcon("settings")
										.onClick(() => ctx.openPluginSettings()),
								);
							}
							return show(...args);
						};
					},
			});
		});

		// New cards and connectors get the look chosen in the settings, only where nothing set one
		// (a card made beside another copies that one's look first, and that wins). Cards a board
		// loads come with their own look: a load right after skips them.
		const loads = new WeakMap<CanvasLike, number>();
		ctx.on("data-load", (canvas) => loads.set(canvas, (loads.get(canvas) ?? 0) + 1));
		const styleNew = (node: CanvasNodeLike) => {
			const s = ctx.settings;
			if (nodeType(node) !== "text" && nodeType(node) !== "file") return;
			if (node.canvas.nodes.get(node.id) !== node || node.canvas.readonly) return;
			const extra = ctx.data.node(node).get();
			if (extra.kind) return;
			const patch: Partial<OpcNode> = {};
			if (s.newBackground && extra.background === undefined) patch.background = s.newBackground;
			if (s.newBorder && extra.border === undefined) patch.border = s.newBorder as OpcNode["border"];
			if (s.newBorderWidth && extra.borderWidth === undefined) patch.borderWidth = s.newBorderWidth;
			if (s.newBorderColor && extra.borderColor === undefined) patch.borderColor = s.newBorderColor;
			if (nodeType(node) === "text") {
				if (s.newFontSize && extra.fontSize === undefined) patch.fontSize = s.newFontSize;
				if (s.newFont && extra.font === undefined && extra.fontFamily === undefined) patch.font = s.newFont as OpcNode["font"];
				if (s.newFontFamily && extra.font === undefined && extra.fontFamily === undefined) patch.fontFamily = s.newFontFamily;
				if (s.newWeight && extra.fontWeight === undefined) patch.fontWeight = s.newWeight;
				if (s.newAlign && extra.align === undefined) patch.align = s.newAlign as OpcNode["align"];
			}
			if (s.newColor && !node.color) node.setColor(s.newColor);
			if (Object.keys(patch).length) ctx.data.node(node).set(patch, { history: false });
		};
		betterDefaultsHost.api = { styleNew };

		// "Use this look for new cards": the card becomes the look every new card starts with
		// (cards made beside another, or dropped into or connected to one, still copy that card).
		const takeLook = (node: CanvasNodeLike) => {
			const extra = ctx.data.node(node).get();
			const text = nodeType(node) === "text";
			const str = (v: unknown) => (typeof v === "string" ? v : "");
			void ctx
				.updateSettings({
					newColor: str(node.color),
					newBackground: str(extra.background),
					newBorder: str(extra.border),
					newBorderWidth: extra.borderWidth ?? 0,
					newBorderColor: str(extra.borderColor),
					newFontSize: text ? (extra.fontSize ?? 0) : 0,
					newFont: text ? str(extra.font) : "",
					newFontFamily: text ? str(extra.fontFamily) : "",
					newWeight: text ? (extra.fontWeight ?? 0) : 0,
					newAlign: text ? str(extra.align) : "",
					// Its size too (16 Dec 17:08: "those dimensions and those features"), as on the board (a card made deep in the paper counts at its own scale).
					...(text ? { textNodeWidth: clampSize(node.width / (extra.cardScale ?? 1), ctx.settings.minNodeSize), textNodeHeight: clampSize(node.height / (extra.cardScale ?? 1), ctx.settings.minNodeSize) } : {}),
				})
				.then(() => {
					for (const c of ctx.canvases()) apply(c);
					new Notice(ctx.t("betterDefaults.useLook.done"));
				});
		};
		const resetLook = () =>
			void ctx
				.updateSettings({ newColor: "", newBackground: "", newBorder: "", newBorderWidth: 0, newBorderColor: "", newFontSize: 0, newFont: "", newFontFamily: "", newWeight: 0, newAlign: "" })
				.then(() => new Notice(ctx.t("betterDefaults.useLook.resetDone")));
		const lookable = (node: CanvasNodeLike) => (nodeType(node) === "text" || nodeType(node) === "file") && !ctx.data.node(node).get().kind;
		// Also with several things selected (16 Dec 17:08: a lasso round one card took its ink too, and the
		// menu offered only "give these cards the look"): the card whose menu it is.
		ctx.onNodeMenu((menu, node) => {
			if (!lookable(node)) return;
			menu.addItem((item) => item.setSection("canvas").setTitle(ctx.t("betterDefaults.useLook")).setIcon("paintbrush").onClick(() => takeLook(node)));
		});
		ctx.addCommand({
			id: "use-look-for-new-cards",
			name: ctx.t("betterDefaults.useLook"),
			icon: "paintbrush",
			checkCallback: (checking) => {
				const canvas = ctx.activeCanvas();
				const nodes = canvas ? selectedNodes(canvas) : [];
				if (nodes.length !== 1 || !lookable(nodes[0]!)) return false;
				if (!checking) takeLook(nodes[0]!);
				return true;
			},
		});
		// The look of new cards given to cards already made (one, several or all selected): what is set
		// in the look replaces theirs; what is left "as the board makes it" stays as it is.
		const giveLook = (canvas: CanvasLike, nodes: CanvasNodeLike[]) => {
			const s = ctx.settings;
			const cards = nodes.filter(lookable);
			if (!cards.length || canvas.readonly) return;
			if (!lookWanted()) return void new Notice(ctx.t("betterDefaults.giveLook.none"));
			const apply = () => {
				for (const node of cards) {
					const text = nodeType(node) === "text";
					const patch: Partial<OpcNode> = {};
					if (s.newBackground) patch.background = s.newBackground;
					if (s.newBorder) patch.border = s.newBorder as OpcNode["border"];
					if (s.newBorderWidth) patch.borderWidth = s.newBorderWidth;
					if (s.newBorderColor) patch.borderColor = s.newBorderColor;
					if (text) {
						if (s.newFontSize) patch.fontSize = s.newFontSize;
						if (s.newFontFamily) patch.fontFamily = s.newFontFamily;
						else if (s.newFont) {
							patch.font = s.newFont as OpcNode["font"];
							patch.fontFamily = undefined;
						}
						if (s.newWeight) patch.fontWeight = s.newWeight;
						if (s.newAlign) patch.align = s.newAlign as OpcNode["align"];
					}
					if (s.newColor && node.color !== s.newColor) node.setColor(s.newColor);
					if (Object.keys(patch).length) ctx.data.node(node).set(patch);
				}
			};
			if (canvas.updateSelection) canvas.updateSelection(apply);
			else apply();
			canvas.requestSave?.();
			new Notice(ctx.t("betterDefaults.giveLook.done", { n: String(cards.length) }));
		};
		ctx.onSelectionMenu((menu, canvas) => {
			const nodes = selectedNodes(canvas).filter(lookable);
			// One card among what is selected (strokes, groups…): it can be the model for new cards.
			if (nodes.length === 1) menu.addItem((item) => item.setSection("canvas").setTitle(ctx.t("betterDefaults.useLook")).setIcon("paintbrush").onClick(() => takeLook(nodes[0]!)));
			if (nodes.length < 2) return;
			menu.addItem((item) => item.setSection("canvas").setTitle(ctx.t("betterDefaults.giveLook")).setIcon("paintbrush-vertical").onClick(() => giveLook(canvas, nodes)));
		});
		ctx.onNodeMenu((menu, node) => {
			if (node.canvas.selection.size > 1 || !lookable(node) || !lookWanted()) return;
			menu.addItem((item) => item.setSection("canvas").setTitle(ctx.t("betterDefaults.giveLook")).setIcon("paintbrush-vertical").onClick(() => giveLook(node.canvas, [node])));
		});
		ctx.addCommand({
			id: "give-new-card-look",
			name: ctx.t("betterDefaults.giveLook"),
			icon: "paintbrush-vertical",
			checkCallback: (checking) => {
				const canvas = ctx.activeCanvas();
				const nodes = canvas ? selectedNodes(canvas).filter(lookable) : [];
				if (!canvas || !nodes.length) return false;
				if (!checking) giveLook(canvas, nodes);
				return true;
			},
		});
		ctx.addCommand({ id: "reset-look-for-new-cards", name: ctx.t("betterDefaults.useLook.reset"), icon: "eraser", callback: resetLook });
		ctx.register(() => {
			if (betterDefaultsHost.api?.styleNew === styleNew) betterDefaultsHost.api = null;
		});
		const lookWanted = () => {
			const s = ctx.settings;
			return !!(s.newColor || s.newBackground || s.newBorder || s.newBorderWidth || s.newBorderColor || s.newFontSize || s.newFont || s.newAlign || s.newFontFamily || s.newWeight);
		};
		ctx.on("node-added", (node) => {
			if (!lookWanted()) return;
			const load = loads.get(node.canvas) ?? 0;
			const text = nodeType(node) === "text" ? (node.getData().text ?? "") : "";
			if (text) return;
			window.setTimeout(() => {
				if ((loads.get(node.canvas) ?? 0) !== load) return;
				styleNew(node);
			}, 0);
		});
		ctx.on("edge-added", (edge: CanvasEdgeLike) => {
			const s = ctx.settings;
			if (!s.newEdgeColor && !s.newEdgeWidth) return;
			const load = loads.get(edge.canvas) ?? 0;
			window.setTimeout(() => {
				if ((loads.get(edge.canvas) ?? 0) !== load || edge.canvas.edges.get(edge.id) !== edge) return;
				if (s.newEdgeColor && !edge.color) edge.setColor?.(s.newEdgeColor);
				if (s.newEdgeWidth && ctx.data.edge(edge).get().width === undefined) ctx.data.edge(edge).set({ width: s.newEdgeWidth }, { history: false });
			}, 0);
		});

		// Nodes created by the user (not loaded or pasted: those get their position from setData right after).
		ctx.on("node-added", (node) => {
			if (!ctx.settings.alignToGrid) return;
			// A card made small deep in the Infinite paper keeps its exact place.
			if (ctx.data.node(node).get().cardScale) return;
			const grid = node.canvas.gridSpacing || 20;
			const x = Math.round(node.x / grid) * grid;
			const y = Math.round(node.y / grid) * grid;
			if (x !== node.x || y !== node.y) node.moveTo({ x, y });
		});
	},

	renderSettings(el, ctx) {
		const t = ctx.t;
		// How new cards and connectors look.
		new Setting(el).setName(t("betterDefaults.newLook.heading")).setDesc(t("betterDefaults.newLook.desc")).setHeading();
		const pick = (name: I18nKey, key: keyof BetterDefaultsSettings, options: [string, string][]) =>
			new Setting(el).setName(t(name)).addDropdown((d) => {
				d.addOption("", t("betterDefaults.newLook.default"));
				for (const [v, label] of options) d.addOption(v, label);
				d.setValue(String(ctx.settings[key] || "")).onChange((v) => ctx.updateSettings({ [key]: typeof DEFAULTS[key] === "number" ? Number(v) || 0 : v }));
			});
		// Colors as swatches you can see: the board's six, your own colors, and any color.
		const colorPick = (name: I18nKey, key: "newColor" | "newBackground" | "newBorderColor" | "newEdgeColor") => {
			const setting = new Setting(el).setName(t(name));
			const row = setting.controlEl.createDiv({ cls: "opc-bd-swatches" });
			const paint = () => {
				row.empty();
				const current = ctx.settings[key];
				const add = (value: string, label: string, css: string | null) => {
					const b = row.createEl("button", { cls: "opc-bd-swatch", attr: { "aria-label": label, "data-tooltip-position": "top" } });
					if (css) b.style.setProperty("--opc-swatch", css);
					else b.addClass("is-none");
					b.toggleClass("is-active", current === value);
					b.addEventListener("click", () => {
						void ctx.updateSettings({ [key]: value }).then(paint);
					});
				};
				add("", t("betterDefaults.newLook.default"), null);
				for (const n of SLOTS) add(n, t("betterDefaults.newLook.slot", { n }), borderCss(n));
				const own = [...new Set([...fillHost.palette(), ...(current.startsWith("#") ? [current] : [])])];
				for (const hex of own) add(hex, hex, hex);
			};
			paint();
			setting.addColorPicker((c) =>
				c.setValue(ctx.settings[key].startsWith("#") ? ctx.settings[key] : "#4caf50").onChange((hex) => {
					void ctx.updateSettings({ [key]: hex.toLowerCase() }).then(paint);
				}),
			);
		};
		colorPick("betterDefaults.newLook.color", "newColor");
		colorPick("betterDefaults.newLook.background", "newBackground");
		pick("betterDefaults.newLook.border", "newBorder", BORDER_STYLES.map((b) => [b, t(`nodeBorders.${b}` as I18nKey)]));
		pick("betterDefaults.newLook.borderWidth", "newBorderWidth", [1, 2, 3, 4, 6, 8, 10, 12].map((px) => [String(px), `${px} px`]));
		colorPick("betterDefaults.newLook.borderColor", "newBorderColor");
		pick("betterDefaults.newLook.fontSize", "newFontSize", [12, 14, 16, 18, 20, 24, 28, 32, 40, 48].map((px) => [String(px), `${px} px`]));
		pick("betterDefaults.newLook.font", "newFont", CARD_FONTS.map((f) => [f, t(`textAlign.font.${f}` as I18nKey)]));
		pick("betterDefaults.newLook.align", "newAlign", TEXT_ALIGNS.map((a) => [a, t(`textAlign.${a}` as I18nKey)]));
		pick("betterDefaults.newLook.weight", "newWeight", [100, 200, 300, 400, 500, 600, 700, 800, 900].map((w) => [String(w), String(w)]));
		new Setting(el)
			.setName(t("betterDefaults.newLook.fontFamily"))
			.setDesc(t("betterDefaults.newLook.fontFamily.desc"))
			.addText((tx) => tx.setValue(ctx.settings.newFontFamily).onChange((v) => ctx.updateSettings({ newFontFamily: v.trim() })));
		colorPick("betterDefaults.newLook.edgeColor", "newEdgeColor");
		pick("betterDefaults.newLook.edgeWidth", "newEdgeWidth", [1, 2, 3, 4, 6, 8, 12].map((px) => [String(px), `${px} px`]));
		new Setting(el)
			.setName(t("betterDefaults.alignToGrid.name"))
			.setDesc(t("betterDefaults.alignToGrid.desc"))
			.addToggle((tg) => tg.setValue(ctx.settings.alignToGrid).onChange((v) => ctx.updateSettings({ alignToGrid: v })));
		const sizeSetting = (name: string, w: keyof BetterDefaultsSettings, h: keyof BetterDefaultsSettings) =>
			new Setting(el)
				.setName(name)
				.addText((tx) => {
					tx.inputEl.type = "number";
					tx.setValue(String(ctx.settings[w])).onChange((v) => ctx.updateSettings({ [w]: Number(v) }));
				})
				.addText((tx) => {
					tx.inputEl.type = "number";
					tx.setValue(String(ctx.settings[h])).onChange((v) => ctx.updateSettings({ [h]: Number(v) }));
				});
		sizeSetting(t("betterDefaults.textSize.name"), "textNodeWidth", "textNodeHeight").setDesc(t("betterDefaults.size.desc"));
		sizeSetting(t("betterDefaults.fileSize.name"), "fileNodeWidth", "fileNodeHeight").setDesc(t("betterDefaults.size.desc"));
		new Setting(el)
			.setName(t("betterDefaults.minSize.name"))
			.setDesc(t("betterDefaults.minSize.desc"))
			.addText((tx) => {
				tx.inputEl.type = "number";
				tx.setValue(String(ctx.settings.minNodeSize)).onChange((v) => ctx.updateSettings({ minNodeSize: Number(v) }));
			});
		new Setting(el)
			.setName(t("betterDefaults.fontScaling.name"))
			.setDesc(t("betterDefaults.fontScaling.desc"))
			.addToggle((tg) => tg.setValue(ctx.settings.disableFontScaling).onChange((v) => ctx.updateSettings({ disableFontScaling: v })));
		const customMs = new Setting(el)
			.setName(t("betterDefaults.doubleClickMs.name"))
			.setDesc(t("betterDefaults.doubleClickMs.desc"))
			.addText((tx) => {
				tx.inputEl.type = "number";
				tx.setValue(String(ctx.settings.doubleClickMs)).onChange((v) => ctx.updateSettings({ doubleClickMs: Number(v) }));
			});
		new Setting(el)
			.setName(t("betterDefaults.doubleClick.name"))
			.setDesc(t("betterDefaults.doubleClick.desc"))
			.addDropdown((d) =>
				d
					.addOption("fast", t("betterDefaults.doubleClick.fast", { ms: DOUBLE_CLICK_PRESETS.fast }))
					.addOption("regular", t("betterDefaults.doubleClick.regular", { ms: DOUBLE_CLICK_PRESETS.regular }))
					.addOption("slow", t("betterDefaults.doubleClick.slow", { ms: DOUBLE_CLICK_PRESETS.slow }))
					.addOption("custom", t("betterDefaults.doubleClick.custom"))
					.setValue(ctx.settings.doubleClickSpeed)
					.onChange((v) => {
						customMs.settingEl.toggle(v === "custom");
						void ctx.updateSettings({ doubleClickSpeed: v as DoubleClickSpeed });
					}),
			);
		// The custom value goes right below the speed choice, shown only for "custom".
		el.appendChild(customMs.settingEl);
		customMs.settingEl.toggle(ctx.settings.doubleClickSpeed === "custom");
	},
});
