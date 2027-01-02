/** The group of the saved windows' button on a board's side bar. */
export const WINDOWS_CONTROL = "opc-reader-windows-control";

/** Where the page cannot choose files itself (the Boox app): copies books into a shelf, and shows the library again. */
export const libraryHost: {
	pick?: (folder: string) => void;
	/** Hands a text to another app: there is no place for a plain note there. */
	share?: (name: string, text: string) => void;
} = {};

/** What other modules may ask the reader (set while it is enabled). */
export const readerWindowsHost: {
	/** The reader is on (views show a button for its saved windows). */
	available: boolean;
	/** The list of saved windows is on screen, outside the reader. */
	isOpen: () => boolean;
	/** Shows or hides that list, over whatever is open. */
	toggle: () => void;
} = { available: false, isOpen: () => false, toggle: () => {} };
