package com.lyndilsaid.matita;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileNotFoundException;

/** Lends the files being shared (cache/share), to read only, to the app the person picks. */
public class ShareProvider extends ContentProvider {
	private static final String AUTHORITY = "com.lyndilsaid.matita.share";

	static Uri uriOf(String name) {
		return new Uri.Builder().scheme("content").authority(AUTHORITY).appendPath(name).build();
	}

	private File file(Uri uri) throws FileNotFoundException {
		String name = uri.getLastPathSegment();
		if (name == null || name.contains("/") || name.startsWith(".")) throw new FileNotFoundException();
		return new File(new File(getContext().getCacheDir(), "share"), name);
	}

	@Override
	public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
		return ParcelFileDescriptor.open(file(uri), ParcelFileDescriptor.MODE_READ_ONLY);
	}

	@Override
	public Cursor query(Uri uri, String[] want, String where, String[] args, String order) {
		MatrixCursor c = new MatrixCursor(new String[] { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE });
		try {
			File f = file(uri);
			c.addRow(new Object[] { f.getName(), f.length() });
		} catch (FileNotFoundException e) {
			// No row: there is no such file.
		}
		return c;
	}

	@Override
	public boolean onCreate() {
		return true;
	}

	@Override
	public String getType(Uri uri) {
		return "application/octet-stream";
	}

	@Override
	public Uri insert(Uri uri, ContentValues values) {
		return null;
	}

	@Override
	public int delete(Uri uri, String where, String[] args) {
		return 0;
	}

	@Override
	public int update(Uri uri, ContentValues values, String where, String[] args) {
		return 0;
	}
}
