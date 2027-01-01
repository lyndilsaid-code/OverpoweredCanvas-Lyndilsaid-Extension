package com.lyndilsaid.matita;

import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.PorterDuff;
import android.graphics.PorterDuffXfermode;
import android.graphics.Rect;
import android.graphics.Region;
import android.os.Build;
import android.os.SystemClock;
import android.util.Log;
import android.view.SurfaceView;

import androidx.annotation.RequiresApi;
import androidx.graphics.lowlatency.CanvasFrontBufferedRenderer;
import androidx.graphics.surface.SurfaceControlCompat;

import java.util.Collection;

/**
 * The page on one buffer that stays on screen, over the ordinary surface. The ordinary way waits for
 * a free buffer at each piece of the stroke (about 23 ms on a Note Air 2, and the next points wait
 * for it as long again); here only the new piece is written into what the screen already shows.
 * It always holds the whole page, opaque: nothing is swapped when the pen lifts.
 */
@RequiresApi(Build.VERSION_CODES.Q)
final class FrontPage implements Front {
	interface Shown {
		/** On another thread: the piece was handed to the screen. */
		void shown(long penTime, long sent, boolean last);
	}

	/** A piece of the page to write; its bitmap is its own and never changes again. */
	private static final class Piece {
		final Bitmap map;
		final int x;
		final int y;
		final long penTime;
		final long sent = SystemClock.uptimeMillis();
		final boolean last;

		Piece(Bitmap map, int x, int y, long penTime, boolean last) {
			this.map = map;
			this.x = x;
			this.y = y;
			this.penTime = penTime;
			this.last = last;
		}
	}

	/** Pieces on their way at once; more would only queue up. */
	private static final int MOST = 2;
	/** An answer that never comes must not stop the drawing. */
	private static final long LOST_MS = 150;

	/** What was there is replaced, clear parts too. */
	private static final Paint COPY = new Paint();
	static {
		COPY.setXfermode(new PorterDuffXfermode(PorterDuff.Mode.SRC));
	}

	private final CanvasFrontBufferedRenderer<Piece> renderer;
	private final Shown shown;
	private final Runnable free;
	private final Object lock = new Object();
	private final java.util.ArrayDeque<Piece> drawn = new java.util.ArrayDeque<>();
	private int under;
	private long lastSent;

	/** free: called (on another thread) when a piece has gone and another may follow. */
	@SuppressWarnings({ "unchecked", "rawtypes" })
	FrontPage(SurfaceView view, Shown shown, Runnable free) {
		this.shown = shown;
		this.free = free;
		CanvasFrontBufferedRenderer.Callback callback = new CanvasFrontBufferedRenderer.Callback() {
			@Override
			public void onDrawFrontBufferedLayer(Canvas canvas, int width, int height, Object param) {
				Piece p = (Piece) param;
				canvas.drawBitmap(p.map, p.x, p.y, COPY);
				synchronized (lock) {
					drawn.add(p);
				}
			}

			@Override
			public void onDrawMultiBufferedLayer(Canvas canvas, int width, int height, Collection params) {}

			@Override
			public void onFrontBufferedLayerRenderComplete(SurfaceControlCompat layer, SurfaceControlCompat.Transaction transaction) {
				complete(layer, transaction);
			}
		};
		renderer = new CanvasFrontBufferedRenderer<Piece>(view, callback);
	}

	private void complete(SurfaceControlCompat layer, SurfaceControlCompat.Transaction transaction) {
		Region changed = new Region();
		Piece first = null;
		boolean last = false;
		synchronized (lock) {
			for (Piece p; (p = drawn.poll()) != null; under = Math.max(0, under - 1)) {
				if (first == null) first = p;
				last |= p.last;
				changed.union(new Rect(p.x, p.y, p.x + p.map.getWidth(), p.y + p.map.getHeight()));
			}
		}
		// Only what changed: an e-ink panel would otherwise refresh the whole page for each piece.
		if (!changed.isEmpty()) {
			try {
				transaction.setDamageRegion(layer, changed);
			} catch (RuntimeException e) {
				Log.w("Matita", "damage", e);
			}
		}
		if (first != null && first.penTime > 0) shown.shown(first.penTime, first.sent, last);
		free.run();
	}

	/** (The renderer follows the surface by itself.) */
	@Override
	public void surface(boolean there) {}

	/** false: too many are on their way, or there is no surface yet; ask again when one is free. */
	@Override
	public boolean takes() {
		if (!renderer.isValid()) return false;
		synchronized (lock) {
			if (under >= MOST && SystemClock.uptimeMillis() - lastSent > LOST_MS) under = 0;
			return under < MOST;
		}
	}

	@Override
	public void write(Bitmap page, Rect area, long penTime, boolean last) {
		Bitmap copy = Bitmap.createBitmap(area.width(), area.height(), Bitmap.Config.ARGB_8888);
		new Canvas(copy).drawBitmap(page, -area.left, -area.top, null);
		synchronized (lock) {
			under++;
			lastSent = SystemClock.uptimeMillis();
		}
		renderer.renderFrontBufferedLayer(new Piece(copy, area.left, area.top, penTime, last));
	}

	@Override
	public void close() {
		renderer.release(true);
	}
}
