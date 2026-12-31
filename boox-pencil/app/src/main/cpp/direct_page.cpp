// The page in one buffer that is on screen all the time, written by the processor. The graphics chip
// needed about 15 ms to copy a tiny piece of a stroke (Note Air 2); a plain copy needs next to nothing.
// Android 10 or later: DirectPage.java loads this library only there.
#include <android/bitmap.h>
#include <android/hardware_buffer.h>
#include <android/log.h>
#include <android/native_window_jni.h>
#include <android/surface_control.h>
#include <jni.h>

#include <algorithm>
#include <cstring>
#include <deque>
#include <memory>
#include <mutex>
#include <vector>

namespace {

struct Piece {
	int64_t number;
	ARect area;
};

struct Page {
	ASurfaceControl *layer = nullptr;
	AHardwareBuffer *buffer = nullptr;
	int width = 0;
	int height = 0;
	int stride = 0;
	int64_t usage = 0;
	bool shown = false;

	std::mutex lock;
	int64_t next = 1;
	// Written, but Android has not said yet that it took them. The next piece names their areas again:
	// of two pieces in one screen frame only the last one's area counts, and the panel would miss the other.
	std::deque<Piece> open;
	// For the log: pen to the moment Android took the picture, in ms.
	std::vector<jlong> taken;

	~Page() {
		if (layer) ASurfaceControl_release(layer);
		if (buffer) AHardwareBuffer_release(buffer);
	}
};

struct Sent {
	std::shared_ptr<Page> page;
	int64_t number;
	int64_t penTime;
};

void complete(void *context, ASurfaceTransactionStats *stats) {
	std::unique_ptr<Sent> sent(static_cast<Sent *>(context));
	int64_t latch = ASurfaceTransactionStats_getLatchTime(stats);
	std::lock_guard<std::mutex> hold(sent->page->lock);
	auto &open = sent->page->open;
	while (!open.empty() && open.front().number <= sent->number) open.pop_front();
	if (sent->penTime > 0 && latch > 0 && sent->page->taken.size() < 512) sent->page->taken.push_back(latch / 1000000 - sent->penTime);
}

std::shared_ptr<Page> *of(jlong handle) { return reinterpret_cast<std::shared_ptr<Page> *>(handle); }

}  // namespace

extern "C" JNIEXPORT jlong JNICALL Java_com_lyndilsaid_matita_DirectPage_open(JNIEnv *env, jclass, jobject surface, jint width, jint height) {
	ANativeWindow *window = ANativeWindow_fromSurface(env, surface);
	if (!window) return 0;
	auto page = std::make_shared<Page>();
	page->width = width;
	page->height = height;
	page->layer = ASurfaceControl_createFromWindow(window, "pencil");
	ANativeWindow_release(window);
	if (!page->layer) return 0;
	const uint64_t base = AHARDWAREBUFFER_USAGE_CPU_WRITE_OFTEN | AHARDWAREBUFFER_USAGE_GPU_SAMPLED_IMAGE;
	const uint64_t overlay = 1ULL << 11, front = 1ULL << 32;
	for (uint64_t usage : { base | overlay | front, base | overlay, base }) {
		AHardwareBuffer_Desc want = {};
		want.width = width;
		want.height = height;
		want.layers = 1;
		want.format = AHARDWAREBUFFER_FORMAT_R8G8B8A8_UNORM;
		want.usage = usage;
		if (AHardwareBuffer_allocate(&want, &page->buffer) != 0) {
			page->buffer = nullptr;
			continue;
		}
		page->usage = static_cast<int64_t>(usage);
		break;
	}
	if (!page->buffer) return 0;
	AHardwareBuffer_Desc got = {};
	AHardwareBuffer_describe(page->buffer, &got);
	page->stride = static_cast<int>(got.stride);
	return reinterpret_cast<jlong>(new std::shared_ptr<Page>(page));
}

