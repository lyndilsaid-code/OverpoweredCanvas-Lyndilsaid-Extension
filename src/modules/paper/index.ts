import { Modal, Notice, Platform, Setting, normalizePath, setIcon, type App, type EventRef, type TFile } from "obsidian";
import { defineModule, type ModuleContext } from "../../core/module";
import { logError } from "../../core/log";
import { PAPER_FORMAT_IDS, PAPER_PATTERNS, type PaperFormatId, type PaperPattern, type PaperSpec } from "../../data/schema";
import type { Translate } from "../../i18n";
import type { CanvasLike } from "../../internals/types";
import { exportCanvasSvg, svgToPng } from "../image-export/exporter";
import { pagesHost } from "../pages/api";
import { isOffBoard, mutate } from "../shared";
import { paperHost } from "./api";
import { paperSpec } from "../../data/validate";
import { paperMm, pdfPageSize, sheetsFor, stackOrigin, stackSheets, type Box } from "./layout";

type Ctx = ModuleContext<PaperSettings>;

interface WebContentsLike {
	printToPDF(options: object): Promise<Uint8Array>;
}

function webContents(): WebContentsLike | null {
	const electron = (window as unknown as { electron?: { remote?: { getCurrentWebContents?(): WebContentsLike } } }).electron;
	return Platform.isDesktopApp ? (electron?.remote?.getCurrentWebContents?.() ?? null) : null;
}

/** Time for cards and images to finish drawing before the PDF is taken. */
const PRINT_SETTLE = 500;

/** The page of the canvas shown ("" = main page, or when pages are off). */
const pageShown = (canvas: CanvasLike) => pagesHost.api?.current(canvas) ?? "";

/** What lies on the board on the page shown (cards, drawings, groups), as one box. */
function contentBox(canvas: CanvasLike): { minX: number; minY: number; maxX: number; maxY: number } | null {
	let box: { minX: number; minY: number; maxX: number; maxY: number } | null = null;
	for (const n of canvas.nodes.values()) {
		if (isOffBoard(n)) continue;
		if (!box) box = { minX: n.x, minY: n.y, maxX: n.x + n.width, maxY: n.y + n.height };
		else {
			box.minX = Math.min(box.minX, n.x);
			box.minY = Math.min(box.minY, n.y);
			box.maxX = Math.max(box.maxX, n.x + n.width);
			box.maxY = Math.max(box.maxY, n.y + n.height);
		}
	}
	return box;
}

/**
 * The sheets of one canvas: a layer under everything on the board (under groups too), one stack of
 * sheets for the page shown, as many as its content reaches (and as many as were added by hand),
 * with a "+" to add one more below.
 */
class PaperLayer {
	private readonly el: HTMLElement;
	private frame = 0;
	sheets: Box[] = [];

	constructor(
		private readonly ctx: Ctx,
		private readonly canvas: CanvasLike,
		private readonly addPage: () => void,
	) {
		this.el = createDiv({ cls: "opc-paper-layer" });
		canvas.canvasEl.prepend(this.el);
		this.render();
	}

	destroy(): void {
		this.canvas.wrapperEl.win.cancelAnimationFrame(this.frame);
		this.el.remove();
		this.canvas.wrapperEl.removeClass("opc-paper");
	}

	schedule(): void {
		if (this.frame) return;
		this.frame = this.canvas.wrapperEl.win.requestAnimationFrame(() => {
			this.frame = 0;
			this.render();
		});
	}

	/** The stack of the page shown: stored, or placed around its content now (and stored). */
	stack(spec: PaperSpec): { x: number; y: number; count?: number } {
		const page = pageShown(this.canvas);
		const known = spec.stacks?.[page];
		if (known) return known;
		const placed = stackOrigin(contentBox(this.canvas));
		if (!this.canvas.readonly) {
			try {
				// Where the sheets are is part of the canvas, but placing them is no step of its own.
				this.ctx.data.root(this.canvas).set({ paper: { ...spec, stacks: { ...(spec.stacks ?? {}), [page]: placed } } }, { history: false });
			} catch (error) {
				logError("[overpowered-canvas] paper: placing the sheets", error);
			}
		}
		return placed;
	}

	/** The sheets of the page shown, as many as its content reaches and as were added. */
	compute(spec: PaperSpec): Box[] {
		const stack = this.stack(spec);
		const content = contentBox(this.canvas);
		const count = Math.max(stack.count ?? 1, sheetsFor(stack, spec, content ? content.maxY : null));
		return stackSheets(stack, spec, count);
	}

