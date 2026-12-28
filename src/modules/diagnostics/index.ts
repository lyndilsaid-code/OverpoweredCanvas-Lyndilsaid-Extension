import { Notice, Platform, Setting, TFile, apiVersion, normalizePath, type Workspace } from "obsidian";
import { defineModule } from "../../core/module";
import { EVENT_PREFIX } from "../../core/events";
import { recentSpans, setLogSink } from "../../core/log";
import { getActiveCanvas } from "../../internals/guards";
import { probeCanvasInternals } from "../../internals/probe";
import type { CanvasLike } from "../../internals/types";
import { tabLines } from "../../core/tab-titles";
import { describe, formatLog, LogBuffer } from "./log";
import { benchmarkViewport, frameStats, type FrameStats } from "./stats";
import { checkBars } from "./bars-check";
import { PenCheck } from "./pen-check";

interface DiagnosticsSettings {
	benchmarkFrames: number;
	/** Keep error reports, plugin events and board input in a log that can be copied or saved. */
	log: boolean;
	/** Also write the log to a note every few seconds, so it survives a restart. */
	persist: boolean;
	/** A small panel on screen with the latest touches and what each gesture was taken for. */
	touchPanel: boolean;
	/** 2: diagnostics always on (module, log and the log note), set once for everyone. */
	version: number;
}

const LOG_SIZE = 3000;
/** Lines the on-screen touch panel shows. */
const PANEL_LINES = 10;
/** Events that fire for every frame of a drag: left out of the log. */
const NOISY = new Set(["node-moved", "node-changed", "edge-changed", "viewport-changed", "data-requested"]);
const LOG_NOTE = "Debug log.md";
const PREVIOUS_NOTE = "Debug log (previous).md";
const BARS_NOTE = "Bars check.md";
/** Written by itself after the app stopped answering for a while. */
const FROZEN_NOTE = "Debug log (freeze).md";

/**
 * Developer tools. Also the reference module: it touches nothing in the canvas except the
 * viewport during a benchmark, which it restores afterwards.
 */