// 0 = written; otherwise which step failed.
extern "C" JNIEXPORT jint JNICALL Java_com_lyndilsaid_matita_DirectPage_write(JNIEnv *env, jclass, jlong handle, jobject bitmap, jint l, jint t, jint r, jint b, jlong penTime) {
	std::shared_ptr<Page> page = *of(handle);
	AndroidBitmapInfo info = {};
	if (AndroidBitmap_getInfo(env, bitmap, &info) != 0 || info.format != ANDROID_BITMAP_FORMAT_RGBA_8888) return 1;
	// The first piece is the whole page.
	if (!page->shown) l = t = 0, r = page->width, b = page->height;
	l = std::max(l, 0);
	t = std::max(t, 0);
	r = std::min({ r, page->width, static_cast<jint>(info.width) });
	b = std::min({ b, page->height, static_cast<jint>(info.height) });
	if (r <= l || b <= t) return 0;
	void *from = nullptr;
	if (AndroidBitmap_lockPixels(env, bitmap, &from) != 0) return 2;
	void *to = nullptr;
	ARect area = { l, t, r, b };
	int bad = AHardwareBuffer_lock(page->buffer, AHARDWAREBUFFER_USAGE_CPU_WRITE_OFTEN, -1, &area, &to);
	if (bad == 0) {
		for (int y = t; y < b; y++)
			std::memcpy(static_cast<uint32_t *>(to) + static_cast<size_t>(y) * page->stride + l, static_cast<uint8_t *>(from) + static_cast<size_t>(y) * info.stride + l * 4, (r - l) * 4);
		bad = AHardwareBuffer_unlock(page->buffer, nullptr);
	}
	AndroidBitmap_unlockPixels(env, bitmap);
	if (bad != 0) return 3;

	std::vector<ARect> damage;
	int64_t number;
	{
		std::lock_guard<std::mutex> hold(page->lock);
		number = page->next++;
		page->open.push_back({ number, area });
		// An answer that never comes must not make every piece the whole page.
		while (page->open.size() > 24) page->open.pop_front();
		for (const Piece &p : page->open) damage.push_back(p.area);
	}
	ASurfaceTransaction *send = ASurfaceTransaction_create();
	if (!page->shown) {
		page->shown = true;
		ARect whole = { 0, 0, page->width, page->height };
		ASurfaceTransaction_setZOrder(send, page->layer, 1);
		ASurfaceTransaction_setGeometry(send, page->layer, whole, whole, ANATIVEWINDOW_TRANSFORM_IDENTITY);
		ASurfaceTransaction_setBufferTransparency(send, page->layer, ASURFACE_TRANSACTION_TRANSPARENCY_OPAQUE);
		ASurfaceTransaction_setVisibility(send, page->layer, ASURFACE_TRANSACTION_VISIBILITY_SHOW);
	}
	ASurfaceTransaction_setBuffer(send, page->layer, page->buffer, -1);
	ASurfaceTransaction_setDamageRegion(send, page->layer, damage.data(), static_cast<uint32_t>(damage.size()));
	ASurfaceTransaction_setOnComplete(send, new Sent{ page, number, penTime }, complete);
	ASurfaceTransaction_apply(send);
	ASurfaceTransaction_delete(send);
	return 0;
}

extern "C" JNIEXPORT jlongArray JNICALL Java_com_lyndilsaid_matita_DirectPage_taken(JNIEnv *env, jclass, jlong handle) {
	std::vector<jlong> times;
	{
		std::lock_guard<std::mutex> hold((*of(handle))->lock);
		times.swap((*of(handle))->taken);
	}
	jlongArray out = env->NewLongArray(static_cast<jsize>(times.size()));
	if (out) env->SetLongArrayRegion(out, 0, static_cast<jsize>(times.size()), times.data());
	return out;
}

extern "C" JNIEXPORT jlong JNICALL Java_com_lyndilsaid_matita_DirectPage_usage(JNIEnv *, jclass, jlong handle) { return (*of(handle))->usage; }

extern "C" JNIEXPORT void JNICALL Java_com_lyndilsaid_matita_DirectPage_close(JNIEnv *, jclass, jlong handle) {
	std::shared_ptr<Page> *page = of(handle);
	ASurfaceTransaction *send = ASurfaceTransaction_create();
	ASurfaceTransaction_setVisibility(send, (*page)->layer, ASURFACE_TRANSACTION_VISIBILITY_HIDE);
	ASurfaceTransaction_reparent(send, (*page)->layer, nullptr);
	ASurfaceTransaction_apply(send);
	ASurfaceTransaction_delete(send);
	// What is still on its way keeps the page until it is answered.
	delete page;
}
