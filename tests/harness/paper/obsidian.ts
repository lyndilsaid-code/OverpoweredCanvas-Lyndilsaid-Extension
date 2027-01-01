export class Component {
	_kids: Component[] = []; _cb: (() => void)[] = []; _loaded = false;
	load() { this._loaded = true; this.onload(); this._kids.forEach((k) => k.load()); }
	onload() {}
	onunload() {}
	unload() { this._kids.forEach((k) => k.unload()); this._kids = []; this._cb.splice(0).forEach((f) => f()); this._loaded = false; this.onunload(); }
	addChild<T extends Component>(c: T): T { this._kids.push(c); if (this._loaded) c.load(); return c; }
	removeChild<T extends Component>(c: T): T { this._kids = this._kids.filter((k) => k !== c); c.unload(); return c; }
	register(f: () => void) { this._cb.push(f); }
	registerEvent() {}
	registerDomEvent(el: any, t: string, f: any, o?: any) { el.addEventListener(t, f, o); this.register(() => el.removeEventListener(t, f, o)); }
	registerInterval(i: number) { return i; }
}
class MenuItem {
	title = ""; icon = ""; checked = false; cb: any = null; sub: Menu | null = null;
	setTitle(t: any) { this.title = String(t); return this; }
	setIcon(i: string) { this.icon = i; return this; }
	setChecked(c: boolean) { this.checked = c; return this; }
	setDisabled() { return this; }
	setSection() { return this; }
	setWarning() { return this; }
	onClick(cb: any) { this.cb = cb; return this; }
	setSubmenu() { this.sub = new Menu(); return this.sub; }
}
export class Menu {
	items: any[] = [];
	addItem(f: (i: MenuItem) => void) { const i = new MenuItem(); f(i); this.items.push(i); return this; }
	addSeparator() { this.items.push({ sep: true }); return this; }
	showAtPosition(p: any) { (window as any).lastMenu = this; (window as any).menuLog = this.dump(); return this; }
	showAtMouseEvent(e: any) { return this.showAtPosition(e); }
	hide() { return this; }
	onHide() {}
	setUseNativeMenu() { return this; }
	dump(): any { return this.items.map((i) => (i.sep ? "---" : i.sub ? { [i.title]: i.sub.dump() } : i.title + (i.checked ? " ✓" : ""))); }
	click(title: string) { const i = this.items.find((x) => x.title === title); i?.cb?.({}); return i; }
	get dom() { return document.createElement("div"); }
}
(window as any).createFragment ??= (fill?: (f: any) => void) => { const f: any = document.createDocumentFragment(); for (const k of ["createDiv", "createEl", "createSpan"]) f[k] = (...a: any[]) => { const e = (document.createElement("div") as any)[k](...a); f.appendChild(e); return e; }; fill?.(f); return f; };
export class Notice { constructor(m: any) { if (m instanceof DocumentFragment) { const b = document.createElement("div"); b.className = "notice"; b.appendChild(m); document.body.appendChild(b); m = b.textContent; (this as any).box = b; } console.log("NOTICE", String(m)); (window as any).notices = [...((window as any).notices ?? []), String(m)]; } setMessage() { return this; } hide() { (this as any).box?.remove(); } }
export const Platform = { isMobile: false, isPhone: false, isTablet: false, isDesktop: true, isIosApp: false, isMacOS: false };
export const Keymap = { isModEvent: () => false, isModifier: () => false };
// A line's ==highlights== become <mark> (as Obsidian renders them), the rest plain text.
const shimLine = (p: HTMLElement, line: string) => line.split(/==([^=\n]+)==/).forEach((part, i) => (i % 2 ? p.createEl("mark", { text: part }) : part && p.appendText(part)));
export const MarkdownRenderer = { render: async (_a: any, md: string, el: HTMLElement) => { for (const line of md.split("\n")) shimLine(el.createEl("p"), line); }, renderMarkdown: async (md: string, el: HTMLElement) => { el.createEl("p", { text: md }); } };
export const sanitizeHTMLToDom = (h: string) => { const t = document.createElement("template"); t.innerHTML = h; return t.content; };
export const setIcon = (el: HTMLElement, name: string) => { el.setAttribute("data-icon", name); el.textContent = name.slice(0, 2); };
export const setTooltip = () => {};
export const getIconIds = () => [] as string[];
export class Modal { app: any; contentEl = document.createElement("div"); titleEl = document.createElement("div"); modalEl = document.createElement("div"); constructor(app: any) { this.app = app; } open() { (window as any).lastModal = this; this.onOpen(); } close() { this.onClose(); } onOpen() {} onClose() {} setTitle(t: string) { this.titleEl.textContent = t; return this; } }
export class Setting {
	settingEl = document.createElement("div"); nameEl = document.createElement("div"); descEl = document.createElement("div"); controlEl = document.createElement("div");
	constructor(el: any) { this.settingEl.className = "setting-item"; this.nameEl.className = "setting-item-name"; this.settingEl.append(this.nameEl, this.descEl, this.controlEl); el?.appendChild?.(this.settingEl); }
	setName(v: any) { this.nameEl.append(v); return this; } setDesc(v: any) { this.descEl.append(v); return this; } setHeading() { return this; } addText() { return this; } addExtraButton() { return this; }
	addButton(f: any) { const el = document.createElement("button"); this.controlEl.appendChild(el); const b: any = new Proxy({ buttonEl: el, setButtonText(v: string) { el.textContent = v; return b; }, onClick(r: any) { el.onclick = r; return b; } }, { get: (o: any, k) => (k in o ? o[k] : () => b) }); f(b); return this; }
	addToggle(f: any) { const el = document.createElement("input"); el.type = "checkbox"; this.controlEl.appendChild(el); const g: any = new Proxy({ setValue(v: boolean) { el.checked = v; return g; }, onChange(r: any) { el.onchange = () => r(el.checked); return g; } }, { get: (o: any, k) => (k in o ? o[k] : () => g) }); f(g); return this; }
}
export class SuggestModal extends Modal {}
export class TFile {}
export const normalizePath = (p: string) => p;
export class TFolder {}
export class ItemView extends Component { constructor(public leaf: any) { super(); } }
export class WorkspaceLeaf {}
export class WorkspaceSplit { containerEl = document.createElement("div"); constructor(public ws: any, public dir: string) { this.containerEl.className = "workspace-split mod-vertical"; this.containerEl.style.display = "flex"; } }
export class FileView extends ItemView {}
export class MarkdownView extends ItemView {}
export class TextFileView extends ItemView {}
export class PluginSettingTab {}
export class App {}
export const debounce = (f: any) => f;
export const requestUrl = async () => ({});
export const addIcon = () => {};
// The reader's PDFs: the same PDF.js Obsidian ships (a worker copied next to the bundle by run.mjs).
export const loadPdfJs = async () => {
	const pdfjs: any = await import("pdfjs-dist/build/pdf.mjs");
	pdfjs.GlobalWorkerOptions.workerSrc = "out/pdf.worker.min.mjs";
	return pdfjs;
};
export class FuzzySuggestModal extends Modal {}
