package com.lyndilsaid.matita;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Parcelable;
import android.util.Log;
import android.view.MotionEvent;
import android.view.View;
import android.webkit.ConsoleMessage;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import org.json.JSONObject;

/**
 * The sheets: a page (assets/web, built from boox-pencil/web) with the plugin's own Infinite paper,
 * and over it a clear view on which the Boox draws its fast ink.
 */
public class PaperActivity extends Activity {
	static final String TAG = "Fogli";
	private static final int PICK = 1;
	private static final int SAVE = 2;

	private WebView web;
	private PaperInk ink;
	private NoteFiles files;
	private boolean ready;
	/** Handed over by another app before the page was there. */
	private Uri waiting;

	@Override
	protected void onCreate(Bundle state) {
		super.onCreate(state);
		files = new NoteFiles(this);
		files.onFailed = () -> runOnUiThread(() -> call("unsaved"));
		// Over a cable only, for the checks on an emulator.
		if (Build.HARDWARE.contains("ranchu")) WebView.setWebContentsDebuggingEnabled(true);
		web = new WebView(this);
		web.setBackgroundColor(Color.WHITE);
		web.setOverScrollMode(View.OVER_SCROLL_NEVER);
		web.setVerticalScrollBarEnabled(false);
		WebSettings s = web.getSettings();
		s.setJavaScriptEnabled(true);
		s.setDomStorageEnabled(true);
		// Everything the page needs is in the app.
		s.setBlockNetworkLoads(true);
		s.setTextZoom(100);
		web.setWebChromeClient(new WebChromeClient() {
			@Override
			public boolean onConsoleMessage(ConsoleMessage m) {
				Log.println(m.messageLevel() == ConsoleMessage.MessageLevel.ERROR ? Log.WARN : Log.INFO, TAG, m.message() + " @" + m.lineNumber());
				return true;
			}
		});
		web.setWebViewClient(new WebViewClient() {
			@Override
			public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
				return true;
			}

			@Override
			public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
				// Out of memory: the page starts again (what was drawn is saved as it is drawn).
				recreate();
				return true;
			}
		});
		View over = new View(this);
		FrameLayout root = new FrameLayout(this);
		root.setFitsSystemWindows(true);
		root.addView(web);
		root.addView(over);
		PencilLayer layer = PencilLayer.works() ? new PencilLayer(this) : null;
		if (layer != null) root.addView(layer);
		setContentView(root);
		ink = new PaperInk(this, over, web, layer, getIntent().getBooleanExtra("boox", false), () -> call("show"));
		web.setOnTouchListener((v, e) -> ink.onTouch(e));
		web.setOnHoverListener((v, e) -> {
			ink.onHover(e);
			return false;
		});
		web.addJavascriptInterface(new WebBridge(this, files, ink, new InkReader((id, text, error) -> call("inkRead", id, text, error))), "Native");
		web.loadUrl("file:///android_asset/web/index.html");
		if (state == null) receive(getIntent());
	}

	/** The page is ready for what another app handed over. */
	void onReady() {
		ready = true;
		if (waiting != null) open(waiting);
		waiting = null;
	}

	@Override
	protected void onNewIntent(Intent intent) {
		super.onNewIntent(intent);
		receive(intent);
	}

	private void receive(Intent intent) {
		Uri uri = null;
		if (Intent.ACTION_VIEW.equals(intent.getAction())) uri = intent.getData();
		if (Intent.ACTION_SEND.equals(intent.getAction())) {
			Parcelable p = intent.getParcelableExtra(Intent.EXTRA_STREAM);
			if (p instanceof Uri) uri = (Uri) p;
		}
		if (uri == null) return;
		if (ready) open(uri);
		else waiting = uri;
	}

	void pick() {
		start(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"), PICK);
	}

	private String toSave = "";

	void saveAs(String name, String text) {
		toSave = text;
		// A type Android does not know, or it would add an ending of its own to the name.
		start(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("application/octet-stream").putExtra(Intent.EXTRA_TITLE, name), SAVE);
	}

	private void start(Intent intent, int code) {
		try {
			startActivityForResult(intent, code);
		} catch (RuntimeException e) {
			Log.w(TAG, "no file chooser", e);
			call("failed");
		}
	}

	@Override
	protected void onActivityResult(int code, int result, Intent data) {
		super.onActivityResult(code, result, data);
		Uri uri = result == RESULT_OK && data != null ? data.getData() : null;
		if (code == PICK && uri != null) open(uri);
		if (code == SAVE) {
			if (uri == null) call("saved", "", "");
			else if (files.keep(uri) && files.writeLink(uri, toSave)) call("saved", uri.toString(), files.nameOf(uri));
			else call("failed");
			toSave = "";
		}
	}

	private void open(Uri uri) {
		String text = files.readLink(uri);
		if (text == null) {
			call("unreadable");
			return;
		}
		// Another app may lend a file only for now: then it is a copy, not linked to it.
		call("picked", files.keep(uri) ? uri.toString() : "", files.nameOf(uri), text);
	}

	private void call(String what, String... args) {
		StringBuilder js = new StringBuilder("window.appHost&&appHost.").append(what).append('(');
		for (int i = 0; i < args.length; i++) js.append(i > 0 ? "," : "").append(JSONObject.quote(args[i]));
		web.evaluateJavascript(js.append(')').toString(), null);
	}

	@Override
	public void onBackPressed() {
		web.evaluateJavascript("!!(window.appHost&&appHost.back())", done -> {
			if (!"true".equals(done)) moveTaskToBack(true);
		});
	}

	@Override
	protected void onPause() {
		ink.sleep(true);
		call("pause");
		super.onPause();
	}

	@Override
	protected void onStop() {
		super.onStop();
		files.flush();
	}

	@Override
	protected void onResume() {
		super.onResume();
		ink.sleep(false);
	}

	@Override
	public void onWindowFocusChanged(boolean has) {
		super.onWindowFocusChanged(has);
		// The Boox's own panels come over the app without pausing it.
		ink.sleep(!has);
	}

	@Override
	protected void onDestroy() {
		ink.close();
		web.destroy();
		super.onDestroy();
	}
}
