import { Notice, PluginSettingTab, Setting, setIcon, type App, type ButtonComponent, type ExtraButtonComponent, type Plugin, type SettingDefinitionItem } from "obsidian";
import { SETTINGS_GROUP_ORDER, type AnyModule } from "../core/module";
import type { ModuleManager } from "../core/module-manager";
import type { I18nKey, LanguageSetting, Translate } from "../i18n";
import { en } from "../i18n/locales/en";
import { renderTutorialList, type TutorialListHost } from "../tutorials/list";
import { FolderPickModal, splitFolder, type MoveResult } from "./files-folder";
import { matches, normalize, queryWords } from "./search";
import { cleanFolderPath, type PluginSettings } from "./settings";
import { logError } from "../core/log";

export interface SettingsTabHost {
	readonly settings: PluginSettings;
	readonly modules: ModuleManager;
	t(): Translate;
	saveSettings(): Promise<void>;
	setLanguage(language: LanguageSetting): void;
	/** Turns debug mode on or off (the setting is already stored in `settings`). */
	setDebug(on: boolean): void;
	/** The Shortcuts window: the one place for the plugin's keys. */
	openShortcuts(): void;
	readonly tutorials: TutorialListHost;
	/** The Lyndilsaid Extension's tutorials, shown in a block of their own above the original ones. */
	readonly extensionTutorials: TutorialListHost;
	/** Moves the plugin's files to `to` and makes it the files folder. */
	applyFilesFolder(to: string): Promise<MoveResult>;
}

const COLLAPSED_KEY = "overpowered-canvas:settings-collapsed";
const TAB_KEY = "overpowered-canvas:settings-tab";
const TAB_HIDDEN = "opc-tab-hidden";

/** The tabs at the top of the settings: a few parts, each a set of sections or single modules. */
/**
 * `shared`: the tab shows only a part of the module (`part`, a CSS class inside its options); the
 * module still shows in its own tab too.
 */
const SETTINGS_TABS: readonly { id: string; icon: string; label: I18nKey; groups?: readonly string[]; modules?: readonly string[]; shared?: boolean; part?: string }[] = [
	{ id: "home", icon: "home", label: "settings.tabs.home" },
	{ id: "extension", icon: "sparkles", label: "settings.tabs.extension", groups: ["extension"] },
	{ id: "presentation", icon: "presentation", label: "settings.tabs.presentation", modules: ["presentation"] },
	{ id: "reader", icon: "book-open", label: "settings.tabs.reader", modules: ["reader"] },
	{ id: "dragdrop", icon: "hand", label: "settings.tabs.dragdrop", modules: ["note-blocks", "drawer"] },
	{ id: "mindmap", icon: "git-fork", label: "settings.tabs.mindmap", groups: ["mindmap"] },
	// Schema mode's own section (16 Dec 15:49: "a specific section for this mode").
	{ id: "schema", icon: "network", label: "settings.tabs.schema", modules: ["infinite-paper"], shared: true, part: "opc-schema-settings" },
	{ id: "cards", icon: "square-pen", label: "settings.tabs.cards", groups: ["nodes", "edges", "drawing"] },
	{ id: "more", icon: "layout-grid", label: "settings.tabs.more", groups: ["core", "vault", "notes", "interaction", "navigation", "data", "developer"] },
	{ id: "all", icon: "list", label: "settings.tabs.all" },
];

const SEARCH_HIDDEN = "opc-search-hidden";
/** At most this many options are listed under the search box. */
const MAX_SUGGESTIONS = 8;

/** Everything a row can be found by: these strings in the current language and in English. */
function searchText(t: Translate, keys: readonly I18nKey[]): string {
	return normalize(keys.flatMap((k) => [t(k), en[k]]).join(" | "));
}

/**
 * Settings grouped by module group; each module has an enable toggle, its options and "reset to
 * defaults". Declarative, so Obsidian's settings search finds modules and their options.
 */
