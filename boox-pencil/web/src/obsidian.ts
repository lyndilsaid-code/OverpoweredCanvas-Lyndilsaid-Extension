/**
 * The part of Obsidian's API that the plugin's paper, pens, pages and lasso use, for the app. The
 * bundle resolves `import … from "obsidian"` to this file, so the plugin's modules run unchanged.
 */
import DOMPurify from "dompurify";
import { marked } from "marked";
import icons from "app-icons";
import { AppFile, AppFolder, FILE_URL, files, SOUNDS } from "./files";

type Fn = (...args: unknown[]) => unknown;

// ---- events and components

export interface EventRef {
	owner: Events;
	name: string;
	cb: Fn;
}

export class Events {
	private readonly all = new Map<string, EventRef[]>();
	on(name: string, cb: Fn, ctx?: unknown): EventRef {
		const ref: EventRef = { owner: this, name, cb: ctx ? cb.bind(ctx) : cb };
		this.all.set(name, [...(this.all.get(name) ?? []), ref]);
		return ref;
	}
	off(name: string, cb: Fn): void {
		this.all.set(name, (this.all.get(name) ?? []).filter((r) => r.cb !== cb));
	}
	offref(ref: EventRef): void {
		this.all.set(ref.name, (this.all.get(ref.name) ?? []).filter((r) => r !== ref));
	}
	trigger(name: string, ...args: unknown[]): void {
		for (const ref of this.all.get(name) ?? []) {
			try {
				ref.cb(...args);
			} catch (e) {
				console.error(e);
			}
		}
	}
}

export class Component {
	private kids: Component[] = [];
	private undo: (() => unknown)[] = [];
	private loaded = false;
	load(): void {
		if (this.loaded) return;
		this.loaded = true;
		this.onload();
		for (const k of this.kids) k.load();
	}
	onload(): void {}
	unload(): void {
		if (!this.loaded) return;
		this.loaded = false;
		for (const k of this.kids.splice(0)) k.unload();
		for (const f of this.undo.splice(0).reverse()) f();
		this.onunload();
	}
	onunload(): void {}
	addChild<T extends Component>(c: T): T {
		this.kids.push(c);
		if (this.loaded) c.load();
		return c;
	}
	removeChild<T extends Component>(c: T): T {
		this.kids = this.kids.filter((k) => k !== c);
		c.unload();
		return c;
	}
	register(f: () => unknown): void {
		this.undo.push(f);
	}
	registerEvent(ref: EventRef): void {
		this.register(() => ref.owner.offref(ref));
	}
	registerDomEvent(el: EventTarget, type: string, cb: EventListener, options?: boolean | AddEventListenerOptions): void {
		el.addEventListener(type, cb, options);
		this.register(() => el.removeEventListener(type, cb, options));
	}
	registerInterval(id: number): number {
		this.register(() => window.clearInterval(id));
		return id;
	}
}

export interface Debouncer {
	(...args: unknown[]): Debouncer;
	cancel(): Debouncer;
	run(): unknown;
}

/** As Obsidian's: `run` does at once what waits, and nothing when nothing does. */
export function debounce(cb: Fn, ms = 0, reset = false): Debouncer {
	let timer = 0;
	let args: unknown[] = [];
	const go = () => {
		timer = 0;
		return cb(...args);
	};
	const d = ((...a: unknown[]) => {
		args = a;
		if (timer && reset) {
			window.clearTimeout(timer);
			timer = 0;
		}
		if (!timer) timer = window.setTimeout(go, ms);
		return d;
	}) as Debouncer;
	d.cancel = () => {
		window.clearTimeout(timer);
		timer = 0;
		return d;
	};
	d.run = () => {
		if (!timer) return undefined;
		window.clearTimeout(timer);
		return go();
	};
	return d;
}

// ---- icons and tooltips

