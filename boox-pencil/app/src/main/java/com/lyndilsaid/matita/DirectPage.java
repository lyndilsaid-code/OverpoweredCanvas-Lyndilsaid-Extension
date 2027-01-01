package com.lyndilsaid.matita;

import android.graphics.Bitmap;
import android.graphics.Rect;
import android.os.Build;
import android.os.SystemClock;
import android.view.Surface;
import android.view.SurfaceView;

/** The front page written by the processor (direct_page.cpp). Only on the page's thread. */
final class DirectPage implements Front {
	interface Log {
		/** The call alone, in ms, and pen to its end; last = the pen lifted. */
		void written(long lag, long cost, boolean last);

		/** The steps of that call in microseconds: lock, copy, unlock, send. */
		void steps(long[] micros);

		/** Pen to the moment Android took the picture for the screen. */
		void taken(long lag);
	}

	private static boolean loaded;
	private final SurfaceView view;
	private final Log log;
	private final boolean clear;
	/** Real 64-bit ARM, not translated (an emulator): there the memory can stay open, see direct_page.cpp. */
	private static final boolean STAYS = Build.SUPPORTED_ABIS[0].equals("arm64-v8a");
	private long page;
	private String about = "";

	/** clear: it holds ink only, and what is below shows through. */
	DirectPage(SurfaceView view, Log log, boolean clear) {
		this.clear = clear;
		if (!loaded) System.loadLibrary("matita");
		loaded = true;
		this.view = view;
		this.log = log;
		surface(true);
	}

	@Override
	public void surface(boolean there) {
		close();
		Surface s = view.getHolder().getSurface();
		if (!there || !s.isValid() || view.getWidth() <= 0) return;
		page = open(s, view.getWidth(), view.getHeight(), clear, STAYS);
		about = page == 0 ? "non aperta" : "aperta, memoria " + (stays(page) ? "sempre aperta" : "aperta a ogni pezzetto") + ", tipo " + Long.toHexString(usage(page)) + ", prove di memoria (µs) " + java.util.Arrays.toString(tried(page));
	}

	String about() {
		return about;
	}

	@Override
	public boolean takes() {
		return page != 0;
	}

	@Override
	public void write(Bitmap map, Rect area, long penTime, boolean last) {
		long t0 = SystemClock.uptimeMillis();
		int bad = write(page, map, area.left, area.top, area.right, area.bottom, penTime);
		if (bad != 0) about = "errore al passo " + bad;
		long now = SystemClock.uptimeMillis();
		if (penTime > 0) {
			log.written(now - penTime, now - t0, last);
			if (bad == 0) log.steps(steps(page));
		}
		tell();
	}

	/** What Android answered since. */
	void tell() {
		if (page == 0) return;
		for (long lag : taken(page)) log.taken(lag);
	}

	@Override
	public void close() {
		if (page != 0) {
			tell();
			close(page);
		}
		page = 0;
	}

	private static native long open(Surface surface, int width, int height, boolean clear, boolean stay);

	private static native boolean stays(long page);

	private static native int write(long page, Bitmap map, int left, int top, int right, int bottom, long penTime);

	private static native long[] taken(long page);

	private static native long[] steps(long page);

	private static native long[] tried(long page);

	private static native long usage(long page);

	private static native void close(long page);
}