export class OpcSettingTab extends PluginSettingTab {
	/** Text in our search box; survives re-renders (module toggles call update()). */
	private query = "";
	/** Filters the tutorial cards; returns how many are shown. */
	private tutorialFilters: Partial<Record<"extension" | "original", (query: string) => number>> = {};
	/** The tab shown (see SETTINGS_TABS), remembered per vault. */
	private tab: string;
	/** Collapsed group ids ("core", "nodes"…, "general"), remembered per vault. */
	private readonly collapsed: Set<string>;

	constructor(
		app: App,
		plugin: Plugin,
		private readonly host: SettingsTabHost,
	) {
		super(app, plugin);
		let stored: unknown = null;
		try {
			stored = app.loadLocalStorage(COLLAPSED_KEY);
		} catch {
			// No storage: everything starts expanded.
		}
		this.collapsed = new Set(Array.isArray(stored) ? stored.filter((x): x is string => typeof x === "string") : []);
		let tab: unknown = null;
		try {
			tab = app.loadLocalStorage(TAB_KEY);
		} catch {
			// No storage: the first tab.
		}
		this.tab = typeof tab === "string" && SETTINGS_TABS.some((x) => x.id === tab) ? tab : "home";
	}

	override getSettingDefinitions(): SettingDefinitionItem[] {
		const { host } = this;
		const t = host.t();
		const items: SettingDefinitionItem[] = [
			{
				type: "group",
				cls: "opc-settings-tabs-group",
				// The search box sits under the tabs, so it is always in sight.
				items: [
					{ name: t("settings.tabs.label"), searchable: false, render: (s) => this.renderTabs(s) },
					{ name: t("settings.search.placeholder"), searchable: false, render: (s) => this.renderSearch(s) },
				],
			},
			{
				type: "group",
				heading: t("tutorial.extension.heading"),
				cls: "opc-settings-tutorials",
				items: [{ name: t("tutorial.extension.heading"), desc: t("tutorial.extension.intro"), searchable: false, render: (s) => this.renderTutorials(s, this.host.extensionTutorials, "extension") }],
			},
			{
				type: "group",
				heading: t("tutorial.original.heading"),
				cls: "opc-settings-tutorials",
				items: [{ name: t("tutorial.heading"), desc: t("tutorial.intro"), searchable: false, render: (s) => this.renderTutorials(s, this.host.tutorials, "original") }],
			},
			{
				name: t("shortcuts.title"),
				desc: t("settings.shortcuts.desc"),
				render: (s) => {
					s.settingEl.setAttr("data-opc-search", searchText(t, ["shortcuts.title", "settings.shortcuts.desc", "settings.shortcuts.simple"]));
					s.settingEl.setAttr("data-opc-tab", "home");
					addSimpleLine(s.descEl, t("settings.shortcuts.simple"));
					s.addButton((b) => b.setButtonText(t("shortcuts.open")).setCta().onClick(() => host.openShortcuts()));
				},
			},
			{
				name: t("settings.filesFolder.name"),
				desc: t("settings.filesFolder.desc"),
				render: (s) => this.renderFilesFolder(s),
			},
			{
				name: t("settings.language.name"),
				desc: t("settings.language.desc"),
				render: (s) => {
					s.settingEl.setAttr("data-opc-search", searchText(t, ["settings.language.name", "settings.language.desc", "settings.language.simple"]));
					s.settingEl.setAttr("data-opc-tab", "home");
					addSimpleLine(s.descEl, t("settings.language.simple"));
					s.addDropdown((d) =>
						d
							.addOptions({
								auto: t("settings.language.auto"),
								en: t("settings.language.en"),
								zh: t("settings.language.zh"),
								ja: t("settings.language.ja"),
								hi: t("settings.language.hi"),
								ru: t("settings.language.ru"),
							})
							.setValue(host.settings.language)
							.onChange(async (value) => {
								host.setLanguage(value as LanguageSetting);
								await host.saveSettings();
								new Notice(host.t()("settings.language.reload"));
								this.update();
							}),
					);
				},
			},
			{
				name: t("settings.debug.name"),
				desc: t("settings.debug.desc"),
				render: (s) => {
					s.settingEl.setAttr("data-opc-search", searchText(t, ["settings.debug.name", "settings.debug.desc", "settings.debug.simple"]));
					s.settingEl.setAttr("data-opc-tab", "home");
					addSimpleLine(s.descEl, t("settings.debug.simple"));
					s.addToggle((toggle) =>
						toggle.setValue(host.settings.debug).onChange(async (value) => {
							host.settings.debug = value;
							host.setDebug(value);
							await host.saveSettings();
						}),
					);
				},
			},
		];

		for (const group of SETTINGS_GROUP_ORDER) {
			const modules = host.modules.ordered.filter((m) => m.group === group);
			if (modules.length === 0) continue;
			items.push({
				type: "group",
				heading: t(`group.${group}`),
				cls: this.groupCls(group),
				extraButtons: [(b) => this.collapseButton(b, group)],
				items: modules.map((def) => ({
					name: t(def.name),
					desc: t(def.description),
					aliases: optionNames(def, t),
					render: (s) => this.renderModule(s, def),
				})),
			});
		}

		items.push({
			type: "group",
			items: [
				{
					name: t("settings.coexistence.name"),
					desc: t("settings.coexistence.desc"),
					render: (s) => {
						s.settingEl.setAttr("data-opc-search", searchText(t, ["settings.coexistence.name", "settings.coexistence.desc", "settings.coexistence.simple"]));
					s.settingEl.setAttr("data-opc-tab", "home");
						addSimpleLine(s.descEl, t("settings.coexistence.simple"));
						s.addButton((b) =>
							b.setButtonText(t("settings.coexistence.button")).onClick(async () => {
								host.settings.coexistence.acknowledged = [];
								await host.saveSettings();
								new Notice(t("settings.coexistence.reset.done"));
							}),
						);
					},
				},
			],
		});
		return items;
	}

