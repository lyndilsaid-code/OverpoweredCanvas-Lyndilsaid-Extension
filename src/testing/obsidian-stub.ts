/**
 * Stands in for the "obsidian" package in unit tests: it ships only types, so anything importing
 * it at run time needs these. The base classes exist because modules subclass them on import;
 * tests never run code that really needs Obsidian.
 */
export class Component {
	private readonly ends: (() => unknown)[] = [];
	load(): void {}
	unload(): void {
		for (const end of this.ends.splice(0)) end();
	}
	register(end: () => unknown): void {
		this.ends.push(end);
	}
}
export class Plugin extends Component {}
export class Modal {}
export class SuggestModal extends Modal {}
export class FuzzySuggestModal extends SuggestModal {}
export class View extends Component {}
export class ItemView extends View {}
export class FileView extends ItemView {}
export class TextFileView extends FileView {}
export class EditableFileView extends FileView {}
export class MarkdownRenderChild extends Component {}
export class Menu {}
export class MenuItem {}
export class AbstractInputSuggest {}
export class MarkdownRenderer {}
export class Events {}
export class Scope {}
export class Keymap {}
export class TAbstractFile {}
export class HoverPopover extends Component {}
export class ButtonComponent {}
export class TextComponent {}
export class ToggleComponent {}
export class DropdownComponent {}
export class SliderComponent {}
export class ColorComponent {}
export class WorkspaceLeaf {}
export class PluginSettingTab {}
export class Setting {}
export class Notice {}
export class MarkdownView extends ItemView {}
export class TFile {}
export class TFolder {}

export const Platform = { isMobile: false, isPhone: false, isTablet: false, isDesktopApp: true };

export const normalizePath = (path: string): string => path.replace(/\\/g, "/").replace(/\/+/g, "/").replace(/^\/|\/$/g, "");
