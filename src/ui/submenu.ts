/**
 * Submenus that work on tablets and phones too. Obsidian's submenus are a desktop feature: on an
 * iPad a menu holding them came up tiny (desktop-sized items). There, an item opens its choices as
 * a menu of its own instead.
 */
import { Menu, Platform, type MenuItem } from "obsidian";

/** The item's submenu on desktop; null on tablets and phones (and where the app has none). */
export function submenuOf(item: MenuItem): Menu | null {
	if (Platform.isMobile) return null;
	return (item as unknown as { setSubmenu?(): Menu }).setSubmenu?.() ?? null;
}

/**
 * Adds an item whose choices `fill` makes: a submenu on desktop, a menu of its own opened by a tap
 * on tablets and phones.
 */
export function addSubmenu(menu: Menu, title: string, icon: string, fill: (m: Menu) => void, doc: Document = activeDocument): void {
	menu.addItem((item) => {
		item.setTitle(title).setIcon(icon);
		const sub = submenuOf(item);
		if (sub) {
			fill(sub);
			return;
		}
		const dom = (item as unknown as { dom?: HTMLElement }).dom;
		item.onClick((evt) => {
			const r = dom?.getBoundingClientRect();
			const at = evt instanceof MouseEvent && (evt.clientX || evt.clientY) ? { x: evt.clientX, y: evt.clientY } : r ? { x: r.left, y: r.top } : { x: 0, y: 0 };
			// After the first menu has closed.
			doc.win.setTimeout(() => {
				const own = new Menu();
				fill(own);
				own.showAtPosition(at, doc);
			}, 0);
		});
	});
}