	private groupCls(group: string): string {
		return `opc-settings-group${this.collapsed.has(group) ? " is-opc-collapsed" : ""}`;
	}

	private saveCollapsed(): void {
		try {
			this.app.saveLocalStorage(COLLAPSED_KEY, [...this.collapsed]);
		} catch {
			// Not remembered; harmless.
		}
	}

	private setCollapsed(groupEl: HTMLElement, group: string, collapsed: boolean): void {
		if (collapsed) this.collapsed.add(group);
		else this.collapsed.delete(group);
		groupEl.toggleClass("is-opc-collapsed", collapsed);
		const button = groupEl.querySelector<HTMLElement>(".opc-collapse-button");
		if (button) setIcon(button, collapsed ? "chevron-right" : "chevron-down");
	}

	/** The arrow in a group heading; clicking the heading text toggles it too. */
	private collapseButton(b: ExtraButtonComponent, group: string): void {
		const t = this.host.t();
		b.extraSettingsEl.addClass("opc-collapse-button");
		b.setIcon(this.collapsed.has(group) ? "chevron-right" : "chevron-down").setTooltip(t("settings.collapse.toggle"));
		const toggle = () => {
			const groupEl = b.extraSettingsEl.closest<HTMLElement>(".setting-group");
			if (!groupEl) return;
			this.setCollapsed(groupEl, group, !this.collapsed.has(group));
			this.saveCollapsed();
		};
		b.onClick(toggle);
		// The heading exists once the group is mounted.
		window.setTimeout(() => {
			const heading = b.extraSettingsEl.closest<HTMLElement>(".setting-item-heading");
			const nameEl = heading?.querySelector<HTMLElement>(".setting-item-name");
			if (!nameEl || nameEl.hasClass("opc-collapse-name")) return;
			nameEl.addClass("opc-collapse-name");
			nameEl.addEventListener("click", toggle);
		});
	}