	render(): void {
		const spec = withDefaultLook(this.ctx.data.root(this.canvas).get().paper, this.ctx.settings.defaults);
		// The board may have been emptied and filled again (another file in this tab).
		if (this.el.parentElement !== this.canvas.canvasEl) this.canvas.canvasEl.prepend(this.el);
		this.el.empty();
		this.canvas.wrapperEl.toggleClass("opc-paper", !!spec);
		if (!spec) {
			this.sheets = [];
			return;
		}
		this.sheets = this.compute(spec);
		this.sheets.forEach((s, i) => {
			const sheet = this.el.createDiv({ cls: ["opc-paper-sheet", ...(spec.pattern ? [`opc-paper-${spec.pattern}`] : [])] });
			sheet.setCssProps({
				"--opc-sheet-x": `${s.x}px`,
				"--opc-sheet-y": `${s.y}px`,
				"--opc-sheet-w": `${s.width}px`,
				"--opc-sheet-h": `${s.height}px`,
				...(spec.ruleColor ? { "--opc-rule-color": spec.ruleColor } : {}),
				...(spec.ruleWidth ? { "--opc-rule-w": `${spec.ruleWidth}px` } : {}),
				...(spec.ruleGap ? { "--opc-rule-gap": `${(spec.ruleGap * 96) / 25.4}px` } : {}),
			});
			sheet.createDiv({ cls: "opc-paper-number", text: String(i + 1) });
		});
		const last = this.sheets[this.sheets.length - 1]!;
		if (!this.canvas.readonly) {
			const add = this.el.createEl("button", { cls: "opc-paper-add", attr: { "aria-label": this.ctx.t("paper.add") } });
			add.setCssProps({ "--opc-sheet-x": `${last.x}px`, "--opc-sheet-y": `${last.y + last.height + 16}px`, "--opc-sheet-w": `${last.width}px` });
			setIcon(add.createSpan(), "plus");
			add.createSpan({ text: this.ctx.t("paper.add") });
			add.addEventListener("pointerdown", (e) => e.stopPropagation());
			add.addEventListener("click", (e) => {
				e.preventDefault();
				e.stopPropagation();
				this.addPage();
			});
		}
	}
}