const custom = new Map<string, string>();
export function addIcon(id: string, svg: string): void {
	custom.set(id, svg);
}
export function getIconIds(): string[] {
	return [...Object.keys(icons), ...custom.keys()];
}
export function getIcon(id: string): SVGSVGElement | null {
	const name = id.replace(/^lucide-/, "");
	const own = custom.get(id);
	const inner = own ?? icons[name];
	if (!inner) return null;
	const box = document.createElement("div");
	box.innerHTML = own
		? `<svg class="svg-icon ${name}" viewBox="0 0 100 100" width="24" height="24" fill="none" stroke="currentColor">${inner}</svg>`
		: `<svg class="svg-icon lucide-${name}" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;
	return box.firstElementChild as SVGSVGElement;
}
export function setIcon(el: HTMLElement, id: string): void {
	el.replaceChildren();
	const svg = getIcon(id);
	if (svg) el.appendChild(svg);
	else if (id) console.warn("icon missing", id);
}
export function setTooltip(el: HTMLElement, text: string): void {
	el.setAttribute("aria-label", text);
}

// ---- platform

export const Platform = {
	isMobile: true,
	isMobileApp: true,
	isTablet: true,
	isPhone: false,
	isDesktop: false,
	isDesktopApp: false,
	isIosApp: false,
	isAndroidApp: true,
	isMacOS: false,
	isWin: false,
	isLinux: false,
	isSafari: false,
};
export const Keymap = {
	isModEvent: (e?: MouseEvent | KeyboardEvent | null) => !!e && (e.ctrlKey || e.metaKey),
	isModifier: () => false,
};
export const normalizePath = (path: string) => path.replace(/[\\/]+/g, "/").replace(/^\/|\/$/g, "") || "/";
export const getLanguage = () => navigator.language || "en";
export const requestUrl = () => Promise.reject(new Error("The app has no network access"));
export const sanitizeHTMLToDom = (html: string): DocumentFragment => DOMPurify.sanitize(html, { RETURN_DOM_FRAGMENT: true });
export function arrayBufferToBase64(buffer: ArrayBuffer): string {
	// In pieces: a long recording is tens of megabytes.
	const all = new Uint8Array(buffer);
	const out: string[] = [];
	for (let i = 0; i < all.length; i += 24_576) out.push(btoa(String.fromCharCode(...all.subarray(i, i + 24_576))));
	return out.join("");
}

// ---- what lies over the page: the pen must not draw through it

/** Open menus, windows and panels. */
export const over = new Set<HTMLElement>();
function cover(el: HTMLElement): void {
	document.body.appendChild(el);
	over.add(el);
}
function uncover(el: HTMLElement): void {
	el.remove();
	over.delete(el);
}

// ---- notices

export class Notice {
	readonly noticeEl: HTMLElement;
	readonly messageEl: HTMLElement;
	readonly containerEl: HTMLElement;
	private timer = 0;
	constructor(message: string | DocumentFragment, ms = 5000) {
		this.noticeEl = this.messageEl = this.containerEl = createDiv({ cls: "notice", text: message as string });
		let box = document.querySelector<HTMLElement>(".notice-container");
		if (!box) box = document.body.createDiv({ cls: "notice-container" });
		// No cover: the fast ink stays on around it (see BARS in ink-bridge).
		box.appendChild(this.noticeEl);
		this.noticeEl.addEventListener("click", () => this.hide());
		if (ms > 0) this.timer = window.setTimeout(() => this.hide(), ms);
	}
	setMessage(message: string | DocumentFragment): this {
		this.noticeEl.setText(message as string);
		return this;
	}
	hide(): void {
		window.clearTimeout(this.timer);
		this.noticeEl.remove();
	}
}

// ---- menus

export class MenuItem {
	readonly dom: HTMLElement;
	private readonly iconEl: HTMLElement;
	private readonly titleEl: HTMLElement;
	private readonly checkEl: HTMLElement;
	private cb: Fn | null = null;
	private sub: Menu | null = null;
	disabled = false;
	section = "";
	constructor(private readonly menu: Menu) {
		this.dom = createDiv({ cls: "menu-item tappable" });
		this.iconEl = this.dom.createDiv({ cls: "menu-item-icon" });
		this.titleEl = this.dom.createDiv({ cls: "menu-item-title" });
		this.checkEl = this.dom.createDiv({ cls: "menu-item-icon mod-checked" });
		this.dom.addEventListener("click", (evt) => {
			evt.stopPropagation();
			if (this.disabled) return;
			if (this.sub) {
				const r = this.dom.getBoundingClientRect();
				this.sub.parent = this.menu;
				this.sub.showAtPosition({ x: r.right - 24, y: r.top });
				return;
			}
			this.menu.hideAll();
			this.cb?.(evt);
		});
	}
	setTitle(title: string | DocumentFragment): this {
		this.titleEl.setText(title as string);
		return this;
	}
	setIcon(id: string | null): this {
		setIcon(this.iconEl, id ?? "");
		return this;
	}
	setChecked(on: boolean | null): this {
		setIcon(this.checkEl, on ? "check" : "");
		return this;
	}
	setDisabled(on: boolean): this {
		this.disabled = on;
		this.dom.toggleClass("is-disabled", on);
		return this;
	}
	setWarning(on: boolean): this {
		this.dom.toggleClass("is-warning", on);
		return this;
	}
	setIsLabel(on: boolean): this {
		this.dom.toggleClass("is-label", on);
		return this.setDisabled(on);
	}
	setSection(id: string): this {
		this.section = id;
		return this;
	}
	setSubmenu(): Menu {
		this.sub ??= new Menu();
		setIcon(this.checkEl, "chevron-right");
		return this.sub;
	}
	onClick(cb: Fn): this {
		this.cb = cb;
		return this;
	}
}

export class Menu extends Component {
	readonly items: { dom: HTMLElement }[] = [];
	readonly dom = createDiv({ cls: "menu" });
	private readonly back = createDiv({ cls: "menu-back" });
	private hidden: (() => unknown)[] = [];
	parent: Menu | null = null;
	/** Something was pressed since it opened. */
	private pressed = false;
	constructor() {
		super();
		this.back.addEventListener("pointerdown", (e) => {
			this.pressed = true;
			if (e.target === this.back) this.hide();
		});
		// A menu opened by a long press near the bottom comes up under the finger: lifting it chooses nothing.
		this.back.addEventListener("click", (e) => {
			if (this.pressed || e.detail === 0) return;
			e.stopPropagation();
			e.preventDefault();
		}, true);
		this.back.addEventListener("contextmenu", (e) => e.preventDefault());
		this.back.appendChild(this.dom);
	}
	addItem(make: (item: MenuItem) => unknown): this {
		const item = new MenuItem(this);
		make(item);
		this.items.push(item);
		return this;
	}
	addSeparator(): this {
		this.items.push({ dom: createDiv({ cls: "menu-separator" }) });
		return this;
	}
	setNoIcon(): this {
		return this;
	}
	setUseNativeMenu(): this {
		return this;
	}
	showAtMouseEvent(evt: MouseEvent): this {
		return this.showAtPosition({ x: evt.clientX, y: evt.clientY });
	}
	showAtPosition(at: { x: number; y: number }): this {
		if (!this.items.length) return this;
		this.dom.replaceChildren(...this.items.map((i) => i.dom));
		this.pressed = false;
		cover(this.back);
		const { width, height } = this.dom.getBoundingClientRect();
		this.dom.style.left = `${Math.max(4, Math.min(at.x, window.innerWidth - width - 4))}px`;
		this.dom.style.top = `${Math.max(4, Math.min(at.y, window.innerHeight - height - 4))}px`;
		return this;
	}
	onHide(cb: () => unknown): void {
		this.hidden.push(cb);
	}
	hide(): this {
		if (!over.has(this.back)) return this;
		uncover(this.back);
		for (const cb of this.hidden) cb();
		return this;
	}
	close(): void {
		this.hide();
	}
	hideAll(): void {
		this.hide();
		this.parent?.hideAll();
	}
}

// ---- windows

export class Modal {
	readonly containerEl = createDiv({ cls: "modal-container mod-dim" });
	readonly modalEl: HTMLElement;
	readonly titleEl: HTMLElement;
	readonly contentEl: HTMLElement;
	readonly scope = new Scope();
	shouldRestoreSelection = false;
	private readonly onKey = (e: KeyboardEvent) => {
		if (e.key === "Escape") this.close();
		else this.scope.run(e);
	};
	constructor(readonly app: App) {
		this.modalEl = this.containerEl.createDiv({ cls: "modal" });
		const x = this.modalEl.createDiv({ cls: "modal-close-button" });
		setIcon(x, "x");
		x.addEventListener("click", () => this.close());
		this.titleEl = this.modalEl.createDiv({ cls: "modal-title" });
		this.contentEl = this.modalEl.createDiv({ cls: "modal-content" });
		this.containerEl.addEventListener("click", (e) => {
			if (e.target === this.containerEl) this.close();
		});
	}
	open(): void {
		cover(this.containerEl);
		window.addEventListener("keydown", this.onKey);
		void this.onOpen();
	}
	close(): void {
		if (!over.has(this.containerEl)) return;
		window.removeEventListener("keydown", this.onKey);
		uncover(this.containerEl);
		void this.onClose();
	}
	onOpen(): unknown {
		return undefined;
	}
	onClose(): unknown {
		return undefined;
	}
	setTitle(title: string): this {
		this.titleEl.setText(title);
		return this;
	}
	setContent(content: string | DocumentFragment): this {
		this.contentEl.setText(content as string);
		return this;
	}
}

export abstract class SuggestModal<T> extends Modal {
	readonly inputEl: HTMLInputElement;
	readonly resultContainerEl: HTMLElement;
	limit = 100;
	emptyStateText = "";
	constructor(app: App) {
		super(app);
		this.modalEl.addClass("prompt");
		this.inputEl = this.contentEl.createEl("input", { cls: "prompt-input", type: "text" });
		this.resultContainerEl = this.contentEl.createDiv({ cls: "prompt-results" });
		this.inputEl.addEventListener("input", () => void this.fill());
	}
	override open(): void {
		super.open();
		void this.fill();
	}
	setPlaceholder(text: string): void {
		this.inputEl.placeholder = text;
	}
	setInstructions(): void {}
	private async fill(): Promise<void> {
		const found = await this.getSuggestions(this.inputEl.value);
		this.resultContainerEl.empty();
		for (const item of found.slice(0, this.limit)) {
			const el = this.resultContainerEl.createDiv({ cls: "suggestion-item" });
			this.renderSuggestion(item, el);
			el.addEventListener("click", (e) => {
				this.close();
				this.onChooseSuggestion(item, e);
			});
		}
	}
	abstract getSuggestions(query: string): T[] | Promise<T[]>;
	abstract renderSuggestion(item: T, el: HTMLElement): void;
	abstract onChooseSuggestion(item: T, evt: MouseEvent | KeyboardEvent): void;
}

export abstract class FuzzySuggestModal<T> extends SuggestModal<{ item: T; match: unknown }> {
	abstract getItems(): T[];
	abstract getItemText(item: T): string;
	abstract onChooseItem(item: T, evt: MouseEvent | KeyboardEvent): void;
	getSuggestions(query: string): { item: T; match: unknown }[] {
		const words = query.toLowerCase().split(/\s+/).filter(Boolean);
		return this.getItems().filter((i) => words.every((w) => this.getItemText(i).toLowerCase().includes(w))).map((item) => ({ item, match: null }));
	}
	renderSuggestion(s: { item: T }, el: HTMLElement): void {
		el.setText(this.getItemText(s.item));
	}
	onChooseSuggestion(s: { item: T }, evt: MouseEvent | KeyboardEvent): void {
		this.onChooseItem(s.item, evt);
	}
}

/** Keys of a view or window. */
export class Scope {
	private readonly keys: { mods: string[] | null; key: string | null; cb: (e: KeyboardEvent) => unknown }[] = [];
	register(mods: string[] | null, key: string | null, cb: (e: KeyboardEvent) => unknown): unknown {
		const k = { mods, key, cb };
		this.keys.push(k);
		return k;
	}
	unregister(handler: unknown): void {
		const i = this.keys.indexOf(handler as (typeof this.keys)[number]);
		if (i >= 0) this.keys.splice(i, 1);
	}
	run(e: KeyboardEvent): void {
		for (const k of [...this.keys]) {
			if (k.key !== null && k.key.toLowerCase() !== e.key.toLowerCase()) continue;
			if (k.mods?.includes("Mod") && !(e.ctrlKey || e.metaKey)) continue;
			if (k.mods?.includes("Shift") && !e.shiftKey) continue;
			if (k.cb(e) === false) {
				e.preventDefault();
				e.stopPropagation();
				return;
			}
		}
	}
}

// ---- rows of settings

abstract class Value<T, E extends HTMLElement> {
	protected cb: ((v: T) => unknown) | null = null;
	constructor(protected readonly el: E) {}
	abstract getValue(): T;
	abstract setValue(v: T): this;
	setDisabled(on: boolean): this {
		(this.el as unknown as { disabled: boolean }).disabled = on;
		return this;
	}
	onChange(cb: (v: T) => unknown): this {
		this.cb = cb;
		return this;
	}
	then(f: (x: this) => unknown): this {
		f(this);
		return this;
	}
	protected changed(): void {
		this.cb?.(this.getValue());
	}
}
class Text<E extends HTMLInputElement | HTMLTextAreaElement> extends Value<string, E> {
	readonly inputEl: E;
	constructor(el: E) {
		super(el);
		this.inputEl = el;
		el.addEventListener("input", () => this.changed());
	}
	getValue(): string {
		return this.inputEl.value;
	}
	setValue(v: string): this {
		this.inputEl.value = v;
		return this;
	}
	setPlaceholder(v: string): this {
		this.inputEl.placeholder = v;
		return this;
	}
}
class Toggle extends Value<boolean, HTMLInputElement> {
	readonly toggleEl: HTMLInputElement;
	constructor(parent: HTMLElement) {
		super(parent.createEl("input", { type: "checkbox", cls: "app-toggle" }));
		this.toggleEl = this.el;
		this.el.addEventListener("change", () => this.changed());
	}
	getValue(): boolean {
		return this.el.checked;
	}
	setValue(v: boolean): this {
		this.el.checked = v;
		return this;
	}
	setTooltip(text: string): this {
		setTooltip(this.el, text);
		return this;
	}
}
class Dropdown extends Value<string, HTMLSelectElement> {
	readonly selectEl: HTMLSelectElement;
	constructor(parent: HTMLElement) {
		super(parent.createEl("select", { cls: "dropdown" }));
		this.selectEl = this.el;
		this.el.addEventListener("change", () => this.changed());
	}
	addOption(value: string, text: string): this {
		this.el.createEl("option", { value, text });
		return this;
	}
	addOptions(all: Record<string, string>): this {
		for (const [k, v] of Object.entries(all)) this.addOption(k, v);
		return this;
	}
	getValue(): string {
		return this.el.value;
	}
	setValue(v: string): this {
		this.el.value = v;
		return this;
	}
}
class Slider extends Value<number, HTMLInputElement> {
	readonly sliderEl: HTMLInputElement;
	constructor(parent: HTMLElement) {
		super(parent.createEl("input", { type: "range", cls: "slider" }));
		this.sliderEl = this.el;
		this.el.addEventListener("input", () => this.changed());
	}
	setLimits(min: number, max: number, step: number | "any"): this {
		Object.assign(this.el, { min: String(min), max: String(max), step: String(step) });
		return this;
	}
	getValue(): number {
		return Number(this.el.value);
	}
	setValue(v: number): this {
		this.el.value = String(v);
		return this;
	}
	getValuePretty(): string {
		return this.el.value;
	}
	setDynamicTooltip(): this {
		return this;
	}
	setInstant(): this {
		return this;
	}
	showTooltip(): void {}
}
class Color extends Value<string, HTMLInputElement> {
	constructor(parent: HTMLElement) {
		super(parent.createEl("input", { type: "color" }));
		this.el.addEventListener("change", () => this.changed());
	}
	getValue(): string {
		return this.el.value;
	}
	setValue(v: string): this {
		this.el.value = v;
		return this;
	}
}
class Button {
	constructor(
		readonly buttonEl: HTMLElement,
		readonly extraSettingsEl = buttonEl,
	) {}
	setButtonText(text: string): this {
		this.buttonEl.setText(text);
		return this;
	}
	setIcon(id: string): this {
		setIcon(this.buttonEl, id);
		return this;
	}
	setCta(): this {
		this.buttonEl.addClass("mod-cta");
		return this;
	}
	setWarning(): this {
		this.buttonEl.addClass("mod-warning");
		return this;
	}
	setTooltip(text: string): this {
		setTooltip(this.buttonEl, text);
		return this;
	}
	setClass(cls: string): this {
		this.buttonEl.addClass(cls);
		return this;
	}
	setDisabled(on: boolean): this {
		this.buttonEl.toggleAttribute("disabled", on);
		this.buttonEl.toggleClass("is-disabled", on);
		return this;
	}
	onClick(cb: (e: MouseEvent) => unknown): this {
		this.buttonEl.addEventListener("click", (e) => void cb(e));
		return this;
	}
	then(f: (x: this) => unknown): this {
		f(this);
		return this;
	}
}

export class Setting {
	readonly settingEl: HTMLElement;
	readonly infoEl: HTMLElement;
	readonly nameEl: HTMLElement;
	readonly descEl: HTMLElement;
	readonly controlEl: HTMLElement;
	readonly components: unknown[] = [];
	constructor(parent: HTMLElement) {
		this.settingEl = parent.createDiv({ cls: "setting-item" });
		this.infoEl = this.settingEl.createDiv({ cls: "setting-item-info" });
		this.nameEl = this.infoEl.createDiv({ cls: "setting-item-name" });
		this.descEl = this.infoEl.createDiv({ cls: "setting-item-description" });
		this.controlEl = this.settingEl.createDiv({ cls: "setting-item-control" });
	}
	setName(name: string | DocumentFragment): this {
		this.nameEl.setText(name as string);
		return this;
	}
	setDesc(desc: string | DocumentFragment): this {
		this.descEl.setText(desc as string);
		return this;
	}
	setHeading(): this {
		this.settingEl.addClass("setting-item-heading");
		return this;
	}
	setClass(cls: string): this {
		this.settingEl.addClass(cls);
		return this;
	}
	setTooltip(text: string): this {
		setTooltip(this.nameEl, text);
		return this;
	}
	setDisabled(on: boolean): this {
		for (const c of this.components) (c as { setDisabled?(on: boolean): void }).setDisabled?.(on);
		return this;
	}
	clear(): this {
		this.controlEl.empty();
		this.components.length = 0;
		return this;
	}
	then(f: (x: this) => unknown): this {
		f(this);
		return this;
	}
	private put<C>(c: C, cb: (c: C) => unknown): this {
		this.components.push(c);
		cb(c);
		return this;
	}
	addText(cb: (c: Text<HTMLInputElement>) => unknown): this {
		return this.put(new Text(this.controlEl.createEl("input", { type: "text" })), cb);
	}
	addSearch(cb: (c: Text<HTMLInputElement>) => unknown): this {
		return this.put(new Text(this.controlEl.createEl("input", { type: "search" })), cb);
	}
	addTextArea(cb: (c: Text<HTMLTextAreaElement>) => unknown): this {
		return this.put(new Text(this.controlEl.createEl("textarea")), cb);
	}
	addToggle(cb: (c: Toggle) => unknown): this {
		return this.put(new Toggle(this.controlEl), cb);
	}
	addDropdown(cb: (c: Dropdown) => unknown): this {
		return this.put(new Dropdown(this.controlEl), cb);
	}
	addSlider(cb: (c: Slider) => unknown): this {
		return this.put(new Slider(this.controlEl), cb);
	}
	addColorPicker(cb: (c: Color) => unknown): this {
		return this.put(new Color(this.controlEl), cb);
	}
	addButton(cb: (c: Button) => unknown): this {
		return this.put(new Button(this.controlEl.createEl("button")), cb);
	}
	addExtraButton(cb: (c: Button) => unknown): this {
		return this.put(new Button(this.controlEl.createEl("button", { cls: "clickable-icon" })), cb);
	}
}

// ---- Markdown

/** `==marks==` and `[[links]]`, which plain Markdown does not know, on the text only. */
function obsidianMarks(html: string): string {
	return html
		.split(/(<[^>]*>)/)
		.map((part, i) =>
			i % 2
				? part
				: part
						.replace(/==([^=\n]+)==/g, "<mark>$1</mark>")
						.replace(/!?\[\[([^\]|]+)(?:\|([^\]]*))?\]\]/g, (_m, target: string, name?: string) => `<a class="internal-link" data-href="${target.replace(/"/g, "&quot;")}">${name || target}</a>`),
		)
		.join("");
}