	/**
	 * Where the plugin's folder sits: a button opens the list of vault folders (searchable), the row
	 * shows the resulting folder, and Apply moves the files there.
	 */
	private renderFilesFolder(s: Setting): void {
		const { host } = this;
		const t = host.t();
		s.settingEl.setAttr("data-opc-search", searchText(t, ["settings.filesFolder.name", "settings.filesFolder.desc", "settings.filesFolder.simple"]));
		s.settingEl.setAttr("data-opc-tab", "home");
		addSimpleLine(s.descEl, t("settings.filesFolder.simple"));
		const current = host.settings.filesFolder;
		const { name } = splitFolder(current);
		let parent = splitFolder(current).parent;
		const target = () => (parent ? `${parent}/${name}` : name);
		const preview = s.descEl.createDiv({ cls: "opc-files-folder-preview" });
		let pick: ButtonComponent | null = null;
		let apply: ButtonComponent | null = null;
		const refresh = () => {
			// A folder icon beside the folder's name, so it reads as "choose a place".
			if (pick) {
				pick.buttonEl.empty();
				setIcon(pick.buttonEl.createSpan({ cls: "opc-files-folder-icon" }), "folder-open");
				pick.buttonEl.createSpan({ text: parent || t("settings.filesFolder.root") });
			}
			preview.setText(t("settings.filesFolder.preview", { path: target() }));
			preview.toggleClass("is-changed", target() !== current);
			apply?.setDisabled(target() === current);
		};
		s.addButton((b) => {
			pick = b;
			b.setTooltip(t("settings.filesFolder.choose"))
				.onClick(() =>
					new FolderPickModal(this.app, { placeholder: t("settings.filesFolder.search"), root: t("settings.filesFolder.root") }, current, (path) => {
						parent = path;
						refresh();
					}).open(),
				);
			b.buttonEl.addClass("opc-files-folder-pick");
		});
		s.addButton((b) => {
			apply = b;
			b.setButtonText(t("settings.filesFolder.apply"))
				.setCta()
				.onClick(async () => {
					const to = cleanFolderPath(target());
					if (!to) {
						new Notice(t("settings.filesFolder.invalid"));
						return;
					}
					b.setDisabled(true);
					try {
						const result = await host.applyFilesFolder(to);
						const kept = result.kept ? ` ${t("settings.filesFolder.kept", { count: result.kept })}` : "";
						new Notice(t("settings.filesFolder.done", { path: to, count: result.moved }) + kept);
					} catch (error) {
						logError("[overpowered-canvas] could not move the plugin's files", error);
						new Notice(t("settings.filesFolder.failed"));
					}
					this.update();
				});
		});
		refresh();
	}

	/**
	 * The tab bar at the top (as in PDF++): a few icons, each showing one part of the settings,
	 * and "All". A tab with one module also lists the parts of its options. Searching shows
	 * everything that matches, whatever the tab.
	 */
	private renderTabs(s: Setting): void {
		const t = this.host.t();
		s.settingEl.addClass("opc-settings-tabs-row");
		s.settingEl.setAttr("data-opc-tab", "always");
		s.infoEl.remove();
		const bar = s.settingEl.createDiv({ cls: "opc-settings-tabs", attr: { role: "tablist" } });
		const parts = s.settingEl.createDiv({ cls: "opc-settings-tab-parts" });
		const buttons = new Map<string, HTMLElement>();
		for (const tab of SETTINGS_TABS) {
			const b = bar.createEl("button", { cls: "opc-settings-tab", attr: { role: "tab", "aria-label": t(tab.label), "data-tab": tab.id } });
			setIcon(b.createSpan({ cls: "opc-settings-tab-icon" }), tab.icon);
			b.createSpan({ cls: "opc-settings-tab-label", text: t(tab.label) });
			b.addEventListener("click", (e) => {
				e.preventDefault();
				this.setTab(tab.id);
			});
			buttons.set(tab.id, b);
		}
		this.showTab = () => {
			for (const [id, b] of buttons) b.toggleClass("is-active", id === this.tab);
			this.applyTab(parts);
		};
		// The rows exist once the groups are mounted.
		window.setTimeout(() => this.showTab?.());
	}

	private showTab: (() => void) | null = null;

	private setTab(id: string): void {
		this.tab = id;
		try {
			this.app.saveLocalStorage(TAB_KEY, id);
		} catch {
			// Not remembered; harmless.
		}
		this.showTab?.();
		this.containerEl.closest(".vertical-tab-content, .modal-content")?.scrollTo({ top: 0 });
	}

