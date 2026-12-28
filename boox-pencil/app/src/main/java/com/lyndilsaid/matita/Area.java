package com.lyndilsaid.matita;

/** A growing rectangle of pixels; right and bottom are not included. */
public final class Area {
	public int left = Integer.MAX_VALUE;
	public int top = Integer.MAX_VALUE;
	public int right = Integer.MIN_VALUE;
	public int bottom = Integer.MIN_VALUE;

	public boolean isEmpty() {
		return right <= left || bottom <= top;
	}

	public void add(int l, int t, int r, int b) {
		if (r <= l || b <= t) return;
		left = Math.min(left, l);
		top = Math.min(top, t);
		right = Math.max(right, r);
		bottom = Math.max(bottom, b);
	}

	public void add(Area o) {
		if (!o.isEmpty()) add(o.left, o.top, o.right, o.bottom);
	}
}
