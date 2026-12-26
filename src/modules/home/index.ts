/**
 * Home screen (Lyndilsaid Extension): a start page to choose between the notes and the library,
 * and the notes of the vault as big tiles, folder by folder. It can open when Obsidian starts and
 * in every new empty tab, and new files made while it shows a folder go into that folder.
 */
import { Notice, normalizePath, Setting, TFile, TFolder, type WorkspaceLeaf } from "obsidian";
import { defineModule, type ModuleContext } from "../../core/module";
import { logError } from "../../core/log";
import { homeAct, homeReport } from "./check";
import { HOME_DEFAULTS, RECENT_MAX, afterRename, sanitizeHome, type HomeSettings } from "./settings";
import { pushRecent } from "./items";
import { PresetPicker, addToPreset, openPreset, presetFromTabs } from "./preset-actions";
import { presetsAfterRename } from "./presets";
import { HOME_VIEW, HomeView } from "./view";

type Ctx = ModuleContext<HomeSettings>;

/** The check, for the settings button (set while the module is on). */
const homeCheck: { run: (() => Promise<void>) | null } = { run: null };

export const homeModule = defineModule<HomeSettings>({
	id: "home",
	name: "home.name",
	description: "home.desc",
	group: "extension",
	defaultEnabled: false,
	defaultSettings: HOME_DEFAULTS,
	sanitizeSettings: (raw, defaults) => sanitizeHome(raw, defaults),

	enable(ctx: Ctx) {
		const app = ctx.app;
		const homes = () => app.workspace.getLeavesOfType(HOME_VIEW).map((l) => l.view).filter((v): v is HomeView => v instanceof HomeView);

		/** Tabs being opened as home screens right now. */
		const taking = new WeakSet<WorkspaceLeaf>();

		// ---- The home screen check: a note with everything that decides whether a home tab is drawn.
		const saveReport = async (leaf: WorkspaceLeaf | null, why: string): Promise<TFile | null> => {
			const text = homeReport(app, leaf, { why, settings: ctx.settings, modules: ctx.inspect.activeModules().join(", ") });
			const folder = normalizePath(ctx.filesFolder());
			if (!app.vault.getAbstractFileByPath(folder)) await app.vault.createFolder(folder).catch(() => undefined);
			const path = normalizePath(`${folder}/Home check.md`);
			const file = app.vault.getAbstractFileByPath(path);
			if (file instanceof TFile) await app.vault.modify(file, text);
			else await app.vault.create(path, text);
			const saved = app.vault.getAbstractFileByPath(path);
			return saved instanceof TFile ? saved : null;
		};
		/** The home tab is on screen and drawn: shown, with content, and nothing drawn over its middle. */
		const drawn = (view: HomeView): boolean => {
			const el = view.containerEl;
			if (!el.isShown() || !view.contentEl.childElementCount) return false;
			const r = el.getBoundingClientRect();
			if (r.width < 2 || r.height < 2) return false;
			// Several points: a floating window (the drawer, a panel) over the middle is not "not drawn".
			const points = [
				[0.5, 0.5],
				[0.15, 0.15],
				[0.85, 0.15],
				[0.15, 0.85],
				[0.85, 0.85],
			];
			return points.some(([fx, fy]) => {
				const hit = el.doc.elementFromPoint(r.left + r.width * fx!, r.top + r.height * fy!);
				return !hit || el.contains(hit) || !!hit.closest(".menu, .modal-container, .notice-container, .tooltip, [class^='opc-drawer'], [class*=' opc-drawer']");
			});
		};
		/** The tab in front of its group. */
		const inFront = (leaf: WorkspaceLeaf) => {
			const group = (leaf as unknown as { parent?: { children?: unknown[]; currentTab?: number } }).parent;
			return !group?.children || group.children[group.currentTab ?? -1] === leaf;
		};
		/**
		 * A home tab whose view is not in the tab (the Home check of 4 Dec showed it: the view's
		 * element hung outside the page, the tab was empty, so black). Two openings of the same tab
		 * at once leave the tab holding the view that won while its element was taken out by the
		 * other. The view's element is put back into its tab. True when it had to be.
		 */
		const heal = (leaf: WorkspaceLeaf): boolean => {
			const view = leaf.view;
			const box = (leaf as unknown as { containerEl?: HTMLElement }).containerEl;
			if (!(view instanceof HomeView) || !box || view.containerEl.parentElement === box) return false;
			homeAct(`put a home view back into its tab (the tab held ${box.childElementCount} things)`);
			for (const child of Array.from(box.children)) if (child.hasClass("workspace-leaf-content")) child.detach();
			box.appendChild(view.containerEl);
			view.render();
			logError("[overpowered-canvas] home: the home tab was empty (its view was outside the tab); put back");
			return true;
		};
		const healAll = () => {
			for (const leaf of app.workspace.getLeavesOfType(HOME_VIEW)) heal(leaf);
		};
		// A home tab that should be on screen but is not drawn: put back if it can be, else the check
		// runs by itself (once per start), the note is saved and a notice says where.
		let reported = false;
		const watch = (leaf: WorkspaceLeaf) => {
			window.setTimeout(() => {
				heal(leaf);
				const view = leaf.view;
				if (reported || !(view instanceof HomeView) || !inFront(leaf) || drawn(view)) return;
				reported = true;
				logError("[overpowered-canvas] home: the home tab is not drawn; see the Home check note");
				void saveReport(leaf, "automatic: the home tab was not drawn")
					.then((file) => file && new Notice(ctx.t("home.check.auto", { path: file.path }), 15000))
					.catch((e) => logError("[overpowered-canvas] home: check", e));
			}, 900);
		};
		const runCheck = async () => {
			let leaf = app.workspace.getMostRecentLeaf();
			if (!(leaf?.view instanceof HomeView)) leaf = app.workspace.getLeavesOfType(HOME_VIEW).find(inFront) ?? app.workspace.getLeavesOfType(HOME_VIEW)[0] ?? null;
			if (!leaf) {
				openHome();
				await new Promise((r) => window.setTimeout(r, 900));
				leaf = app.workspace.getLeavesOfType(HOME_VIEW)[0] ?? null;
			}
			const file = await saveReport(leaf, "asked");
			if (!file) return;
			new Notice(ctx.t("home.check.saved", { path: file.path }));
			await app.workspace.getLeaf("tab").openFile(file);
		};

		/** The home screen in `leaf`, else in its open tab, else in a new tab. */
		const openHome = (leaf?: WorkspaceLeaf, page: "start" | "notes" = "start") => {
			const target = leaf ?? app.workspace.getLeavesOfType(HOME_VIEW)[0] ?? app.workspace.getLeaf("tab");
			// One opening at a time per tab: the new-tab take must not open it a second time meanwhile.
			taking.add(target);
			homeAct(`open (${page}) in a tab that held ${target.view?.getViewType() ?? "nothing"}`);
			void target
				.setViewState({ type: HOME_VIEW, state: { page, folder: "" }, active: true })
				.then(() => app.workspace.revealLeaf(target))
				.then(() => {
					heal(target);
					watch(target);
				})
				.catch((e) => logError("[overpowered-canvas] home: open", e))
				.finally(() => window.setTimeout(() => taking.delete(target), 400));
		};

		ctx.registerView(HOME_VIEW, (leaf) => new HomeView(leaf, ctx));
		ctx.addRibbonIcon("home", ctx.t("home.title"), () => openHome());
		ctx.addCommand({ id: "open", name: ctx.t("home.open.command"), icon: "home", callback: () => openHome() });
		ctx.addCommand({ id: "notes", name: ctx.t("home.notes.command"), icon: "files", callback: () => openHome(undefined, "notes") });
		ctx.addCommand({ id: "check", name: ctx.t("home.check.command"), icon: "stethoscope", callback: () => void runCheck().catch((e) => logError("[overpowered-canvas] home: check", e)) });
		// Presets: from the open tabs, add the open note, open one.
		ctx.addCommand({ id: "preset-from-tabs", name: ctx.t("home.preset.command.fromTabs"), icon: "layers", callback: () => presetFromTabs(app, ctx) });
		ctx.addCommand({
			id: "preset-add",
			name: ctx.t("home.preset.command.add"),
			icon: "layers",
			checkCallback: (checking) => {
				const file = app.workspace.getActiveFile();
				if (!file) return false;
				if (!checking)
					new PresetPicker(app, ctx, ctx.t("home.preset.pick"), (p) => {
						addToPreset(ctx, p.id, [file.path]);
						new Notice(ctx.t("home.preset.added", { name: p.name }));
					}).open();
				return true;
			},
		});
		ctx.addCommand({ id: "preset-open", name: ctx.t("home.preset.command.open"), icon: "layers", callback: () => new PresetPicker(app, ctx, ctx.t("home.preset.pick"), (p) => openPreset(app, ctx, p)).open() });
		homeCheck.run = runCheck;
		ctx.register(() => (homeCheck.run = null));

		// New files from Obsidian's own commands go into the folder the home screen shows.
		const fm = app.fileManager as unknown as { getNewFileParent(sourcePath: string, newFilePath?: string): TFolder };
		ctx.patch("fileManager.getNewFileParent (home screen folder)", fm, {
			getNewFileParent: (next) =>
				function (this: unknown, sourcePath: string, newFilePath?: string) {
					try {
						if (ctx.settings.newHere) {
							const view = app.workspace.getActiveViewOfType(HomeView);
							const folder = view?.newFileFolder();
							if (folder) return folder;
						}
					} catch (e) {
						logError("[overpowered-canvas] home: new file folder", e);
					}
					return next.call(this, sourcePath, newFilePath);
				},
		});

		// Empty tabs show the home screen. The core makes an empty tab first and fills it right after
		// when it opens a file, so wait a moment and look again before taking the tab.
		// One take per tab: a new tab fires several workspace events at once, and two view changes
		// running together on the same tab left it black (iPad, 0.48.1).
		// Each tab is taken once. If the home screen did not stay in it (the view failed and the core
		// put the empty view back), taking it again would loop and freeze the app: never retry.
		const tried = new WeakSet<WorkspaceLeaf>();
		// And a brake: many takes in a short time mean something keeps undoing them.
		const recent: number[] = [];
		let braked = false;
		const takeEmpty = () => {
			if (!ctx.settings.newTabs || braked) return;
			app.workspace.iterateRootLeaves((leaf) => {
				if (leaf.view?.getViewType() !== "empty" || taking.has(leaf) || tried.has(leaf) || (leaf as unknown as { working?: boolean }).working) return;
				taking.add(leaf);
				window.setTimeout(() => {
					const still = ctx.settings.newTabs && !braked && leaf.view?.getViewType() === "empty" && !!(leaf as unknown as { parent?: unknown }).parent && !(leaf as unknown as { working?: boolean }).working;
					if (!still) {
						taking.delete(leaf);
						return;
					}
					const now = Date.now();
					recent.push(now);
					while (recent.length && now - recent[0]! > 10_000) recent.shift();
					if (recent.length > 6) {
						braked = true;
						logError("[overpowered-canvas] home: new tabs keep turning empty again; stopped taking them until restart");
						taking.delete(leaf);
						return;
					}
					tried.add(leaf);
					homeAct("filled an empty tab with the home screen");
					// The tab on screen in its group (a new tab is): opened exactly as the Home button
					// opens it (active, then revealed). Opened in the background, the iPad showed the tab
					// as current but drew nothing in it, not even its header (black tab, up to 0.50.0).
					const group = (leaf as unknown as { parent?: { children?: unknown[]; currentTab?: number } }).parent;
					const current = !!group?.children && group.children[group.currentTab ?? -1] === leaf;
					const shown = current || app.workspace.getMostRecentLeaf() === leaf;
					void leaf
						.setViewState({ type: HOME_VIEW, state: { page: "start", folder: "" }, active: shown })
						.then(async () => {
							const view = leaf.view;
							if (!(view instanceof HomeView)) {
								logError("[overpowered-canvas] home: the home screen did not open in the new tab", view?.getViewType());
								return;
							}
							view.render();
							if (!shown) return;
							await app.workspace.revealLeaf(leaf);
							app.workspace.setActiveLeaf(leaf, { focus: true });
							// Still not drawn: shown again, and the check saves its note.
							window.setTimeout(() => {
								if (leaf.view !== view || view.containerEl.isShown()) return;
								void app.workspace.revealLeaf(leaf);
								view.render();
							}, 400);
							watch(leaf);
						})
						.catch((e) => logError("[overpowered-canvas] home: new tab", e))
						.finally(() => taking.delete(leaf));
				}, 250);
			});
		};

		app.workspace.onLayoutReady(() => {
			ctx.registerEvent(app.workspace.on("layout-change", takeEmpty));
			ctx.registerEvent(app.workspace.on("active-leaf-change", takeEmpty));
			// A home tab found empty when it comes to the front is put back.
			ctx.registerEvent(app.workspace.on("layout-change", healAll));
			ctx.registerEvent(app.workspace.on("active-leaf-change", healAll));
			healAll();
			if (ctx.settings.atStartup) openHome();
			else takeEmpty();
		});

		// The files opened last, kept in the settings (data.json) so they travel with the vault.
		let recentTimer = 0;
		let recentNext: string[] | null = null;
		ctx.registerEvent(
			app.workspace.on("file-open", (file) => {
				if (!file) return;
				const base = recentNext ?? (ctx.settings.recent.length ? ctx.settings.recent : app.workspace.getLastOpenFiles());
				recentNext = pushRecent(base, file.path, RECENT_MAX);
				window.clearTimeout(recentTimer);
				recentTimer = window.setTimeout(() => {
					const next = recentNext;
					recentNext = null;
					if (next && next.join("\n") !== ctx.settings.recent.join("\n")) void ctx.updateSettings({ recent: next });
				}, 1500);
			}),
		);
		ctx.register(() => window.clearTimeout(recentTimer));

		// The folder on screen follows the vault.
		const changed = (path: string, oldPath?: string) => {
			for (const v of homes()) v.changed(path, oldPath);
		};
		let pending = 0;
		const soon = (path: string, oldPath?: string) => {
			window.clearTimeout(pending);
			pending = window.setTimeout(() => changed(path, oldPath), 120);
		};
		ctx.registerEvent(app.vault.on("create", (f) => soon(f.path)));
		ctx.registerEvent(app.vault.on("delete", (f) => soon(f.path)));
		ctx.registerEvent(
			app.vault.on("rename", (f, old) => {
				// Folder colors and favorites follow a rename or a move.
				const next = afterRename(ctx.settings, old, f.path);
				const presets = presetsAfterRename(ctx.settings.presets, old, f.path);
				if (next || presets) void ctx.updateSettings({ ...(next ?? {}), ...(presets ? { presets } : {}) });
				soon(f.path, old);
			}),
		);
		ctx.register(() => window.clearTimeout(pending));

		let lastSettings = JSON.stringify(ctx.settings);
		ctx.onSettingsChange(() => {
			const before = JSON.parse(lastSettings) as Record<string, unknown>;
			lastSettings = JSON.stringify(ctx.settings);
			const now = JSON.parse(lastSettings) as Record<string, unknown>;
			for (const k of Object.keys(now)) if (k !== "recent" && JSON.stringify(before[k]) !== JSON.stringify(now[k])) homeAct(`changed ${k}: ${JSON.stringify(before[k])?.slice(0, 160)} -> ${JSON.stringify(now[k])?.slice(0, 160)}`);
			for (const v of homes()) v.render();
		});
	},

	renderSettings(el, ctx) {
		const t = ctx.t;
		new Setting(el)
			.setName(t("home.check.name"))
			.setDesc(t("home.check.desc"))
			.addButton((b) => b.setButtonText(t("home.check.button")).onClick(() => void homeCheck.run?.()));
		const toggle = (key: "atStartup" | "newTabs" | "preview" | "newHere" | "notesOnly") =>
			new Setting(el)
				.setName(t(`home.${key}.name`))
				.setDesc(t(`home.${key}.desc`))
				.addToggle((x) => x.setValue(ctx.settings[key]).onChange((v) => void ctx.updateSettings({ [key]: v })));
		toggle("atStartup");
		toggle("newTabs");
		toggle("newHere");
		toggle("preview");
		toggle("notesOnly");
		new Setting(el)
			.setName(t("home.tileSize.name"))
			.setDesc(t("home.tileSize.desc"))
			.addSlider((x) => x.setLimits(110, 420, 10).setValue(ctx.settings.tileSize).setDynamicTooltip().onChange((v) => void ctx.updateSettings({ tileSize: v })));
		new Setting(el)
			.setName(t("home.folderLook.name"))
			.setDesc(t("home.folderLook.desc"))
			.addDropdown((d) =>
				d
					.addOption("contents", t("home.folderLookContents"))
					.addOption("name", t("home.folderLookName"))
					.setValue(ctx.settings.folderLook)
					.onChange((v) => void ctx.updateSettings({ folderLook: v === "name" ? "name" : "contents" })),
			);
		new Setting(el)
			.setName(t("home.autoColors.name"))
			.setDesc(t("home.autoColors.desc"))
			.addToggle((x) => x.setValue(ctx.settings.autoColors).onChange((v) => void ctx.updateSettings({ autoColors: v })));
		new Setting(el).setName(t("home.sort.name")).addDropdown((d) =>
			d
				.addOption("name", t("home.sortName"))
				.addOption("modified", t("home.sortModified"))
				.setValue(ctx.settings.sort)
				.onChange((v) => void ctx.updateSettings({ sort: v === "modified" ? "modified" : "name" })),
		);
	},
});