	/** Shows the rows of the current tab; a tab with one module lists the parts of its options. */
	private applyTab(parts: HTMLElement): void {
		if (queryWords(this.query).length) return;
		const tab = SETTINGS_TABS.find((x) => x.id === this.tab) ?? SETTINGS_TABS[0]!;
		const shows = (row: HTMLElement): boolean => {
			const own = row.getAttribute("data-opc-tab");
			if (own === "always" || tab.id === "all") return true;
			if (own) return own.split(" ").includes(tab.id);
			const module = row.getAttribute("data-opc-module") ?? "";
			const group = row.getAttribute("data-opc-group") ?? "";
			if (tab.modules?.includes(module)) return true;
			if (SETTINGS_TABS.some((x) => !x.shared && x.modules?.includes(module))) return false;
			return !!tab.groups?.includes(group);
		};
		// A tab showing a part of a module: the rest of that module's options are hidden.
		this.containerEl.toggleAttribute("data-opc-part", !!tab.part);
		for (const el of Array.from(this.containerEl.querySelectorAll<HTMLElement>(".opc-part-shown"))) el.removeClass("opc-part-shown");
		if (tab.part) for (const el of Array.from(this.containerEl.querySelectorAll<HTMLElement>(`.${tab.part}`))) el.addClass("opc-part-shown");
		const isRow = ".setting-item[data-opc-tab], .setting-item[data-opc-module]";
		for (const row of Array.from(this.containerEl.querySelectorAll<HTMLElement>(isRow))) row.toggleClass(TAB_HIDDEN, !shows(row));
		for (const groupEl of Array.from(this.containerEl.querySelectorAll<HTMLElement>(".setting-group"))) {
			const rows = Array.from(groupEl.querySelectorAll<HTMLElement>(isRow));
			if (!rows.length) continue;
			const any = rows.some((r) => !r.hasClass(TAB_HIDDEN));
			groupEl.toggleClass(TAB_HIDDEN, !any);
			// A tab opens what it shows.
			if (any && tab.id !== "all") {
				const group = SETTINGS_GROUP_ORDER.find((g) => groupEl.querySelector(`[data-opc-group="${g}"]`));
				if (group && this.collapsed.has(group)) this.setCollapsed(groupEl, group, false);
			}
		}
		// The parts of a single module's options (its headings), to jump to.
		parts.empty();
		const only = tab.modules?.length === 1 ? this.containerEl.querySelector<HTMLElement>(`.setting-item[data-opc-module="${tab.modules[0]}"]`) : null;
		const headings = only ? Array.from(only.querySelectorAll<HTMLElement>(".opc-module-options .setting-item-heading")) : [];
		parts.toggleClass("is-empty", !headings.length);
		for (const heading of headings) {
			const b = parts.createEl("button", { cls: "opc-settings-tab-part", text: heading.querySelector(".setting-item-name")?.textContent ?? "" });
			b.addEventListener("click", (e) => {
				e.preventDefault();
				heading.scrollIntoView({ block: "start", behavior: "smooth" });
			});
		}
	}

	/** The tutorial cards; starting one closes the settings window. */
	private renderTutorials(s: Setting, host: TutorialListHost, which: "extension" | "original"): void {
		s.settingEl.addClass("opc-settings-tutorials-row");
		s.settingEl.setAttr("data-opc-tab", which === "extension" ? "home extension" : "home");
		s.nameEl.remove();
		const list = s.settingEl.createDiv({ cls: "opc-tutorials-in-settings" });
		this.tutorialFilters[which] = renderTutorialList(list, host, () => (this.app as unknown as { setting?: { close(): void } }).setting?.close());
	}

	/** The settings group holding the extension's tutorials (the first tutorials group). */
	private extensionTutorialsGroup(): HTMLElement | null {
		return this.containerEl.querySelector<HTMLElement>(".setting-group.opc-settings-tutorials");
	}

