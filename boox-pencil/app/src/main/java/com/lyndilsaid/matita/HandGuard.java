package com.lyndilsaid.matita;

import android.content.Context;
import android.graphics.Rect;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.SystemClock;
import android.util.Log;

import com.onyx.android.sdk.api.device.epd.EpdController;

import java.util.Arrays;

/**
 * Keeps the writing hand off the sheet. A hand that lands while the pen writes makes Android take the
 * stroke away from the page, so on a Boox the touch panel itself is told to be deaf over the sheet
 * while the pen is in use (bars keep answering). Calls run on a thread of their own: they talk to
 * the system and may take long.
 */
final class HandGuard {
	/** Fingers always work; the hand is left out while the pen is in use; only the pen on the sheet. */
	static final int FINGERS = 0, AUTO = 1, PEN_ONLY = 2;
	/** The pen has been away this long: fingers again. */
	static final long REST = 900;

	private final Context context;
	private final InkLog log;
	private final HandlerThread thread = new HandlerThread("hand");
	private final Handler work;
	private String set = "";
	private volatile long openedAt = -100000;
	private volatile boolean failed;
	final InkLog.Times times = new InkLog.Times();
	int closed;

	HandGuard(Context context, InkLog log) {
		this.context = context.getApplicationContext();
		this.log = log;
		thread.start();
		work = new Handler(thread.getLooper());
	}

	boolean failed() {
		return failed;
	}

	/** Fingers were let in again just now: what touches at once was already lying there. */
	boolean justOpened(long now) {
		return now - openedAt < 160;
	}

	/** Deaf over area, except the parts in out (screen pixels); area null: hears everywhere. */
	void deaf(Rect area, Rect[] out) {
		String want = area == null ? "" : area.flattenToString() + Arrays.toString(out);
		if (want.equals(set)) return;
		boolean was = !set.isEmpty();
		set = want;
		if (area != null && !was) closed++;
		work.post(() -> {
			long t0 = SystemClock.uptimeMillis();
			try {
				if (area == null) EpdController.appResetCTPDisableRegion(context);
				else EpdController.setAppCTPDisableRegion(context, new Rect[] { area }, out);
			} catch (Throwable t) {
				if (!failed) log.add("errore tocco: " + t.getClass().getSimpleName() + " " + t.getMessage());
				failed = true;
				Log.w(PaperActivity.TAG, "touch", t);
			}
			long now = SystemClock.uptimeMillis();
			if (area == null) openedAt = now;
			times.add(now - t0);
		});
	}

	void close() {
		deaf(null, null);
		thread.quitSafely();
	}
}