/** Choosing the page format of a canvas (or turning it off). */
/** A CSS color as #rrggbb (the color picker takes only that), or null. */
function hexOf(doc: Document, css: string): string | null {
	const g = doc.createElement("canvas").getContext("2d");
	if (!g || !css) return null;
	g.fillStyle = "#000000";
	g.fillStyle = css;
	const v = String(g.fillStyle);
	if (/^#[0-9a-f]{6}$/i.test(v)) return v;
	const m = /rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/.exec(v);
	return m ? `#${[m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, "0")).join("")}` : null;
}

class PaperModal extends Modal {
	private spec: PaperSpec;
	/** Closed by a button (its own answer) or not: closing otherwise keeps the changes made. */
	private answered = false;
	private changed = false;

	constructor(
		app: App,
		private readonly t: Translate,
		current: PaperSpec | undefined,
		private readonly onDone: (spec: PaperSpec | null) => void,
		/** For another view's sheets: without what is said about the board and the Infinite paper. */
		private readonly bare = false,
	) {
		super(app);
		const { stacks: _stacks, ...rest } = current ?? { format: "A4" as const };
		this.spec = { ...rest, format: current?.format ?? "A4" };
	}

	override onOpen(): void {
		this.render();
	}

	override onClose(): void {
		// Closed with × or a tap outside after changing a color or the ruling: those changes stay.
		if (!this.answered && this.changed) this.onDone(this.spec);
	}

	private render(): void {
		const { t } = this;
		this.contentEl.empty();
		this.setTitle(t("paper.title"));
		if (!this.bare) this.contentEl.createEl("p", { cls: "setting-item-description", text: t("paper.help") });
		new Setting(this.contentEl).setName(t("paper.format")).addDropdown((d) => {
			for (const id of PAPER_FORMAT_IDS) d.addOption(id, id === "custom" ? t("paper.custom") : `${id} (${Math.round(paperMm({ format: id }).width)} × ${Math.round(paperMm({ format: id }).height)} mm)`);
			d.setValue(this.spec.format).onChange((v) => {
				this.spec = { ...this.spec, format: v as PaperFormatId };
				this.changed = true;
				this.render();
			});
		});
		new Setting(this.contentEl).setName(t("paper.landscape")).addToggle((tg) =>
			tg.setValue(!!this.spec.landscape).onChange((v) => {
				this.spec = { ...this.spec, landscape: v || undefined };
				this.changed = true;
			}),
		);
		new Setting(this.contentEl).setName(t("paper.pattern")).addDropdown((d) => {
			d.addOption("", t("paper.pattern.plain"));
			for (const id of PAPER_PATTERNS) d.addOption(id, t(`paper.pattern.${id}`));
			d.setValue(this.spec.pattern ?? "").onChange((v) => {
				this.spec = { ...this.spec, pattern: (v || undefined) as PaperPattern | undefined };
				this.changed = true;
				this.render();
			});
		});
		// Colors and size of the ruling, and the desk around the sheets in the Infinite paper.
		// The colors shown are the ones in use: the theme's own until one is picked.
		const css = getComputedStyle(this.contentEl.doc.body);
		const dark = this.contentEl.doc.body.hasClass("theme-dark");
		const color = (key: "ruleColor" | "desk", label: string, fallback: string) =>
			new Setting(this.contentEl)
				.setName(label)
				.addColorPicker((c) =>
					c.setValue(this.spec[key] ?? fallback).onChange((v) => {
						this.spec = { ...this.spec, [key]: v };
						this.changed = true;
					}),
				)
				.addExtraButton((b) =>
					b
						.setIcon("rotate-ccw")
						.setTooltip(t("paper.themeColor"))
						.onClick(() => {
							const { [key]: _drop, ...rest } = this.spec;
							this.spec = rest as PaperSpec;
							this.changed = true;
							this.render();
						}),
				);
		if (this.spec.pattern) {
			color("ruleColor", t("paper.ruleColor"), hexOf(this.contentEl.doc, css.getPropertyValue("--background-modifier-border").trim()) ?? "#b0b0b0");
			const slider = (key: "ruleWidth" | "ruleGap", label: string, min: number, max: number, step: number, fallback: number) =>
				new Setting(this.contentEl).setName(label).addSlider((sl) =>
					sl
						.setLimits(min, max, step)
						.setDynamicTooltip()
						.setValue(this.spec[key] ?? fallback)
						.onChange((v) => {
							this.spec = { ...this.spec, [key]: v };
							this.changed = true;
						}),
				);
			slider("ruleWidth", t("paper.ruleWidth"), 0.5, 6, 0.5, 1);
			slider("ruleGap", t("paper.ruleGap"), 2, 30, 1, 5);
		}
		color("desk", t(this.bare ? "gridPages.desk" : "paper.desk"), dark ? "#111111" : "#c9c9c9");
		new Setting(this.contentEl)
			.setName(t("paper.single"))
			.setDesc(this.bare ? "" : t("paper.single.desc"))
			.addToggle((tg) =>
				tg.setValue(!!this.spec.single).onChange((v) => {
					this.spec = { ...this.spec, single: v || undefined };
					this.changed = true;
				}),
			);
		new Setting(this.contentEl)
			.setName(t("paper.free"))
			.setDesc(t(this.bare ? "gridPages.free.desc" : "paper.free.desc"))
			.addToggle((tg) =>
				tg.setValue(!!this.spec.free).onChange((v) => {
					this.spec = { ...this.spec, free: v || undefined };
					this.changed = true;
				}),
			);
		if (this.spec.format === "custom") {
			const size = paperMm(this.spec);
			const mm = (key: "width" | "height", label: string) =>
				new Setting(this.contentEl).setName(label).addText((tx) => {
					tx.inputEl.type = "number";
					tx.setValue(String(Math.round(size[key]))).onChange((v) => {
						const n = Number(v);
						if (n >= 50 && n <= 2000) {
							this.spec = { ...this.spec, [key]: n };
							this.changed = true;
						}
					});
				});
			mm("width", t("paper.width"));
			mm("height", t("paper.height"));
		}
		new Setting(this.contentEl)
			.addButton((b) =>
				b.setButtonText(t(this.bare ? "gridPages.toEndless" : "paper.off")).onClick(() => {
					this.answered = true;
					this.onDone(null);
					this.close();
				}),
			)
			.addButton((b) =>
				b
					.setButtonText(t("paper.use"))
					.setCta()
					.onClick(() => {
						this.answered = true;
						this.onDone(this.spec);
						this.close();
					}),
			);
	}
}

/**
 * Page format: a canvas can show sheets of paper (A3, A4, A5, Letter, Legal or a size of its own,
 * portrait or landscape) instead of an endless board. Everything is placed on and across the
 * sheets as usual; a stack grows as the content goes down and with the "+" below it. Each page of
 * the canvas (Pages) has a stack of its own in the same format. The sheets export to PDF, one PDF
 * page per sheet (desktop), or to one picture per sheet.
 */
interface PaperSettings {
	/** The look new page formats start with, and the ruling and desk of those without their own. */
	defaults: PaperSpec | null;
}

/** The parts of the default look a canvas's own page format falls back to. */
const LOOK_KEYS = ["desk", "ruleColor", "ruleWidth", "ruleGap"] as const;

/** `spec` with the default look where it has none of its own. */
export function withDefaultLook(spec: PaperSpec | undefined, defaults: PaperSpec | null): PaperSpec | undefined {
	if (!spec || !defaults) return spec;
	const out: PaperSpec = { ...spec };
	for (const k of LOOK_KEYS) if (out[k] === undefined && defaults[k] !== undefined) (out as unknown as Record<string, unknown>)[k] = defaults[k];
	return out;
}

export const paperModule = defineModule<PaperSettings>({
	id: "paper",
	name: "paper.name",
	description: "paper.desc",
	group: "navigation",
	defaultEnabled: true,
	defaultSettings: { defaults: null },
	sanitizeSettings: (raw) => {
		const r = (raw ?? {}) as { defaults?: unknown };
		const d = r.defaults ? paperSpec(r.defaults) : undefined;
		if (!d) return { defaults: null };
		const { stacks: _stacks, ...rest } = d;
		return { defaults: rest };
	},

	enable(ctx) {
		const layers = new Map<CanvasLike, PaperLayer>();
		const t = ctx.t;

		const addPage = (canvas: CanvasLike, quiet = false): Box | null => {
			const layer = layers.get(canvas);
			const spec = ctx.data.root(canvas).get().paper;
			if (!layer || !spec || canvas.readonly) return null;
			const stack = layer.stack(spec);
			const page = pageShown(canvas);
			const count = Math.max(stack.count ?? 1, layer.sheets.length) + 1;
			mutate(ctx, canvas, () => ctx.data.root(canvas).set({ paper: { ...spec, stacks: { ...(spec.stacks ?? {}), [page]: { x: stack.x, y: stack.y, count } } } }));
			layer.render();
			const last = layer.sheets[layer.sheets.length - 1];
			if (last && !quiet) canvas.zoomToBbox({ minX: last.x - 40, minY: last.y - 40, maxX: last.x + last.width + 40, maxY: last.y + last.height + 40 });
			ctx.events.emit("paper-changed", canvas);
			return last ?? null;
		};

		/** Removes sheets added by hand below the content (at least one stays). */
		const removePage = (canvas: CanvasLike) => {
			const spec = ctx.data.root(canvas).get().paper;
			const layer = layers.get(canvas);
			if (!spec || !layer || canvas.readonly) return;
			const stack = layer.stack(spec);
			const content = contentBox(canvas);
			const needed = sheetsFor(stack, spec, content ? content.maxY : null);
			const now = Math.max(stack.count ?? 1, layer.sheets.length);
			if (now <= needed) return new Notice(t("paper.removeNotEmpty"));
			const page = pageShown(canvas);
			mutate(ctx, canvas, () => ctx.data.root(canvas).set({ paper: { ...spec, stacks: { ...(spec.stacks ?? {}), [page]: { x: stack.x, y: stack.y, count: now - 1 } } } }));
			layer.render();
			ctx.events.emit("paper-changed", canvas);
		};

		const setUp = (canvas: CanvasLike) => {
			const current = ctx.data.root(canvas).get().paper;
			new PaperModal(ctx.app, t, current ?? ctx.settings.defaults ?? undefined, (spec) => {
				// A new size keeps where the stacks are (their top-left corners) and the sheets added.
				mutate(ctx, canvas, () => ctx.data.root(canvas).set({ paper: spec ? { ...spec, ...(current?.stacks ? { stacks: current.stacks } : {}) } : undefined }));
				layers.get(canvas)?.render();
				const sheet = layers.get(canvas)?.sheets[0];
				if (sheet) canvas.zoomToBbox({ minX: sheet.x - 40, minY: sheet.y - 40, maxX: sheet.x + sheet.width + 40, maxY: sheet.y + sheet.height + 40 });
				ctx.events.emit("paper-changed", canvas);
			}).open();
		};

		/** A path next to the canvas, named after it, that doesn't exist yet ("" ext: a folder). */
		const freePath = (file: TFile, ext: string, suffix = "") => {
			const folder = file.parent && !file.parent.isRoot() ? `${file.parent.path}/` : "";
			const dot = ext ? `.${ext}` : "";
			let path = normalizePath(`${folder}${file.basename}${suffix}${dot}`);
			for (let i = 2; ctx.app.vault.getAbstractFileByPath(path); i++) path = normalizePath(`${folder}${file.basename}${suffix} ${i}${dot}`);
			return path;
		};

		/** Each sheet of the page shown, as an SVG of exactly that part of the board. */
		const sheetSvgs = async (canvas: CanvasLike) => {
			const layer = layers.get(canvas);
			const out: { svg: string; width: number; height: number }[] = [];
			for (const s of layer?.sheets ?? []) {
				const r = await exportCanvasSvg(canvas, { scope: "all", transparent: false, privacy: false, watermark: false, scale: 1, padding: 0, region: { minX: s.x, minY: s.y, maxX: s.x + s.width, maxY: s.y + s.height } }, "");
				if (r) out.push(r);
			}
			return out;
		};

		const exportPdf = async (canvas: CanvasLike) => {
			const spec = ctx.data.root(canvas).get().paper;
			const file = canvas.view.file;
			const contents = webContents();
			if (!spec || !file) return;
			if (!contents) return exportImages(canvas);
			const notice = new Notice(t("paper.pdf.working"), 0);
			const doc = canvas.wrapperEl.doc;
			const root = doc.body.createDiv({ cls: "print opc-paper-print" });
			const urls: string[] = [];
			try {
				const svgs = await sheetSvgs(canvas);
				for (const r of svgs) {
					const sheet = root.createDiv({ cls: "opc-paper-print-sheet" });
					// Each sheet as a sharp picture (about 240 dpi): drawn exactly as the image export
					// draws the board, which the PDF printer can't do from the live layout.
					const png = await svgToPng(r, 2.5);
					const img = sheet.createEl("img", { attr: { alt: "" } });
					img.src = URL.createObjectURL(png);
					urls.push(img.src);
					await img.decode().catch(() => undefined);
				}
				await new Promise((res) => window.setTimeout(res, PRINT_SETTLE));
				const pdf = await contents.printToPDF({ pageSize: pdfPageSize(spec), printBackground: true, margins: { marginType: "none" }, preferCSSPageSize: false });
				const path = freePath(file, "pdf");
				await ctx.app.vault.createBinary(path, pdf.buffer.slice(pdf.byteOffset, pdf.byteOffset + pdf.byteLength) as ArrayBuffer);
				new Notice(t("paper.pdf.done", { path, count: String(svgs.length) }));
				ctx.events.emit("paper-exported", canvas, path);
			} catch (error) {
				logError("[overpowered-canvas] paper: PDF", error);
				new Notice(t("paper.pdf.failed"));
			} finally {
				notice.hide();
				root.remove();
				for (const u of urls) URL.revokeObjectURL(u);
			}
		};

		/** One picture per sheet, in a folder next to the canvas (where there is no PDF printing). */
		const exportImages = async (canvas: CanvasLike) => {
			const file = canvas.view.file;
			if (!file) return;
			const notice = new Notice(t("paper.images.working"), 0);
			try {
				const svgs = await sheetSvgs(canvas);
				const folder = freePath(file, "", ` ${t("paper.images.folder")}`);
				await ctx.app.vault.createFolder(folder);
				let i = 0;
				for (const r of svgs) {
					const png = await svgToPng(r, 2);
					await ctx.app.vault.createBinary(normalizePath(`${folder}/${String(++i).padStart(2, "0")}.png`), await png.arrayBuffer());
				}
				new Notice(t("paper.images.done", { path: folder, count: String(i) }));
				ctx.events.emit("paper-exported", canvas, folder);
			} catch (error) {
				logError("[overpowered-canvas] paper: images", error);
				new Notice(t("paper.pdf.failed"));
			} finally {
				notice.hide();
			}
		};

		ctx.onCanvas((canvas) => {
			layers.set(canvas, new PaperLayer(ctx, canvas, () => addPage(canvas)));
			return () => {
				layers.get(canvas)?.destroy();
				layers.delete(canvas);
			};
		});
		const schedule = (canvas: CanvasLike) => layers.get(canvas)?.schedule();
		ctx.on("node-moved", (n) => schedule(n.canvas));
		ctx.on("node-added", (n) => schedule(n.canvas));
		ctx.on("node-removed", (n) => schedule(n.canvas));
		ctx.on("data-load", schedule);
		ctx.on("history-apply", schedule);
		ctx.on("readonly-change", schedule);
		const ws = ctx.app.workspace as unknown as { on(name: string, cb: (canvas: CanvasLike) => void): EventRef };
		ctx.registerEvent(ws.on("overpowered-canvas:page-shown", (canvas) => schedule(canvas)));
		ctx.registerEvent(ws.on("overpowered-canvas:branch-moved", (canvas) => schedule(canvas)));

		const command = (id: string, name: string, icon: string, can: (canvas: CanvasLike) => boolean, run: (canvas: CanvasLike) => void) =>
			ctx.addCommand({
				id,
				name,
				icon,
				checkCallback: (checking) => {
					const canvas = ctx.activeCanvas();
					if (!canvas || !can(canvas)) return false;
					if (!checking) run(canvas);
					return true;
				},
			});
		const hasPaper = (c: CanvasLike) => !!ctx.data.root(c).get().paper;
		command("set-up", t("paper.command"), "file-text", (c) => !c.readonly, setUp);
		command("add-page", t("paper.add"), "file-plus", (c) => hasPaper(c) && !c.readonly, (c) => void addPage(c));
		paperHost.api = {
			pick: (current, done) => new PaperModal(ctx.app, t, current ?? ctx.settings.defaults ?? undefined, done, true).open(),
			look: (spec) => withDefaultLook(spec, ctx.settings.defaults) ?? spec,
			spec: (canvas) => withDefaultLook(ctx.data.root(canvas).get().paper, ctx.settings.defaults),
			sheets: (canvas) => {
				const spec = ctx.data.root(canvas).get().paper;
				const layer = layers.get(canvas);
				return spec && layer ? layer.compute(spec) : [];
			},
			sheetsOf: (canvas, page, count) => {
				const spec = ctx.data.root(canvas).get().paper;
				const stack = spec?.stacks?.[page];
				return spec && stack ? stackSheets(stack, spec, Math.max(stack.count ?? 1, count, 1)) : [];
			},
			addSheet: (canvas, quiet) => addPage(canvas, quiet),
			setUp: (canvas) => setUp(canvas),
		};
		ctx.register(() => (paperHost.api = null));
		command("remove-page", t("paper.remove"), "file-minus", (c) => hasPaper(c) && !c.readonly, removePage);
		command("export-pdf", t(Platform.isDesktopApp ? "paper.pdf.command" : "paper.images.command"), "file-output", hasPaper, (c) => void exportPdf(c));
		ctx.register(() => {
			layers.forEach((l) => l.destroy());
			layers.clear();
		});
	},

	renderSettings(el, ctx) {
		const d = ctx.settings.defaults;
		const summary = d ? `${d.format}${d.landscape ? " ↔" : ""}${d.pattern ? ` · ${ctx.t(`paper.pattern.${d.pattern}`)}` : ""}` : ctx.t("paper.defaults.none");
		new Setting(el)
			.setName(ctx.t("paper.defaults.name"))
			.setDesc(`${ctx.t("paper.defaults.desc")} (${summary})`)
			.addButton((b) =>
				b.setButtonText(ctx.t("paper.defaults.edit")).onClick(() =>
					new PaperModal(ctx.app, ctx.t, ctx.settings.defaults ?? undefined, (spec) => {
						const { stacks: _stacks, ...rest } = spec ?? ({} as PaperSpec);
						void ctx.updateSettings({ defaults: spec ? (rest as PaperSpec) : null }).then(() => {
							el.empty();
							paperModule.renderSettings?.(el, ctx);
						});
					}).open(),
				),
			);
	}
});