	/** Search box and collapse / expand all, below the tutorials and above everything else. */
	private renderSearch(s: Setting): void {
		const t = this.host.t();
		s.settingEl.addClass("opc-settings-search");
		s.settingEl.setAttr("data-opc-tab", "always");
		s.infoEl.remove();
		s.addSearch((search) => {
			search.setPlaceholder(t("settings.search.placeholder")).setValue(this.query);
			search.onChange((value) => {
				this.query = value;
				this.applyFilter();
			});
			this.searchInput = search;
		});
		// What matches, as a list to jump to: tap an option to go there.
		this.suggestEl = s.settingEl.createDiv({ cls: "opc-settings-suggest" });
		s.addExtraButton((b) =>
			b
				.setIcon("chevrons-down-up")
				.setTooltip(t("settings.collapse.all"))
				.onClick(() => this.collapseAll(true)),
		);
		s.addExtraButton((b) =>
			b
				.setIcon("chevrons-up-down")
				.setTooltip(t("settings.collapse.none"))
				.onClick(() => this.collapseAll(false)),
		);
		// Rows render after this one; filter them once they exist.
		window.setTimeout(() => this.applyFilter());
	}

	private searchInput: { setValue(v: string): unknown } | null = null;
	private suggestEl: HTMLElement | null = null;

	/** The options (and modules) matching the search, by name, to jump to. */
	private renderSuggestions(words: readonly string[]): void {
		const box = this.suggestEl;
		if (!box) return;
		box.empty();
		box.toggle(words.length > 0);
		if (!words.length) return;
		const t = this.host.t();
		const rows = Array.from(this.containerEl.querySelectorAll<HTMLElement>(".setting-item[data-opc-module], .opc-module-options .setting-item:not(.setting-item-heading)"));
		const found: { row: HTMLElement; name: string; where: string }[] = [];
		for (const row of rows) {
			const name = row.querySelector(":scope > .setting-item-info > .setting-item-name")?.textContent?.trim() ?? "";
			const desc = row.querySelector(":scope > .setting-item-info > .setting-item-description")?.textContent ?? "";
			if (!name || !matches(words, normalize(name), normalize(desc))) continue;
			const module = row.closest<HTMLElement>(".setting-item[data-opc-module]");
			const where = module && module !== row ? (module.querySelector(":scope > .setting-item-info > .setting-item-name")?.textContent?.trim() ?? "") : "";
			found.push({ row, name, where });
			if (found.length >= MAX_SUGGESTIONS) break;
		}
		if (!found.length) {
			box.createDiv({ cls: "opc-settings-suggest-none", text: t("settings.search.none") });
			return;
		}
		for (const f of found) {
			const b = box.createEl("button", { cls: "opc-settings-suggest-item" });
			b.createSpan({ cls: "opc-settings-suggest-name", text: f.name });
			if (f.where) b.createSpan({ cls: "opc-settings-suggest-where", text: f.where });
			b.addEventListener("click", (e) => {
				e.preventDefault();
				this.jumpTo(f.row);
			});
		}
	}

	/** Clears the search, shows the option's tab and section, and scrolls to it (it flashes). */
	private jumpTo(row: HTMLElement): void {
		this.query = "";
		this.searchInput?.setValue("");
		this.applyFilter();
		const module = row.closest<HTMLElement>(".setting-item[data-opc-module]");
		const moduleId = module?.getAttribute("data-opc-module") ?? "";
		const group = module?.getAttribute("data-opc-group") ?? "";
		const tab = SETTINGS_TABS.find((x) => x.modules?.includes(moduleId)) ?? SETTINGS_TABS.find((x) => x.groups?.includes(group)) ?? SETTINGS_TABS.find((x) => x.id === "all")!;
		this.setTab(tab.id);
		const groupEl = row.closest<HTMLElement>(".setting-group");
		const g = SETTINGS_GROUP_ORDER.find((x) => groupEl?.querySelector(`[data-opc-group="${x}"]`));
		if (groupEl && g && this.collapsed.has(g)) this.setCollapsed(groupEl, g, false);
		window.setTimeout(() => {
			row.scrollIntoView({ block: "center", behavior: "smooth" });
			row.addClass("opc-settings-flash");
			window.setTimeout(() => row.removeClass("opc-settings-flash"), 1800);
		}, 60);
	}