export const MarkdownRenderer = {
	// eslint-disable-next-line @typescript-eslint/require-await
	async render(_app: unknown, text: string, el: HTMLElement): Promise<void> {
		const html = marked.parse(text.replace(/%%[\s\S]*?%%/g, ""), { async: false, gfm: true, breaks: true });
		// No pictures from outside: the app has no network, and a note must not call out.
		el.appendChild(DOMPurify.sanitize(obsidianMarks(html), { RETURN_DOM_FRAGMENT: true, FORBID_TAGS: ["style", "iframe", "form"] }));
	},
	renderMarkdown(text: string, el: HTMLElement): Promise<void> {
		return MarkdownRenderer.render(null, text, el);
	},
};
export const MarkdownPreviewRenderer = { registerPostProcessor() {}, unregisterPostProcessor() {} };
/** PDF.js comes with the first PDF: most of the time nobody needs it. */
let pdfJs: Promise<unknown> | null = null;
export function loadPdfJs(): Promise<unknown> {
	const script = (src: string) =>
		new Promise<void>((done, fail) => {
			const el = document.head.createEl("script");
			el.onload = () => done();
			el.onerror = () => fail(new Error(src));
			el.src = src;
		});
	return (pdfJs ??= Promise.all([script("pdf.js"), script("pdf-worker.js")]).then(
		() => {
			const w = window as unknown as { pdfjsLib: { GlobalWorkerOptions: { workerSrc: string } }; pdfWorkerText: string };
			w.pdfjsLib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(new Blob([w.pdfWorkerText], { type: "text/javascript" }));
			return w.pdfjsLib;
		},
		(e) => {
			pdfJs = null;
			throw e;
		},
	));
}
export function loadMathJax(): Promise<void> {
	return Promise.resolve();
}

