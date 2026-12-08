/**
 * Infinite paper (Lyndilsaid Extension, Part 3): a view of the canvas made for drawing, with a zoom
 * far deeper than the board's. Phase 1: the camera, the renderer and the pen. Off by default while
 * it is being built; see view.ts.
 */
import { addIcon, Setting, setIcon, setTooltip } from "obsidian";
import { defineModule, type ModuleContext } from "../../core/module";
import { logError } from "../../core/log";
import type { CanvasLike } from "../../internals/types";
import { infinitePaperHost } from "./api";
import type { PaperCamera } from "./render";
import { InfinitePaper } from "./view";

interface Settings {
	/** How much one tap on the zoom buttons zooms (in and back out by the same amount). */
	zoomStep: number;
}

const ZOOM_STEPS = [1.6, 2, 4, 10];

/** Its icon: a board with the infinity sign on it (a place to work without edges, not only to draw). */
export const PAPER_ICON = "opc-infinite-board";
const PAPER_SVG =
	'<g fill="none" stroke="currentColor" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"><rect x="8" y="10" width="84" height="62" rx="7"/><path d="M50 72v12M34 92l16-8 16 8"/><path d="M50 41c-5-7-9-11-15-11a11 11 0 0 0 0 22c6 0 10-4 15-11s9-11 15-11a11 11 0 0 1 0 22c-6 0-10-4-15-11z" stroke-width="7"/></g>';

export const infinitePaperModule = defineModule<Settings>({
	id: "infinite-paper",
	name: "infinitePaper.name",
	description: "infinitePaper.desc",
	group: "extension",
	defaultEnabled: false,
	defaultSettings: { zoomStep: 1.6 },
	dependsOn: ["drawing"],
	sanitizeSettings: (raw) => {
		const v = Number((raw as Partial<Settings> | undefined)?.zoomStep);
		return { zoomStep: ZOOM_STEPS.includes(v) ? v : 1.6 };
	},

	enable(ctx: ModuleContext<Settings>) {
		addIcon(PAPER_ICON, PAPER_SVG);
		const papers = new Map<CanvasLike, InfinitePaper>();

		/** The view of each note is kept on this device. */
		const key = (canvas: CanvasLike) => `opc-paper|${ctx.app.vault.getName()}|${canvas.view?.file?.path ?? ""}`;
		const timers = new Map<CanvasLike, number>();
		const store = (canvas: CanvasLike, cam: PaperCamera) => {
			try {
				window.localStorage.setItem(key(canvas), JSON.stringify(cam));
			} catch {
				// Storage can be off: the view is just not remembered.
			}
		};
		const load = (canvas: CanvasLike): PaperCamera | null => {
			try {
				const raw = JSON.parse(window.localStorage.getItem(key(canvas)) ?? "null") as Partial<PaperCamera> | null;
				return raw && typeof raw.cx === "number" && typeof raw.cy === "number" && typeof raw.z === "number" ? { cx: raw.cx, cy: raw.cy, z: raw.z } : null;
			} catch {
				return null;
			}
		};

		const close = (canvas: CanvasLike) => {
			const paper = papers.get(canvas);
			if (!paper) return;
			papers.delete(canvas);
			window.clearTimeout(timers.get(canvas));
			timers.delete(canvas);
			store(canvas, paper.camera());
			paper.destroy();
			canvas.wrapperEl.removeClass("opc-paper-open");
		};

		const open = (canvas: CanvasLike) => {
			if (papers.has(canvas)) return;
			try {
				canvas.wrapperEl.addClass("opc-paper-open");
				const paper = new InfinitePaper(
					ctx.app,
					ctx as unknown as ModuleContext<object>,
					canvas,
					{
						close: () => close(canvas),
						moved: (cam) => {
							window.clearTimeout(timers.get(canvas));
							timers.set(canvas, window.setTimeout(() => store(canvas, cam), 600));
						},
					},
					load(canvas),
				);
				papers.set(canvas, paper);
			} catch (e) {
				canvas.wrapperEl.removeClass("opc-paper-open");
				logError("infinite-paper: open", e);
			}
		};

		const toggle = (canvas: CanvasLike) => (papers.has(canvas) ? close(canvas) : open(canvas));

		const changed = (canvas: CanvasLike | undefined) => {
			if (canvas) papers.get(canvas)?.boardChanged();
		};
		ctx.on("node-set-data", (n) => changed(n.canvas));
		ctx.on("node-extra-change", (n) => changed(n.canvas));
		ctx.on("node-added", (n) => changed(n.canvas));
		ctx.on("node-removed", (n) => changed(n.canvas));
		ctx.on("node-moved", (n) => changed(n.canvas));
		ctx.on("data-load", (c) => changed(c));
		ctx.on("history-apply", (c) => changed(c));
		ctx.registerEvent(ctx.app.workspace.on("css-change", () => papers.forEach((p) => p.refresh())));

		ctx.register(() => [...papers.keys()].forEach(close));
		infinitePaperHost.paper = (canvas) => papers.get(canvas) ?? null;
		ctx.register(() => {
			infinitePaperHost.paper = null;
		});

		ctx.addCommand({
			id: "toggle",
			name: ctx.t("infinitePaper.toggle"),
			icon: PAPER_ICON,
			checkCallback: (checking) => {
				const canvas = ctx.activeCanvas();
				if (!canvas) return false;
				if (!checking) toggle(canvas);
				return true;
			},
		});

		// A button in the canvas's side bar (touch). Registered last: it runs at once for open canvases.
		ctx.onCanvas((canvas) => {
			const controls = canvas.wrapperEl.querySelector(".canvas-controls");
			const group = controls?.createDiv({ cls: "canvas-control-group mod-raised opc-paper-control" });
			const item = group?.createDiv({ cls: "canvas-control-item", attr: { "aria-label": ctx.t("infinitePaper.toggle"), "data-tooltip-position": "left" } });
			if (item) {
				setIcon(item, PAPER_ICON);
				setTooltip(item, ctx.t("infinitePaper.toggle"), { placement: "left" });
				item.addEventListener("click", () => toggle(canvas));
			}
			return () => {
				group?.remove();
				close(canvas);
			};
		});
	},

	renderSettings(el, ctx) {
		new Setting(el)
			.setName(ctx.t("infinitePaper.zoomStep.name"))
			.setDesc(ctx.t("infinitePaper.zoomStep.desc"))
			.addDropdown((d) => {
				for (const k of ZOOM_STEPS) d.addOption(String(k), `×${k}`);
				d.setValue(String(ctx.settings.zoomStep)).onChange((v) => void ctx.updateSettings({ zoomStep: Number(v) }));
			});
	},
});