	private collapseAll(collapsed: boolean): void {
		for (const groupEl of Array.from(this.containerEl.querySelectorAll<HTMLElement>(".setting-group.opc-settings-group"))) {
			const group = SETTINGS_GROUP_ORDER.find((g) => groupEl.querySelector(`[data-opc-group="${g}"]`));
			if (group) this.setCollapsed(groupEl, group, collapsed);
		}
		this.saveCollapsed();
	}

	/**
	 * Keeps what contains the query in its name or description: modules, and inside them the options
	 * (all of them when the module's name has the query). A query shows collapsed groups.
	 */
	private applyFilter(): void {
		const words = queryWords(this.query);
		this.containerEl.toggleClass("opc-settings-searching", words.length > 0);
		this.renderSuggestions(words);
		// A search looks through every tab; without one, the tab's rows again.
		if (words.length) for (const el of Array.from(this.containerEl.querySelectorAll(`.${TAB_HIDDEN}`))) el.removeClass(TAB_HIDDEN);
		else this.showTab?.();
		for (const groupEl of Array.from(this.containerEl.querySelectorAll<HTMLElement>(".setting-group"))) {
			if (groupEl.hasClass("opc-settings-tabs-group")) continue;
			// The tutorial cards are found by their titles, summaries and steps.
			if (groupEl.hasClass("opc-settings-tutorials")) {
				const which = groupEl.querySelector(".opc-tutorials-in-settings") && groupEl === this.extensionTutorialsGroup() ? "extension" : "original";
				const shown = this.tutorialFilters[which]?.(this.query) ?? 0;
				groupEl.toggleClass(SEARCH_HIDDEN, words.length > 0 && shown === 0);
				continue;
			}
			let any = false;
			for (const row of Array.from(groupEl.querySelectorAll<HTMLElement>(".setting-items > .setting-item[data-opc-search]"))) {
				const shownOptions = filterOptions(row, words);
				const match = shownOptions || matches(words, row.getAttribute("data-opc-search") ?? "");
				row.toggleClass(SEARCH_HIDDEN, !match);
				any ||= match;
			}
			groupEl.toggleClass(SEARCH_HIDDEN, words.length > 0 && !any);
		}
	}

	/** The module row; returns the cleanup of its options block. */
	private renderModule(setting: Setting, def: AnyModule): () => void {
		const { host } = this;
		const t = host.t();
		const status = host.modules.status(def.id);
		const simpleOfModule = simpleKey(def.name);
		setting.settingEl.setAttr("data-opc-search", searchText(t, [def.name, def.description, ...(simpleOfModule ? [simpleOfModule] : [])]));
		setting.settingEl.setAttr("data-opc-search-name", searchText(t, [def.name]));
		setting.settingEl.setAttr("data-opc-group", def.group);
		setting.settingEl.setAttr("data-opc-module", def.id);
		setting.setName(t(def.name));

		const desc = createFragment((f) => {
			f.appendText(t(def.description));
			if (simpleOfModule) addSimpleLine(f, t(simpleOfModule));
			const notes: string[] = [];
			if (status === "unavailable") notes.push(t("settings.module.desktopOnly"));
			if (status === "failed") notes.push(t("settings.module.failed"));
			if (def.dependsOn?.length)
				notes.push(t("settings.module.requires", { modules: def.dependsOn.map((id) => { const d = host.modules.get(id); return d ? t(d.name) : id; }).join(", ") }));
			for (const note of notes) {
				f.createEl("br");
				f.createSpan({ cls: "opc-setting-note", text: note });
			}
		});
		setting.setDesc(desc);

		if (def.renderSettings || Object.keys(def.defaultSettings).length > 0) {
			setting.addExtraButton((b) =>
				b
					.setIcon("rotate-ccw")
					.setTooltip(t("settings.module.reset"))
					.onClick(async () => {
						await host.modules.resetSettings(def.id);
						new Notice(t("settings.module.reset.done", { module: t(def.name) }));
						this.update();
					}),
			);
		}

		setting.addToggle((toggle) =>
			toggle
				.setValue(status === "enabled")
				.setDisabled(status === "unavailable")
				.onChange(async (value) => {
					await host.modules.setEnabled(def.id, value);
					this.update();
				}),
		);

		const ctx = host.modules.contextOf(def.id);
		if (status === "enabled" && ctx && def.renderSettings) {
			// Inside the row (the settings framework owns the list of rows), wrapped onto its own line.
			setting.settingEl.addClass("opc-has-options");
			const optionsEl = setting.settingEl.createDiv({ cls: "opc-module-options" });
			// One module's options failing must not take the whole settings page with it.
			try {
				def.renderSettings(optionsEl, ctx);
				finishOptionRows(optionsEl, def, t);
			} catch (e) {
				logError(`[overpowered-canvas] settings of ${def.id}`, e);
			}
			return () => {
				optionsEl.remove();
				setting.settingEl.removeClass("opc-has-options");
			};
		}
		return () => {};
	}
}

