package com.lyndilsaid.matita;

import android.graphics.Bitmap;
import android.graphics.Rect;

/** The whole page, opaque, on a buffer that stays on screen: only what changed is written into it. */
interface Front {
	/** false: not now; ask again a little later. */
	boolean takes();

	/** Writes this area of the page; penTime 0 when no pen asked for it. */
	void write(Bitmap page, Rect area, long penTime, boolean last);

	/** The surface below was made, changed or (false) is gone. */
	void surface(boolean there);

	void close();
}
