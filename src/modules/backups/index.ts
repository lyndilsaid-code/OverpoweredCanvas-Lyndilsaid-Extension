/**
 * Backups: copies of canvases and notes, so no work is ever lost.
 *
 * - Per file: a copy is made automatically before Canvas ⇄ Markdown rewrites a canvas or a note,
 *   before a restore, and whenever asked. The newest N copies of each file are kept.
 * - Full: all canvases and the plugin's data files in one file, once a day and whenever asked.
 * - Restore: pick a copy of the open file (from its own copies or any full backup), or restore
 *   everything a full backup holds. The current text is backed up first, so a restore can be undone.
 *
 * Copies are JSON files in "<plugin files folder>/Backups" (Obsidian doesn't index them as
 * canvases or notes, so they never show up in search, the graph or backlinks). Only the vault
 * adapter is used: it works on iPad and Android.
 */
import { FuzzySuggestModal, Modal, Notice, Setting, TFile, normalizePath, type App, type FuzzyMatch } from "obsidian";
import { defineModule, type ModuleContext } from "../../core/module";
import { logError } from "../../core/log";
import type { Translate } from "../../i18n";
import { isCanvasView } from "../../internals/guards";
import { tutorialsFolder } from "../../tutorials/runner";
import { backupsHost } from "./api";
import {
	BACKUPS_FOLDER,
	PLUGIN_ID,
	SETTINGS_ENTRY,
	backupFileName,
	fileSlug,
	formatSize,
	inFullBackup,
	isRecent,
	namesToPrune,
	pagesFromBackup,
	isCompressed,
	parseBackupFileName,
	readFileBackup,
	readFullBackup,
	type BackupReason,
	type FileBackup,
	type FullBackup,
} from "./logic";

export interface BackupsSettings {
	/** Copy a canvas or note before Canvas ⇄ Markdown rewrites it. */
	beforeConversion: boolean;
	/** Copies kept per file. */
	perFile: number;
	/** A full backup once a day. */
	daily: boolean;
	/** Full backups kept. */
	keepFull: number;
	/** New copies are compressed (gzip): a few times smaller. */
	compress: boolean;
}

const DEFAULTS: BackupsSettings = { beforeConversion: true, perFile: 10, daily: true, keepFull: 3, compress: true };

/** gzip, where the system has it (every current desktop and mobile system does). */
const canCompress = () => typeof CompressionStream !== "undefined" && typeof DecompressionStream !== "undefined";

async function gzip(text: string): Promise<ArrayBuffer> {
	const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
	return new Response(stream).arrayBuffer();
}

async function gunzip(data: ArrayBuffer): Promise<string> {
	const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("gzip"));
	return new Response(stream).text();
}
/** The daily backup waits this long after start-up, so it never slows opening the vault. */
const DAILY_DELAY_MS = 60_000;

/** A copy that can be restored: where it is, when it was made and why. */
interface Entry {
	time: number;
	reason: BackupReason;
	/** The backup file. */
	source: string;
	full: boolean;
}

const clampInt = (v: unknown, min: number, max: number, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : fallback);