export const diagnosticsModule = defineModule<DiagnosticsSettings>({
	id: "diagnostics",
	name: "diagnostics.name",
	description: "diagnostics.desc",
	group: "developer",
	// Always on: the owner wants every report in the log without turning anything on.
	defaultEnabled: true,
	defaultSettings: { benchmarkFrames: 300, log: true, persist: true, touchPanel: false, version: 2 },
	sanitizeSettings: (raw, defaults) => {
		const r = (raw ?? {}) as Partial<DiagnosticsSettings>;
		const frames = r.benchmarkFrames;
		return {
			benchmarkFrames: typeof frames === "number" && frames >= 30 && frames <= 5000 ? Math.round(frames) : defaults.benchmarkFrames,
			// Before version 2 the log and its note could be off: turned on once.
			log: r.version === 2 && typeof r.log === "boolean" ? r.log : defaults.log,
			persist: r.version === 2 && typeof r.persist === "boolean" ? r.persist : defaults.persist,
			touchPanel: typeof r.touchPanel === "boolean" ? r.touchPanel : defaults.touchPanel,
			version: 2,
		};
	},

	enable(ctx) {
		const requireCanvas = (): CanvasLike | null => {
			const canvas = getActiveCanvas(ctx.app);
			if (!canvas) new Notice(ctx.t("diagnostics.noCanvas"));
			return canvas;
		};

		ctx.addCommand({
			id: "copy-internals-report",
			name: ctx.t("diagnostics.cmd.report"),
			callback: async () => {
				if (!requireCanvas()) return;
				await navigator.clipboard.writeText(JSON.stringify(probeCanvasInternals(ctx.app), null, 1));
				new Notice(ctx.t("diagnostics.report.copied"));
			},
		});

		ctx.addCommand({
			id: "copy-active-patches",
			name: ctx.t("diagnostics.cmd.listPatches"),
			callback: async () => {
				const patches = ctx.inspect.patches();
				await navigator.clipboard.writeText(JSON.stringify({ activeModules: ctx.inspect.activeModules(), patches }, null, 1));
				new Notice(ctx.t("diagnostics.patches.copied", { count: patches.length }));
			},
		});

		// ---- Debug log ------------------------------------------------------------------------
		const buffer = new LogBuffer(LOG_SIZE);
		const app = ctx.app;
		const notePath = (name: string) => normalizePath(`${ctx.filesFolder()}/${name}`);
		const header = (): Record<string, string> => ({
			date: new Date().toISOString(),
			app: apiVersion,
			plugin: (app as unknown as { plugins?: { plugins?: Record<string, { manifest?: { version?: string } }> } }).plugins?.plugins?.["overpoweredcanvas-lyndilsaid-extension"]?.manifest?.version ?? "?",
			platform: `${Platform.isIosApp ? "iOS" : Platform.isAndroidApp ? "Android" : Platform.isMacOS ? "macOS" : Platform.isWin ? "Windows" : Platform.isLinux ? "Linux" : "?"}${Platform.isTablet ? " tablet" : Platform.isPhone ? " phone" : ""}`,
			screen: `${window.innerWidth}x${window.innerHeight} @${window.devicePixelRatio}`,
			// The canvas in front: which views are open over it and whether its bars show (10 Dec:
			// the bars were gone, even after a restart, and the log could not say why).
			canvas: canvasState(),
			// Each tab: what it holds and what its title shows (26 Dec: empty titles, tabs that never opened).
			tabs: `\n  ${tabLines(app).join("\n  ")}`,
		});
		const canvasState = (): string => {
			try {
				return canvasStateOf();
			} catch (e) {
				return `could not read (${String(e)})`;
			}
		};
		const canvasStateOf = (): string => {
			const canvas = ctx.activeCanvas();
			if (!canvas) return "none";
			const w = canvas.wrapperEl;
			const classes = [...w.classList].filter((c) => c.startsWith("opc-") || c.startsWith("is-")).join(" ");
			const shown = (el: HTMLElement | null | undefined) => {
				if (!el) return "missing";
				if (!el.isConnected) return "detached";
				const cs = el.win.getComputedStyle(el);
				const r = el.getBoundingClientRect();
				return `${cs.display === "none" ? "display none" : cs.visibility !== "visible" ? `visibility ${cs.visibility}` : "shown"} ${Math.round(r.width)}x${Math.round(r.height)} at ${Math.round(r.left)},${Math.round(r.top)} z ${cs.zIndex} zoom ${(cs as unknown as { zoom?: string }).zoom ?? "?"}`;
			};
			const views = [...w.children].map((c) => (c.getAttribute("class") ?? "").split(" ")[0]).filter((c) => c?.startsWith("opc-")).join(" ");
			return `${canvas.view?.file?.path ?? "?"} | classes: ${classes} | views: ${views} | bottom bar: ${shown(canvas.cardMenuEl)} | side bar: ${shown(canvas.canvasControlsEl)}${canvas.readonly ? " | read-only" : ""}`;
		};
		let dirty = false;
		let saveTimer = 0;
		const writeNote = async (path: string, text: string) => {
			const folder = normalizePath(ctx.filesFolder());
			if (!app.vault.getAbstractFileByPath(folder)) await app.vault.createFolder(folder).catch(() => undefined);
			const file = app.vault.getAbstractFileByPath(path);
			if (file instanceof TFile) await app.vault.modify(file, text);
			else await app.vault.create(path, text);
			return app.vault.getAbstractFileByPath(path);
		};
		const persistSoon = () => {
			if (!ctx.settings.persist || saveTimer) return;
			saveTimer = window.setTimeout(() => {
				saveTimer = 0;
				if (!dirty) return;
				dirty = false;
				void writeNote(notePath(LOG_NOTE), formatLog(buffer.all(), header())).catch(() => undefined);
			}, 5000);
		};
		// The touch panel: the latest touches and gesture decisions, on screen, never in the way of a finger.
		let panel: HTMLElement | null = null;
		const panelLines: string[] = [];
		const showPanel = (line: string) => {
			if (!ctx.settings.touchPanel) {
				panel?.remove();
				panel = null;
				return;
			}
			if (!panel) panel = document.body.createDiv({ cls: "opc-touch-panel" });
			const d = new Date();
			panelLines.push(`${String(d.getSeconds()).padStart(2, "0")}.${String(Math.floor(d.getMilliseconds() / 100))} ${line}`);
			if (panelLines.length > PANEL_LINES) panelLines.splice(0, panelLines.length - PANEL_LINES);
			panel.setText(panelLines.join("\n"));
		};
		ctx.register(() => panel?.remove());
		let inside = false;
		const record = (level: string, args: unknown[]) => {
			if (inside) return;
			if (level === "input" || level === "trace") {
				try {
					showPanel(args.map((a) => describe(a)).join(" "));
				} catch {
					// The panel must never break the caller.
				}
			}
			if (!ctx.settings.log) return;
			inside = true;
			try {
				buffer.add(level, args.map((a) => describe(a)).join(" "));
				dirty = true;
				persistSoon();
			} catch {
				// Logging must never break the caller.
			} finally {
				inside = false;
			}
		};
		// The plugin's own error reports, uncaught errors and failed promises.
		setLogSink((level, args) => record(level, args));
		const onError = (e: ErrorEvent) => record("error", ["uncaught", e.error ?? e.message, `${e.filename}:${e.lineno}`]);
		const onRejection = (e: PromiseRejectionEvent) => record("error", ["unhandled rejection", e.reason]);
		window.addEventListener("error", onError);
		window.addEventListener("unhandledrejection", onRejection);
		ctx.register(() => {
			setLogSink(null);
			window.removeEventListener("error", onError);
			window.removeEventListener("unhandledrejection", onRejection);
			if (saveTimer) window.clearTimeout(saveTimer);
		});
		// The plugin's own events (tools switched on and off, layouts, drops…).
		ctx.patch("workspace.trigger (debug log)", app.workspace, {
			trigger: (next) =>
				function (this: Workspace, name: string, ...data: unknown[]) {
					if (name.startsWith(EVENT_PREFIX) && !NOISY.has(name.slice(EVENT_PREFIX.length))) record("event", [name.slice(EVENT_PREFIX.length), ...data]);
					return next.call(this, name, ...data);
				},
		});
		// Pen and finger input, wherever it lands: where each press landed (and how large it was),
		// how it ended and how far it moved. "copy" marks the copies sent by navigation speed.
		const presses = new Map<number, { x: number; y: number; at: number; moves: number; lastX: number; lastY: number }>();
		const VIEWS: [string, string][] = [
			[".opc-toc", "grid"],
			[".opc-columns", "columns"],
			[".opc-imap", "map"],
			[".canvas-wrapper", "board"],
			[".workspace-leaf-content", "view"],
		];
		const where = (target: HTMLElement | null) => VIEWS.find(([sel]) => target?.closest?.(sel))?.[1] ?? "outside";
		const onPointer = (e: PointerEvent) => {
			if (e.pointerType === "mouse") return;
			const id = `${e.pointerType}#${e.pointerId}${e.isTrusted ? "" : " copy"}`;
			if (e.type === "pointermove") {
				const p = presses.get(e.pointerId);
				// Navigation speed swallows the real moves and ups of fingers and sends copies: count those too.
				if (p) {
					p.moves++;
					p.lastX = e.clientX;
					p.lastY = e.clientY;
				}
				return;
			}
			const target = e.target as HTMLElement | null;
			if (e.type === "pointerdown") {
				if (e.isTrusted) presses.set(e.pointerId, { x: e.clientX, y: e.clientY, at: Date.now(), moves: 0, lastX: e.clientX, lastY: e.clientY });
				record("input", ["down", id, e.isPrimary ? "first" : "more", `size ${Math.round(e.width)}x${Math.round(e.height)}`, `at ${Math.round(e.clientX)},${Math.round(e.clientY)}`, where(target), `on ${describe(target)}`, `fingers ${presses.size}`]);
				return;
			}
			const p = presses.get(e.pointerId);
			presses.delete(e.pointerId);
			const went = p ? `after ${Date.now() - p.at} ms, ${p.moves} moves, moved ${Math.round(p.lastX - p.x)},${Math.round(p.lastY - p.y)}` : "";
			record("input", [e.type === "pointerup" ? "up" : "CANCEL", id, where(target), went]);
			// 26 Dec: the three dots did nothing: did a menu come, and from which view?
			if (e.type === "pointerup" && target?.closest?.(".view-action, .view-actions .clickable-icon")) {
				const name = target.closest(".clickable-icon")?.getAttribute("aria-label") ?? "";
				window.setTimeout(() => {
					const menu = document.querySelector(".menu");
					record("trace", [`tab button "${name}" in ${front()}: ${menu ? `menu with ${menu.querySelectorAll(".menu-item").length} entries` : "no menu came"}`]);
				}, 450);
			}
		};
		const POINTER_TYPES = ["pointerdown", "pointermove", "pointerup", "pointercancel"];
		for (const type of POINTER_TYPES) window.addEventListener(type, onPointer as EventListener, true);
		ctx.register(() => {
			for (const type of POINTER_TYPES) window.removeEventListener(type, onPointer as EventListener, true);
		});
		// The app stopped answering (10 Dec: nothing could be pressed, not even "Copy debug log"):
		// once it moves again, the stall is logged and the log is written to its note at once, so it
		// can be read after a restart too.
		let tickAt = performance.now();
		const FROZEN_MS = 1500;
		// Away from the app (another app in front): timers sleep, that is no freeze.
		const awake = () => (tickAt = performance.now());
		document.addEventListener("visibilitychange", awake);
		// The iPad's home swipe or app switcher may not hide the page: a lost focus means away too.
		let away = false;
		const blur = () => (away = true);
		const focus = () => {
			away = false;
			awake();
		};
		window.addEventListener("blur", blur);
		window.addEventListener("focus", focus);
		ctx.register(() => {
			document.removeEventListener("visibilitychange", awake);
			window.removeEventListener("blur", blur);
			window.removeEventListener("focus", focus);
		});
		// Slowness (15 Dec: the app slowed down more and more while reading and highlighting): each stall
		// of the app is logged with the view in front, and every 30 s the number of elements on the
		// page (when it only grows, something keeps adding to the page and the app gets slower).
		const SLOW_MS = 150;
		// What the plugin was doing during the stall (its timed work), so the log names the cause.
		const busy = (ms: number): string[] => {
			const list = recentSpans(ms).slice(0, 3);
			return list.length ? [`busy with: ${list.map((s) => `${s.name} ${Math.round(s.ms)} ms${s.detail ? ` (${s.detail})` : ""}`).join("; ")}`] : ["busy with: nothing the plugin timed (another plugin, Obsidian or the page drawing)"];
		};
		let slowCount = 0;
		let slowTotal = 0;
		let lastSample = performance.now();
		let lastNodes = 0;
		const front = () => {
			const leaf = app.workspace.getMostRecentLeaf?.() ?? null;
			return leaf ? `${leaf.view.getViewType()} "${leaf.getDisplayText()}"` : "none";
		};
		ctx.registerInterval(
			window.setInterval(() => {
				const now = performance.now();
				const gap = now - tickAt - 500;
				tickAt = now;
				if (!document.hidden && !away && gap >= SLOW_MS && gap < FROZEN_MS) {
					slowCount++;
					slowTotal += gap;
					record("warn", [`perf: app blocked ${Math.round(gap)} ms`, `in ${front()}`, ...busy(gap + 500)]);
				}
				if (now - lastSample >= 30_000 && !document.hidden) {
					lastSample = now;
					const nodes = document.getElementsByTagName("*").length;
					if (slowCount || Math.abs(nodes - lastNodes) > lastNodes * 0.05) record("info", [`perf: last 30 s ${slowCount} stalls (${Math.round(slowTotal)} ms in all)`, `page elements ${nodes}${lastNodes ? ` (was ${lastNodes})` : ""}`, `in ${front()}`]);
					lastNodes = nodes;
					slowCount = 0;
					slowTotal = 0;
				}
				if (gap < FROZEN_MS || document.hidden || away) return;
				record("warn", [`app FROZEN for ${Math.round(gap)} ms (canvas: ${canvasState()})`, ...busy(gap + 500)]);
				void writeNote(notePath(FROZEN_NOTE), formatLog(buffer.all(), header())).catch(() => undefined);
			}, 500),
		);
		// A log kept from before this start (for example, before a restart).
		if (ctx.settings.persist) {
			const last = app.vault.getAbstractFileByPath(notePath(LOG_NOTE));
			if (last instanceof TFile)
				void app.vault
					.read(last)
					.then((text) => writeNote(notePath(PREVIOUS_NOTE), text))
					.catch(() => undefined);
		}
		record("info", ["debug log started"]);

		ctx.addCommand({
			id: "copy-debug-log",
			name: ctx.t("diagnostics.cmd.copyLog"),
			callback: async () => {
				const text = formatLog(buffer.all(), header());
				try {
					await navigator.clipboard.writeText(text);
					new Notice(ctx.t("diagnostics.log.copied", { count: buffer.all().length }));
				} catch {
					// The clipboard refused (10 Dec: pasting gave the old clipboard): a note instead.
					const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-");
					const file = await writeNote(notePath(`Debug log ${stamp}.md`), text);
					if (file instanceof TFile) await app.workspace.getLeaf("tab").openFile(file);
					new Notice(ctx.t("diagnostics.log.copyFailed"));
				}
			},
		});
		ctx.addCommand({
			id: "save-debug-log",
			name: ctx.t("diagnostics.cmd.saveLog"),
			callback: async () => {
				const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-");
				const file = await writeNote(notePath(`Debug log ${stamp}.md`), formatLog(buffer.all(), header()));
				if (file instanceof TFile) await app.workspace.getLeaf("tab").openFile(file);
				new Notice(ctx.t("diagnostics.log.saved"));
			},
		});
		// The bars check: each time a canvas comes to the front (and again a little later), what could
		// hide its bars, kept in a note of its own so nothing has to be copied (10 Dec).
		const barsReports: string[] = [];
		let lastBars = "";
		let barsTimer = 0;
		const runBarsCheck = async (open: boolean) => {
			const canvas = ctx.activeCanvas();
			if (!canvas) {
				if (open) new Notice(ctx.t("diagnostics.noCanvas"));
				return;
			}
			let body: string;
			let bad = false;
			try {
				const r = checkBars(canvas);
				bad = r.bad;
				body = r.lines.join("\n");
			} catch (e) {
				body = `the check failed: ${String(e)}`;
			}
			record(bad ? "warn" : "info", [`bars check: ${bad ? "PROBLEM" : "ok"}`, body]);
			if (!open && body === lastBars) return;
			lastBars = body;
			const h = header();
			barsReports.unshift(`## ${h.date} ${bad ? "PROBLEM FOUND" : "nothing wrong found"}\n\n- plugin: ${h.plugin}\n- platform: ${h.platform}\n- screen: ${h.screen}\n\n\`\`\`\n${body}\n\`\`\``);
			barsReports.length = Math.min(barsReports.length, 8);
			const file = await writeNote(notePath(BARS_NOTE), `# Bars check\n\n${barsReports.join("\n\n")}\n`).catch(() => null);
			if (open && file instanceof TFile) await app.workspace.getLeaf("tab").openFile(file);
		};
		const barsSoon = () => {
			window.clearTimeout(barsTimer);
			barsTimer = window.setTimeout(() => {
				void runBarsCheck(false);
				barsTimer = window.setTimeout(() => void runBarsCheck(false), 4000);
			}, 1500);
		};
		ctx.registerEvent(app.workspace.on("active-leaf-change", barsSoon));
		ctx.register(() => window.clearTimeout(barsTimer));
		ctx.addCommand({
			id: "check-bars",
			name: ctx.t("diagnostics.cmd.checkBars"),
			callback: () => void runBarsCheck(true),
		});
		ctx.addCommand({
			id: "pen-check",
			name: ctx.t("diagnostics.cmd.penCheck"),
			icon: "activity",
			callback: () => {
				const h = header();
				new PenCheck(app, (k, p) => ctx.t(k as never, p), (line) => record("trace", [line]), () => `pen check, ${h.date}, plugin ${h.plugin}, ${h.platform}, ${h.screen}`).open();
			},
		});
		ctx.addCommand({
			id: "toggle-touch-panel",
			name: ctx.t("diagnostics.cmd.touchPanel"),
			callback: async () => {
				const on = !ctx.settings.touchPanel;
				await ctx.updateSettings({ touchPanel: on });
				if (!on) showPanel("");
				else showPanel(ctx.t("diagnostics.touchPanel.ready"));
			},
		});
		ctx.addCommand({
			id: "clear-debug-log",
			name: ctx.t("diagnostics.cmd.clearLog"),
			callback: () => {
				buffer.clear();
				dirty = true;
				new Notice(ctx.t("diagnostics.log.cleared"));
			},
		});

		let running = false;
		ctx.addCommand({
			id: "run-benchmark",
			name: ctx.t("diagnostics.cmd.benchmark"),
			callback: async () => {
				const canvas = requireCanvas();
				if (!canvas || running) return;
				running = true;
				new Notice(ctx.t("diagnostics.benchmark.running"));
				try {
					const stats = await runBenchmark(canvas, ctx.settings.benchmarkFrames, (cleanup) => ctx.register(cleanup));
					const result = {
						date: new Date().toISOString(),
						obsidian: apiVersion,
						platform: Platform.isMobile ? "mobile" : "desktop",
						file: canvas.view.file?.path ?? null,
						nodes: canvas.nodes.size,
						edges: canvas.edges.size,
						...stats,
					};
					await navigator.clipboard.writeText(JSON.stringify(result, null, 1));
					new Notice(ctx.t("diagnostics.benchmark.done", { fps: stats.avgFps, p95: stats.p95Ms, slow: stats.slowFrames }), 10_000);
				} finally {
					running = false;
				}
			},
		});
	},

	renderSettings(containerEl, ctx) {
		new Setting(containerEl)
			.setName(ctx.t("diagnostics.log.name"))
			.setDesc(ctx.t("diagnostics.log.desc"))
			.addToggle((t) => t.setValue(ctx.settings.log).onChange((v) => ctx.updateSettings({ log: v })));
		new Setting(containerEl)
			.setName(ctx.t("diagnostics.persist.name"))
			.setDesc(ctx.t("diagnostics.persist.desc"))
			.addToggle((t) => t.setValue(ctx.settings.persist).onChange((v) => ctx.updateSettings({ persist: v })));
		new Setting(containerEl)
			.setName(ctx.t("diagnostics.touchPanel.name"))
			.setDesc(ctx.t("diagnostics.touchPanel.desc"))
			.addToggle((t) => t.setValue(ctx.settings.touchPanel).onChange((v) => ctx.updateSettings({ touchPanel: v })));
		new Setting(containerEl)
			.setName(ctx.t("diagnostics.frames.name"))
			.setDesc(ctx.t("diagnostics.frames.desc"))
			.addText((text) =>
				text.setValue(String(ctx.settings.benchmarkFrames)).onChange(async (value) => {
					const n = Number(value);
					if (Number.isFinite(n)) await ctx.updateSettings({ benchmarkFrames: n });
				}),
			);
	},
});

/** Drives the viewport along a fixed path, one step per animation frame, then restores it. */
function runBenchmark(canvas: CanvasLike, frames: number, onDisable: (cleanup: () => void) => void): Promise<FrameStats> {
	const start = { x: canvas.x, y: canvas.y, zoom: canvas.zoom };
	const times: number[] = [];
	return new Promise((resolve) => {
		let i = 0;
		let last = 0;
		let handle = 0;
		let done = false;
		const finish = () => {
			if (done) return;
			done = true;
			cancelAnimationFrame(handle);
			canvas.setViewport(start.x, start.y, start.zoom);
			resolve(frameStats(times));
		};
		// If the module is disabled mid-run, stop and restore the viewport.
		onDisable(finish);
		const step = (ts: number) => {
			if (last) times.push(ts - last);
			last = ts;
			const v = benchmarkViewport(i, frames, start);
			canvas.setViewport(v.x, v.y, v.zoom);
			if (++i < frames) handle = window.requestAnimationFrame(step);
			else finish();
		};
		handle = window.requestAnimationFrame(step);
	});
}