// ---- files

export const TFile = AppFile;
export type TFile = AppFile;
export const TFolder = AppFolder;
export type TFolder = AppFolder;
export class TAbstractFile {
	path = "";
}

class Vault extends Events {
	readonly adapter = { exists: (path: string) => Promise.resolve(!!files.get(path)), mkdir: () => Promise.resolve() };
	getName(): string {
		return "boox";
	}
	getFileByPath(path: string): AppFile | null {
		return files.get(path);
	}
	getAbstractFileByPath(path: string): AppFile | AppFolder | null {
		return files.get(path) ?? files.folder(path);
	}
	getFiles(): AppFile[] {
		return files.every();
	}
	readBinary(file: AppFile): Promise<ArrayBuffer> {
		return files.bytes(file);
	}
	getMarkdownFiles(): AppFile[] {
		return [];
	}
	read(file: AppFile): Promise<string> {
		return Promise.resolve(files.read(file));
	}
	cachedRead(file: AppFile): Promise<string> {
		return this.read(file);
	}
	modify(file: AppFile, text: string): Promise<void> {
		files.write(file, text);
		this.trigger("modify", file);
		return Promise.resolve();
	}
	process(file: AppFile, f: (text: string) => string): Promise<string> {
		const text = f(files.read(file));
		files.write(file, text);
		this.trigger("modify", file);
		return Promise.resolve(text);
	}
	create(path: string, text: string): Promise<AppFile> {
		const file = path.endsWith(".canvas") ? files.create(path.replace(/^.*\//, "").replace(/\.canvas$/, ""), text) : files.put(path, text);
		this.trigger("create", file);
		return Promise.resolve(file);
	}
	createFolder(path: string): Promise<void> {
		if (files.folder(path)) return Promise.reject(new Error("Folder already exists."));
		files.shelve(path);
		return Promise.resolve();
	}
	/** Beside the books it is kept; anything else made here (a page as PDF or picture) goes to another app. */
	createBinary(path: string, data: ArrayBuffer): Promise<AppFile | void> {
		if (path.includes("/")) {
			const file = files.put(path, null, arrayBufferToBase64(data));
			this.trigger("create", file);
			return Promise.resolve(file);
		}
		files.share(path, arrayBufferToBase64(data));
		return Promise.resolve();
	}
	getResourcePath(file?: AppFile): string {
		return file ? FILE_URL + file.id : "";
	}
}

// ---- tabs: the page, and one drawer at the left

export class ItemView extends Component {
	readonly containerEl = createDiv({ cls: "workspace-leaf-content" });
	readonly contentEl: HTMLElement;
	readonly app: App;
	scope: Scope | null = null;
	constructor(readonly leaf: WorkspaceLeaf) {
		super();
		this.app = leaf.app;
		this.contentEl = this.containerEl.createDiv({ cls: "view-content" });
	}
	getViewType(): string {
		return "";
	}
	getDisplayText(): string {
		return "";
	}
	getIcon(): string {
		return "file";
	}
	onOpen(): Promise<void> {
		return Promise.resolve();
	}
	onClose(): Promise<void> {
		return Promise.resolve();
	}
	addAction(): HTMLElement {
		return createDiv();
	}
	navigation = false;
	onResize(): void {}
	getState(): Record<string, unknown> {
		return {};
	}
	setState(_state: unknown, _result?: unknown): Promise<void> {
		return Promise.resolve();
	}
	getEphemeralState(): Record<string, unknown> {
		return {};
	}
	setEphemeralState(_state: unknown): Promise<void> {
		return Promise.resolve();
	}
}
export class FileView extends ItemView {
	file: AppFile | null = null;
	allowNoFile = false;
	onLoadFile(_file: AppFile): Promise<void> {
		return Promise.resolve();
	}
	onUnloadFile(_file: AppFile): Promise<void> {
		return Promise.resolve();
	}
	override getState(): Record<string, unknown> {
		return { file: this.file?.path ?? null };
	}
	override async setState(state: unknown): Promise<void> {
		const path = (state as { file?: unknown } | null)?.file;
		const file = typeof path === "string" ? files.get(path) : null;
		if (!file || file === this.file) return;
		await this.dropFile();
		this.file = file;
		await this.onLoadFile(file);
	}
	async dropFile(): Promise<void> {
		const was = this.file;
		if (!was) return;
		await this.onUnloadFile(was);
		this.file = null;
	}
	canAcceptExtension(_ext: string): boolean {
		return false;
	}
}
export class TextFileView extends FileView {}
export class MarkdownView extends TextFileView {}

/** What holds a leaf outside the tabs (the plugin's floating panels, see core/panel-leaf). */
export class WorkspaceSplit {
	readonly containerEl = createDiv({ cls: "workspace-split" });
	getRoot(): unknown {
		return this;
	}
}

interface ViewState {
	type: string;
	state?: unknown;
	active?: boolean;
}

export class WorkspaceLeaf {
	view: ItemView | null = null;
	/** A floating panel's. */
	split: WorkspaceSplit | null = null;
	constructor(
		readonly app: App,
		readonly containerEl: HTMLElement,
	) {
		// The one in use: what is pressed, and what the pen is over (the fast ink must know before it comes down).
		const use = () => app.workspace.setActiveLeaf(this);
		containerEl.addEventListener("pointerdown", use, true);
		containerEl.addEventListener("pointerenter", (e) => e.pointerType === "pen" && use());
	}
	async setViewState(to: ViewState, eph?: unknown): Promise<void> {
		const { workspace } = this.app;
		const make = workspace.views.get(to.type);
		if (!make) return;
		if (this.view?.getViewType() !== to.type) {
			await this.empty();
			this.view = make(this);
			this.containerEl.replaceChildren(this.view.containerEl);
			this.view.load();
			await this.view.onOpen();
			// The modules take the empty board in first: what they add to a sheet comes in its order.
			workspace.trigger("layout-change");
		}
		if (this === workspace.side) await workspace.revealLeaf(this);
		if (to.active) workspace.setActiveLeaf(this);
		await this.view!.setState(to.state ?? {}, { history: false });
		if (eph) await this.view?.setEphemeralState(eph);
		workspace.trigger("file-open", (this.view as FileView | null)?.file ?? null);
		workspace.trigger("layout-change");
	}
	openFile(file: AppFile): Promise<void> {
		if (this === this.app.workspace.main) return this.app.workspace.openLinkText(file.path);
		const type = this.app.viewRegistry.getTypeByExtension(file.extension);
		return type ? this.setViewState({ type, state: { file: file.path } }) : Promise.resolve();
	}
	getViewState(): ViewState {
		return { type: this.view?.getViewType() ?? "empty", state: this.view?.getState() ?? {} };
	}
	getRoot(): unknown {
		if (this.split) return this.split.getRoot();
		const { workspace } = this.app;
		return this.containerEl.hasClass("app-drawer-body") ? workspace.leftSplit : workspace.rootSplit;
	}
	onResize(): void {
		this.view?.onResize();
	}
	private async empty(): Promise<void> {
		const view = this.view;
		if (!view) return;
		if (view instanceof FileView) await view.dropFile();
		await view.onClose();
		view.unload();
		this.view = null;
		this.containerEl.empty();
	}
	detach(): void {
		this.app.workspace.gone(this);
		void this.empty().then(() => this.app.workspace.trigger("layout-change"));
	}
}

class Workspace extends Events {
	readonly views = new Map<string, (leaf: WorkspaceLeaf) => ItemView>();
	/** The tab with the page (set by the app). */
	main: WorkspaceLeaf | null = null;
	/** The panel beside it, for a book or another sheet (set by the app). */
	side: WorkspaceLeaf | null = null;
	/** Shows the panel (set by the app). */
	showSide: () => void = () => {};
	activeLeaf: WorkspaceLeaf | null = null;
	readonly rootSplit = { getContainer: () => null };
	private recent: WorkspaceLeaf | null = null;
	private readonly drawer = createDiv({ cls: "app-drawer" });
	private readonly left: WorkspaceLeaf;
	readonly leftSplit: { collapsed: boolean };
	constructor(app: App) {
		super();
		const close = this.drawer.createDiv({ cls: "modal-close-button" });
		setIcon(close, "x");
		close.addEventListener("click", () => this.closeDrawer());
		this.left = new WorkspaceLeaf(app, this.drawer.createDiv({ cls: "app-drawer-body" }));
		const drawer = this.drawer;
		this.leftSplit = {
			get collapsed() {
				return !over.has(drawer);
			},
		};
		this.appOf = app;
	}
	private readonly appOf: App;
	private tabs(): WorkspaceLeaf[] {
		return [this.main, this.side].filter((l): l is WorkspaceLeaf => !!l?.view);
	}
	closeDrawer(): void {
		uncover(this.drawer);
	}
	onLayoutReady(cb: () => unknown): void {
		cb();
	}
	getLeavesOfType(type: string): WorkspaceLeaf[] {
		return [...this.tabs(), this.left].filter((l) => l.view?.getViewType() === type);
	}
	iterateAllLeaves(cb: (leaf: WorkspaceLeaf) => void): void {
		for (const l of [...this.tabs(), this.left]) if (l.view) cb(l);
	}
	iterateRootLeaves(cb: (leaf: WorkspaceLeaf) => void): void {
		for (const l of this.tabs()) cb(l);
	}
	setActiveLeaf(leaf: WorkspaceLeaf): void {
		if (leaf === this.activeLeaf || leaf === this.left) return;
		this.activeLeaf = leaf;
		if (!leaf.split) this.recent = leaf;
		this.trigger("active-leaf-change", leaf);
	}
	gone(leaf: WorkspaceLeaf): void {
		if (this.recent === leaf) this.recent = null;
		if (this.activeLeaf !== leaf) return;
		this.activeLeaf = null;
		if (this.main) this.setActiveLeaf(this.main);
	}
	createLeafInParent(split: WorkspaceSplit): WorkspaceLeaf {
		const leaf = new WorkspaceLeaf(this.appOf, split.containerEl.createDiv({ cls: "workspace-leaf" }));
		leaf.split = split;
		return leaf;
	}
	getLeftLeaf(): WorkspaceLeaf {
		return this.left;
	}
	getRightLeaf(): WorkspaceLeaf {
		return this.left;
	}
	/** The page's own tab; a new one or a split is the panel beside it. */
	getLeaf(another?: unknown): WorkspaceLeaf | null {
		return another ? this.side : this.main;
	}
	getMostRecentLeaf(): WorkspaceLeaf | null {
		return this.recent?.view ? this.recent : this.main;
	}
	getActiveFile(): AppFile | null {
		return (this.getMostRecentLeaf()?.view as FileView | null)?.file ?? null;
	}
	getActiveViewOfType<T>(type: new (...args: never[]) => T): T | null {
		const view = (this.activeLeaf ?? this.main)?.view;
		return view instanceof type ? view : null;
	}
	revealLeaf(leaf: WorkspaceLeaf): Promise<void> {
		if (leaf === this.left && this.leftSplit.collapsed) cover(this.drawer);
		if (leaf === this.side) this.showSide();
		return Promise.resolve();
	}
	detachLeavesOfType(type: string): void {
		for (const l of [this.left, this.side]) {
			if (l?.view?.getViewType() !== type) continue;
			l.detach();
			if (l === this.left) this.closeDrawer();
		}
	}
	requestSaveLayout(): void {}
	/** Notes other than this page live in Obsidian (set by the app: it says so). */
	openLink: (target: string) => void = () => {};
	openLinkText(target: string): Promise<void> {
		this.openLink(target);
		return Promise.resolve();
	}
	updateOptions(): void {}
}

export class App {
	readonly vault = new Vault();
	readonly workspace = new Workspace(this);
	readonly metadataCache = Object.assign(new Events(), {
		fileToLinktext: (file: AppFile) => file.path.replace(/\.md$/, ""),
		getFirstLinkpathDest: (path: string) => files.get(path),
		getFileCache: () => null,
		resolvedLinks: {},
	});
	readonly fileManager = {
		renameFile: (item: AppFile | AppFolder, path: string): Promise<void> => {
			for (const [f, was] of files.move(item, path)) this.vault.trigger("rename", f, was);
			return Promise.resolve();
		},
		getAvailablePathForAttachment: (name: string): Promise<string> => Promise.resolve(files.freePath(`${SOUNDS}/${name}`)),
		trashFile: (item: AppFile | AppFolder): Promise<void> => {
			if (item instanceof AppFile) files.remove(item);
			for (const f of item instanceof AppFile ? [item] : files.removeFolder(item)) this.vault.trigger("delete", f);
			return Promise.resolve();
		},
	};
	private readonly types = new Map<string, string>([["canvas", "canvas"]]);
	readonly viewRegistry = {
		getTypeByExtension: (ext: string) => this.types.get(ext),
		registerExtensions: (exts: string[], type: string) => exts.forEach((e) => this.types.set(e, type)),
		unregisterExtensions: (exts: string[]) => exts.forEach((e) => this.types.delete(e)),
	};
	readonly scope = new Scope();
	loadLocalStorage(key: string): unknown {
		try {
			return JSON.parse(localStorage.getItem(`app|${key}`) ?? "null");
		} catch {
			return null;
		}
	}
	saveLocalStorage(key: string, value: unknown): void {
		localStorage.setItem(`app|${key}`, JSON.stringify(value));
	}
}

export class Plugin extends Component {
	readonly manifest = { id: "overpoweredcanvas-lyndilsaid-extension", name: "Overpowered Canvas" };
	readonly commands = new Map<string, unknown>();
	constructor(readonly app: App) {
		super();
	}
	addCommand<C extends { id: string }>(command: C): C {
		this.commands.set(command.id, command);
		return command;
	}
	/** By the end of its id ("reader:library"). */
	runCommand(id: string): void {
		for (const [key, c] of this.commands) if (key.endsWith(id)) (c as { callback?: () => void }).callback?.();
	}
	removeCommand(id: string): void {
		this.commands.delete(id);
	}
	registerView(type: string, make: (leaf: WorkspaceLeaf) => ItemView): void {
		this.app.workspace.views.set(type, make);
	}
	registerEditorExtension(): void {}
	registerMarkdownPostProcessor(f: unknown): unknown {
		return f;
	}
	addStatusBarItem(): HTMLElement {
		return createDiv();
	}
	addRibbonIcon(): HTMLElement {
		return createDiv();
	}
	addSettingTab(): void {}
}
export class PluginSettingTab {}