/** "<x>.name" → "<x>.simple", any other key → "<key>.simple", if that plain-language explanation exists. */
function simpleKey(key: I18nKey): I18nKey | null {
	const simple = (key.endsWith(".name") ? key.replace(/name$/, "simple") : `${key}.simple`) as I18nKey;
	return simple in en ? simple : null;
}

function addSimpleLine(parent: DocumentFragment | HTMLElement, text: string): void {
	const line = parent.createDiv({ cls: "opc-setting-simple" });
	setIcon(line.createSpan({ cls: "opc-setting-simple-icon" }), "lightbulb");
	line.createSpan({ text });
}

/** Adds the plain-language line to each option row, found by its (translated) name, and what it is searched by. */
function finishOptionRows(optionsEl: HTMLElement, def: AnyModule, t: Translate): void {
	const prefix = def.name.replace(/name$/, "");
	const byName = new Map<string, I18nKey>();
	for (const key of Object.keys(en) as I18nKey[]) if (key !== def.name && key.startsWith(prefix)) byName.set(t(key), key);
	for (const row of Array.from(optionsEl.querySelectorAll<HTMLElement>(".setting-item"))) {
		const name = row.querySelector(".setting-item-name")?.textContent ?? "";
		const key = byName.get(name);
		const descEl = row.querySelector<HTMLElement>(".setting-item-description");
		const simple = key && simpleKey(key);
		if (simple && descEl) addSimpleLine(descEl, t(simple));
		const desc = key?.replace(/name$/, "desc") as I18nKey | undefined;
		const english = [key, desc, simple].flatMap((k) => (k && k in en ? [en[k]] : []));
		row.setAttr("data-opc-search", normalize([name, descEl?.textContent ?? "", ...english].join(" | ")));
	}
}

/**
 * Shows only a module's options that contain the query (words of the module's name count for all of
 * them); a heading stays with what is shown below it. Returns whether the module has anything to show.
 */
function filterOptions(row: HTMLElement, words: readonly string[]): boolean {
	const optionsEl = row.querySelector<HTMLElement>(".opc-module-options");
	if (!optionsEl) return false;
	const name = row.getAttribute("data-opc-search-name") ?? "";
	const options = Array.from(optionsEl.querySelectorAll<HTMLElement>(".setting-item"));
	for (const option of options) {
		const text = option.getAttribute("data-opc-search") ?? normalize(option.textContent ?? "");
		option.toggleClass(SEARCH_HIDDEN, !matches(words, text, name));
	}
	for (const heading of options.filter((o) => o.hasClass("setting-item-heading"))) {
		for (let el = heading.nextElementSibling; el && !el.hasClass("setting-item-heading"); el = el.nextElementSibling) {
			if (el.hasClass("setting-item") && !el.hasClass(SEARCH_HIDDEN)) heading.removeClass(SEARCH_HIDDEN);
		}
	}
	const shown = matches(words, name) || options.some((o) => !o.hasClass(SEARCH_HIDDEN));
	optionsEl.toggleClass(SEARCH_HIDDEN, !shown);
	return shown;
}

/** Names of a module's own settings (keys "<module>.….name"), so the settings search finds them. */
function optionNames(def: AnyModule, t: Translate): string[] {
	const prefix = def.name.replace(/name$/, "");
	return (Object.keys(en) as I18nKey[]).filter((k) => k !== def.name && k.startsWith(prefix) && k.endsWith(".name")).map((k) => t(k));
}