export const backupsModule = defineModule<BackupsSettings>({
	id: "backups",
	name: "backups.name",
	description: "backups.desc",
	group: "extension",
	defaultEnabled: true,
	defaultSettings: DEFAULTS,
	sanitizeSettings: (raw, defaults) => {
		const r = (raw ?? {}) as Partial<BackupsSettings>;
		return {
			beforeConversion: typeof r.beforeConversion === "boolean" ? r.beforeConversion : defaults.beforeConversion,
			perFile: clampInt(r.perFile, 1, 100, defaults.perFile),
			daily: typeof r.daily === "boolean" ? r.daily : defaults.daily,
			keepFull: clampInt(r.keepFull, 1, 30, defaults.keepFull),
			compress: typeof r.compress === "boolean" ? r.compress : defaults.compress,
		};
	},

	enable(ctx) {
		const app = ctx.app;
		const adapter = app.vault.adapter;
		const t = ctx.t;
		const root = () => normalizePath(`${ctx.filesFolder() || "Overpowered Canvas data"}/${BACKUPS_FOLDER}`);
		const filesRoot = () => normalizePath(`${root()}/Files`);
		const fullRoot = () => normalizePath(`${root()}/Full`);
		const folderOf = (path: string) => normalizePath(`${filesRoot()}/${fileSlug(path)}`);

		const ensureFolder = async (path: string) => {
			const parts = path.split("/");
			for (let i = 1; i <= parts.length; i++) {
				const p = parts.slice(0, i).join("/");
				if (!(await adapter.exists(p))) await adapter.mkdir(p);
			}
		};
		const listFiles = async (folder: string): Promise<string[]> => ((await adapter.exists(folder)) ? (await adapter.list(folder)).files : []);
		const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
		const readJson = async (path: string): Promise<unknown> => {
			try {
				// Older copies are plain JSON, newer ones compressed: both restore.
				return JSON.parse(isCompressed(path) ? await gunzip(await adapter.readBinary(path)) : await adapter.read(path)) as unknown;
			} catch {
				return null;
			}
		};
		/** Writes a backup record, compressed when the setting is on and the system can. */
		const writeRecord = async (folder: string, date: Date, reason: BackupReason, record: unknown) => {
			const text = JSON.stringify(record);
			if (ctx.settings.compress && canCompress()) {
				try {
					await adapter.writeBinary(normalizePath(`${folder}/${backupFileName(date, reason, true)}`), await gzip(text));
					return;
				} catch (e) {
					logError("[overpowered-canvas] backups: compression failed, writing plain JSON", e);
				}
			}
			await adapter.write(normalizePath(`${folder}/${backupFileName(date, reason)}`), text);
		};
		const prune = async (folder: string, keep: number) => {
			const files = await listFiles(folder);
			const byName = new Map(files.map((f) => [nameOf(f), f]));
			for (const name of namesToPrune([...byName.keys()], keep)) await adapter.remove(byName.get(name)!).catch(() => undefined);
		};

		/** The text to protect: an open canvas's live data (it may not be saved yet), else the file on disk. */
		const currentText = async (file: TFile): Promise<string> => {
			for (const leaf of app.workspace.getLeavesOfType("canvas")) {
				const view = leaf.view;
				if (isCanvasView(view) && view.file === file) return view.getViewData();
			}
			return app.vault.read(file);
		};

		const latestCopy = async (path: string): Promise<string | null> => {
			const files = (await listFiles(folderOf(path))).filter((f) => parseBackupFileName(nameOf(f))).sort();
			const last = files[files.length - 1];
			if (!last) return null;
			return readFileBackup(await readJson(last))?.content ?? null;
		};

		const snapshot = async (file: TFile, reason: BackupReason, content?: string): Promise<boolean> => {
			try {
				const text = content ?? (await currentText(file));
				// The same text as the newest copy: nothing new to keep.
				if ((await latestCopy(file.path)) === text) return true;
				const folder = folderOf(file.path);
				await ensureFolder(folder);
				const now = new Date();
				const record: FileBackup = { version: 1, kind: "file", path: file.path, created: now.toISOString(), reason, content: text };
				await writeRecord(folder, now, reason, record);
				await prune(folder, ctx.settings.perFile);
				ctx.events.emit("backup-created", file.path, reason);
				return true;
			} catch (e) {
				logError("[overpowered-canvas] backups: copy failed", e);
				return false;
			}
		};

		const forget = async (path: string) => {
			const folder = folderOf(path);
			if (await adapter.exists(folder)) await adapter.rmdir(folder, true).catch(() => undefined);
		};

		const pluginSettingsPath = () => normalizePath(`${app.vault.configDir}/plugins/${PLUGIN_ID}/data.json`);
		/** Puts the plugin's settings back and has the plugin adopt them at once. */
		const restoreSettings = async (text: string): Promise<boolean> => {
			const path = pluginSettingsPath();
			if ((await adapter.exists(path)) && (await adapter.read(path)) === text) return false;
			await adapter.write(path, text);
			const plugin = (app as unknown as { plugins?: { plugins?: Record<string, { onExternalSettingsChange?(): Promise<void> | void }> } }).plugins?.plugins?.[PLUGIN_ID];
			await plugin?.onExternalSettingsChange?.();
			return true;
		};

		/** Every canvas and data file, in one backup. Resolves to how many files it holds (0: failed). */
		const fullBackup = async (reason: BackupReason): Promise<number> => {
			try {
				const files: Record<string, string> = {};
				const filesFolder = normalizePath(ctx.filesFolder() || "Overpowered Canvas data");
				const tutorials = tutorialsFolder(filesFolder);
				for (const file of app.vault.getFiles()) {
					if (!inFullBackup(file.path, file.extension, filesFolder, tutorials)) continue;
					files[file.path] = await currentText(file);
				}
				// The plugin's settings too (every module's options), so a restore brings back the setup.
				const settingsPath = pluginSettingsPath();
				if (await adapter.exists(settingsPath)) files[SETTINGS_ENTRY] = await adapter.read(settingsPath);
				const count = Object.keys(files).length;
				if (!count) return 0;
				const now = new Date();
				const record: FullBackup = { version: 1, kind: "full", created: now.toISOString(), reason, files };
				await ensureFolder(fullRoot());
				await writeRecord(fullRoot(), now, reason, record);
				await prune(fullRoot(), ctx.settings.keepFull);
				ctx.events.emit("full-backup-created", count);
				return count;
			} catch (e) {
				logError("[overpowered-canvas] backups: full backup failed", e);
				return 0;
			}
		};

		const lastFullTime = async (): Promise<number | null> => {
			const times = (await listFiles(fullRoot())).map((f) => parseBackupFileName(nameOf(f))?.time).filter((n): n is number => n !== undefined);
			return times.length ? Math.max(...times) : null;
		};

		/** The copies of one file: its own and those inside full backups, newest first. */
		const entriesFor = async (path: string): Promise<Entry[]> => {
			const out: Entry[] = [];
			for (const f of await listFiles(folderOf(path))) {
				const parsed = parseBackupFileName(nameOf(f));
				if (parsed) out.push({ ...parsed, source: f, full: false });
			}
			for (const f of await listFiles(fullRoot())) {
				const parsed = parseBackupFileName(nameOf(f));
				if (!parsed) continue;
				const full = readFullBackup(await readJson(f));
				if (full && path in full.files) out.push({ ...parsed, source: f, full: true });
			}
			return out.sort((a, b) => b.time - a.time);
		};

		const contentOf = async (entry: Entry, path: string): Promise<string | null> => {
			const raw = await readJson(entry.source);
			if (entry.full) return readFullBackup(raw)?.files[path] ?? null;
			return readFileBackup(raw)?.content ?? null;
		};

		/** Writes `text` into `path` (an open canvas is updated in place: one undo step), after backing up what is there. */
		const writeBack = async (path: string, text: string): Promise<boolean> => {
			const existing = app.vault.getAbstractFileByPath(path);
			if (existing instanceof TFile) {
				if (!(await snapshot(existing, "before-restore"))) {
					new Notice(t("backups.copyFailed"));
					return false;
				}
				for (const leaf of app.workspace.getLeavesOfType("canvas")) {
					const view = leaf.view;
					if (isCanvasView(view) && view.file === existing) {
						view.setViewData(text, false);
						view.requestSave();
						return true;
					}
				}
				await app.vault.modify(existing, text);
				return true;
			}
			const folder = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
			if (folder && !app.vault.getAbstractFileByPath(folder)) await app.vault.createFolder(folder).catch(() => undefined);
			await app.vault.create(path, text);
			return true;
		};

		const restoreFile = async (file: TFile) => {
			const entries = await entriesFor(file.path);
			if (!entries.length) {
				new Notice(t("backups.none", { name: file.name }));
				return;
			}
			new EntryPicker(app, t, entries, (entry) => {
				new ConfirmModal(app, t, t("backups.restore.title"), t("backups.restore.confirm", { name: file.name, date: when(entry.time) }), async () => {
					const text = await contentOf(entry, file.path);
					if (text === null) {
						new Notice(t("backups.damaged"));
						return;
					}
					if (await writeBack(file.path, text)) {
						new Notice(t("backups.restored", { name: file.name, date: when(entry.time) }));
						ctx.events.emit("backup-restored", file.path);
					}
				}).open();
			}).open();
		};

		/** Only the pages of the cards come back from the copy picked (where they are and the rest stay). */
		const restorePages = async (file: TFile) => {
			const entries = await entriesFor(file.path);
			if (!entries.length) {
				new Notice(t("backups.none", { name: file.name }));
				return;
			}
			new EntryPicker(app, t, entries, (entry) => {
				new ConfirmModal(app, t, t("backups.pages.title"), t("backups.pages.confirm", { name: file.name, date: when(entry.time) }), async () => {
					const old = await contentOf(entry, file.path);
					let now: string | null = null;
					for (const leaf of app.workspace.getLeavesOfType("canvas")) {
						const view = leaf.view;
						if (isCanvasView(view) && view.file === file) now = view.getViewData();
					}
					now ??= await app.vault.read(file);
					const r = old === null ? null : pagesFromBackup(now, old);
					if (!r) {
						new Notice(t("backups.damaged"));
						return;
					}
					if (!r.count) {
						new Notice(t("backups.pages.none"));
						return;
					}
					if (await writeBack(file.path, r.text)) new Notice(t("backups.pages.done", { count: r.count, date: when(entry.time) }));
				}).open();
			}).open();
		};

		const restoreAll = async () => {
			const entries: Entry[] = [];
			for (const f of await listFiles(fullRoot())) {
				const parsed = parseBackupFileName(nameOf(f));
				if (parsed) entries.push({ ...parsed, source: f, full: true });
			}
			entries.sort((a, b) => b.time - a.time);
			if (!entries.length) {
				new Notice(t("backups.noFull"));
				return;
			}
			new EntryPicker(app, t, entries, (entry) => {
				void readJson(entry.source).then((raw) => {
					const full = readFullBackup(raw);
					if (!full) {
						new Notice(t("backups.damaged"));
						return;
					}
					const paths = Object.keys(full.files);
					new ConfirmModal(app, t, t("backups.restoreAll.title"), t("backups.restoreAll.confirm", { count: paths.length, date: when(entry.time) }), async () => {
						let done = 0;
						for (const path of paths) {
							if (path === SETTINGS_ENTRY) {
								if (await restoreSettings(full.files[path]!).catch(() => false)) done++;
								continue;
							}
							const current = app.vault.getAbstractFileByPath(path);
							if (current instanceof TFile && (await currentText(current)) === full.files[path]) continue;
							if (await writeBack(path, full.files[path]!)) done++;
						}
						new Notice(t("backups.restoredAll", { count: done }));
						ctx.events.emit("backup-restored", "");
					}).open();
				});
			}).open();
		};

		const isBackupable = (file: unknown): file is TFile => file instanceof TFile && (file.extension === "canvas" || file.extension === "md");
		const backUpNow = async (file: TFile) => {
			if (await snapshot(file, "manual")) new Notice(t("backups.made", { name: file.name }));
			else new Notice(t("backups.copyFailed"));
		};

		backupsHost.api = {
			snapshot: (file, reason, content) => (ctx.settings.beforeConversion || reason === "manual" || reason === "before-convert" ? snapshot(file, reason, content) : Promise.resolve(true)),
			forget,
		};
		ctx.register(() => (backupsHost.api = null));

		ctx.addCommand({
			id: "backup-file",
			name: t("backups.cmd.file"),
			icon: "archive",
			checkCallback: (checking) => {
				const file = app.workspace.getActiveFile();
				if (!isBackupable(file)) return false;
				if (!checking) void backUpNow(file);
				return true;
			},
		});
		ctx.addCommand({
			id: "restore-file",
			name: t("backups.cmd.restore"),
			icon: "archive-restore",
			checkCallback: (checking) => {
				const file = app.workspace.getActiveFile();
				if (!isBackupable(file)) return false;
				if (!checking) void restoreFile(file);
				return true;
			},
		});
		ctx.addCommand({
			id: "restore-pages",
			name: t("backups.cmd.pages"),
			icon: "files",
			checkCallback: (checking) => {
				const file = app.workspace.getActiveFile();
				if (!isBackupable(file) || file.extension !== "canvas") return false;
				if (!checking) void restorePages(file);
				return true;
			},
		});
		ctx.addCommand({
			id: "backup-all",
			name: t("backups.cmd.all"),
			icon: "archive",
			callback: () =>
				void fullBackup("manual").then((count) => new Notice(count ? t("backups.madeAll", { count }) : t("backups.copyFailed"))),
		});
		ctx.addCommand({ id: "restore-all", name: t("backups.cmd.restoreAll"), icon: "archive-restore", callback: () => void restoreAll() });

		// Without a keyboard: the file's menu (⋮ in the tab header, long press in the file list).
		ctx.registerEvent(
			app.workspace.on("file-menu", (menu, file) => {
				if (!isBackupable(file)) return;
				menu.addItem((item) => item.setTitle(t("backups.cmd.file")).setIcon("archive").onClick(() => void backUpNow(file)));
				menu.addItem((item) => item.setTitle(t("backups.cmd.restore")).setIcon("archive-restore").onClick(() => void restoreFile(file)));
				if (file.extension === "canvas") menu.addItem((item) => item.setTitle(t("backups.cmd.pages")).setIcon("files").onClick(() => void restorePages(file)));
			}),
		);

		// Once a day, a while after start-up.
		app.workspace.onLayoutReady(() => {
			const id = window.setTimeout(() => {
				if (!ctx.settings.daily) return;
				void lastFullTime().then((last) => {
					if (!isRecent(last, Date.now(), 24)) void fullBackup("daily");
				});
			}, DAILY_DELAY_MS);
			ctx.register(() => window.clearTimeout(id));
		});
	},

	renderSettings(el, ctx: ModuleContext<BackupsSettings>) {
		new Setting(el)
			.setName(ctx.t("backups.beforeConversion.name"))
			.setDesc(ctx.t("backups.beforeConversion.desc"))
			.addToggle((tg) => tg.setValue(ctx.settings.beforeConversion).onChange((v) => ctx.updateSettings({ beforeConversion: v })));
		new Setting(el)
			.setName(ctx.t("backups.perFile.name"))
			.setDesc(ctx.t("backups.perFile.desc"))
			.addSlider((s) => s.setLimits(1, 50, 1).setValue(ctx.settings.perFile).setDynamicTooltip().onChange((v) => ctx.updateSettings({ perFile: v })));
		new Setting(el)
			.setName(ctx.t("backups.daily.name"))
			.setDesc(ctx.t("backups.daily.desc"))
			.addToggle((tg) => tg.setValue(ctx.settings.daily).onChange((v) => ctx.updateSettings({ daily: v })));
		new Setting(el)
			.setName(ctx.t("backups.compress.name"))
			.setDesc(ctx.t("backups.compress.desc"))
			.addToggle((tg) => tg.setValue(ctx.settings.compress).onChange((v) => ctx.updateSettings({ compress: v })));
		new Setting(el)
			.setName(ctx.t("backups.keepFull.name"))
			.setDesc(ctx.t("backups.keepFull.desc"))
			.addSlider((s) => s.setLimits(1, 10, 1).setValue(ctx.settings.keepFull).setDynamicTooltip().onChange((v) => ctx.updateSettings({ keepFull: v })));
		const space = new Setting(el).setName(ctx.t("backups.space.name")).setDesc(ctx.t("backups.space.measuring"));
		const measure = () => {
			space.setDesc(ctx.t("backups.space.measuring"));
			const root = normalizePath(`${ctx.filesFolder() || "Overpowered Canvas data"}/${BACKUPS_FOLDER}`);
			void folderSize(ctx.app, root).then(
				(size) => space.setDesc(ctx.t("backups.space.desc", { files: formatSize(size.files), full: formatSize(size.full) })),
				() => space.setDesc(ctx.t("backups.space.desc", { files: "?", full: "?" })),
			);
		};
		// Measured on request: walking every copy can take long on a phone or tablet.
		space.setDesc(ctx.t("backups.space.tap"));
		space.addExtraButton((b) => b.setIcon("refresh-cw").setTooltip(ctx.t("backups.space.refresh")).onClick(measure));
	},
});

