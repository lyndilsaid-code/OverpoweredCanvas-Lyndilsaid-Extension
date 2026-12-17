/** What other parts of the plugin may ask the enhanced Markdown view: show a text (not a file) on its sheets. */
export interface TextSheets {
	el: HTMLElement;
	setText(text: string): Promise<void>;
	destroy(): void;
}

export const superMdHost: {
	/**
	 * Shows `text` in `parent` as the enhanced Markdown view does (sheets, zoom, levels, pen); an edit
	 * calls `write(before, after)` and nothing is saved by the view itself (ink is not kept).
	 */
	mount: ((parent: HTMLElement, text: string, sourcePath: string, write: (before: string, after: string) => void) => Promise<TextSheets>) | null;
} = { mount: null };