/** Bytes the per-file copies and the full backups take (the adapter works on every device). */
async function folderSize(app: App, root: string): Promise<{ files: number; full: number }> {
	const adapter = app.vault.adapter;
	const total = async (folder: string): Promise<number> => {
		if (!(await adapter.exists(folder))) return 0;
		const { files, folders } = await adapter.list(folder);
		let sum = 0;
		for (const f of files) sum += (await adapter.stat(f))?.size ?? 0;
		for (const f of folders) sum += await total(f);
		return sum;
	};
	return { files: await total(normalizePath(`${root}/Files`)), full: await total(normalizePath(`${root}/Full`)) };
}

function when(time: number): string {
	return new Date(time).toLocaleString();
}

const REASON_KEYS = {
	manual: "backups.reason.manual",
	"before-note-update": "backups.reason.beforeNoteUpdate",
	"before-export": "backups.reason.beforeExport",
	"before-restore": "backups.reason.beforeRestore",
	"before-convert": "backups.reason.beforeConvert",
	daily: "backups.reason.daily",
} as const;

/** The list of copies to pick from, newest first. */
class EntryPicker extends FuzzySuggestModal<Entry> {
	constructor(
		app: App,
		private readonly t: Translate,
		private readonly entries: Entry[],
		private readonly onPick: (entry: Entry) => void,
	) {
		super(app);
		this.setPlaceholder(t("backups.pick"));
	}
	getItems(): Entry[] {
		return this.entries;
	}
	getItemText(entry: Entry): string {
		const kind = entry.full ? ` · ${this.t("backups.fromFull")}` : "";
		return `${when(entry.time)} · ${this.t(REASON_KEYS[entry.reason])}${kind}`;
	}
	override renderSuggestion(item: FuzzyMatch<Entry>, el: HTMLElement): void {
		el.setText(this.getItemText(item.item));
	}
	onChooseItem(entry: Entry): void {
		this.onPick(entry);
	}
}

class ConfirmModal extends Modal {
	constructor(
		app: App,
		private readonly t: Translate,
		private readonly heading: string,
		private readonly message: string,
		private readonly onYes: () => Promise<void>,
	) {
		super(app);
	}
	override onOpen(): void {
		this.setTitle(this.heading);
		this.contentEl.createEl("p", { text: this.message });
		new Setting(this.contentEl)
			.addButton((b) => b.setButtonText(this.t("common.cancel")).onClick(() => this.close()))
			.addButton((b) =>
				b
					.setButtonText(this.t("backups.restore.yes"))
					.setCta()
					.onClick(() => {
						this.close();
						void this.onYes().catch((e) => logError("[overpowered-canvas] backups: restore failed", e));
					}),
			);
	}
	override onClose(): void {
		this.contentEl.empty();
	}
}
