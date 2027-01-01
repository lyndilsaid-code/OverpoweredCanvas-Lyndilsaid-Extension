// The page in one buffer that is on screen all the time, written by the processor. The graphics chip
// needed about 15 ms to copy a tiny piece of a stroke (Note Air 2); a plain copy needs next to nothing.
// Android 10 or later: DirectPage.java loads this library only there.
#include <android/bitmap.h>
#include <android/hardware_buffer.h>
#include <android/log.h>
#include <android/native_window_jni.h>
#include <android/surface_control.h>
#include <jni.h>

#include <unistd.h>

#include <algorithm>
#include <chrono>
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
	bool clear = false;
	// Opening and closing the memory took 7 of the 8 ms of each piece on a Note Air 2 (it goes over the
	// whole page), the copy 0.01: kept open, only the lines written are sent out of the cache.
	void *open_at = nullptr;

	std::mutex lock;
	int64_t next = 1;
	// Written, but Android has not said yet that it took them. The next piece names their areas again:
	// of two pieces in one screen frame only the last one's area counts, and the panel would miss the other.
	std::deque<Piece> open;
	// For the log: pen to the moment Android took the picture, in ms.
	std::vector<jlong> taken;
	// The steps of the last write, in microseconds: lock, copy, unlock, send.
	jlong steps[4] = {};
	// How long the kinds of memory took for a small piece, for the log.
	std::vector<jlong> tried;

	~Page() {
		if (open_at) AHardwareBuffer_unlock(buffer, nullptr);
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

int64_t micros() {
	return std::chrono::duration_cast<std::chrono::microseconds>(std::chrono::steady_clock::now().time_since_epoch()).count();
}

// The kind the processor reads and writes "often" goes through its cache, and some tablets then clean
// the cache for the whole page at every piece; "rarely" has none. Which one costs less is measured.
uint64_t writing(uint64_t usage) { return usage & AHARDWAREBUFFER_USAGE_CPU_WRITE_MASK; }

AHardwareBuffer *make(int width, int height, uint64_t usage) {
	AHardwareBuffer_Desc want = {};
	want.width = width;
	want.height = height;
	want.layers = 1;
	want.format = AHARDWAREBUFFER_FORMAT_R8G8B8A8_UNORM;
	want.usage = usage;
	AHardwareBuffer *buffer = nullptr;
	return AHardwareBuffer_allocate(&want, &buffer) == 0 ? buffer : nullptr;
}

// A small piece written nine times: the middle time in microseconds, -1 if it can't be written.
int64_t measure(AHardwareBuffer *buffer, uint64_t usage) {
	AHardwareBuffer_Desc got = {};
	AHardwareBuffer_describe(buffer, &got);
	std::vector<int64_t> times;
	for (int i = 0; i < 9; i++) {
		int64_t start = micros();
		ARect area = { 0, 0, 48, 48 };
		void *to = nullptr;
		if (AHardwareBuffer_lock(buffer, writing(usage), -1, &area, &to) != 0) return -1;
		for (int y = 0; y < 48; y++) std::memset(static_cast<uint32_t *>(to) + static_cast<size_t>(y) * got.stride, 255, 48 * 4);
		if (AHardwareBuffer_unlock(buffer, nullptr) != 0) return -1;
		times.push_back(micros() - start);
	}
	std::sort(times.begin(), times.end());
	return times[times.size() / 2];
}

// Brings what the processor wrote to the memory the screen reads. 32 is the shortest cache line there is.
void send_out(const void *from, size_t bytes) {
#if defined(__aarch64__)
	uintptr_t at = reinterpret_cast<uintptr_t>(from) & ~static_cast<uintptr_t>(31);
	const uintptr_t end = reinterpret_cast<uintptr_t>(from) + bytes;
	for (; at < end; at += 32) __asm__ volatile("dc cvac, %0" : : "r"(at) : "memory");
#else
	(void)from;
	(void)bytes;
#endif
}

void sent_out() {
#if defined(__aarch64__)
	__asm__ volatile("dsb sy" : : : "memory");
#endif
}

std::shared_ptr<Page> *of(jlong handle) { return reinterpret_cast<std::shared_ptr<Page> *>(handle); }

}  // namespace

extern "C" JNIEXPORT jlong JNICALL Java_com_lyndilsaid_matita_DirectPage_open(JNIEnv *env, jclass, jobject surface, jint width, jint height, jboolean clear, jboolean stay) {
	ANativeWindow *window = ANativeWindow_fromSurface(env, surface);
	if (!window) return 0;
	auto page = std::make_shared<Page>();
	page->width = width;
	page->height = height;
	page->layer = ASurfaceControl_createFromWindow(window, "pencil");
	ANativeWindow_release(window);
	if (!page->layer) return 0;
	const uint64_t overlay = 1ULL << 11, front = 1ULL << 32;
	int64_t best = -1;
	for (uint64_t cpu : { AHARDWAREBUFFER_USAGE_CPU_WRITE_OFTEN, AHARDWAREBUFFER_USAGE_CPU_WRITE_RARELY }) {
		const uint64_t base = static_cast<uint64_t>(cpu) | AHARDWAREBUFFER_USAGE_GPU_SAMPLED_IMAGE;
		for (uint64_t usage : { base | overlay | front, base | overlay, base }) {
			AHardwareBuffer *buffer = make(width, height, usage);
			if (!buffer) continue;
			int64_t cost = measure(buffer, usage);
			page->tried.push_back(cost);
			if (cost >= 0 && (best < 0 || cost < best)) {
				if (page->buffer) AHardwareBuffer_release(page->buffer);
				page->buffer = buffer;
				page->usage = static_cast<int64_t>(usage);
				best = cost;
			} else {
				AHardwareBuffer_release(buffer);
			}
			break;
		}
	}
	if (!page->buffer) return 0;
	AHardwareBuffer_Desc got = {};
	AHardwareBuffer_describe(page->buffer, &got);
	page->stride = static_cast<int>(got.stride);
	page->clear = clear;
#if defined(__aarch64__)
	if (stay && AHardwareBuffer_lock(page->buffer, writing(page->usage), -1, nullptr, &page->open_at) != 0) page->open_at = nullptr;
#else
	(void)stay;
#endif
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
	// The screen waits for the memory to be ready if it must; the pen's thread does not.
	int ready = -1;
	int64_t t0 = micros(), t1 = t0, t2 = t0;
	const bool stays = page->open_at != nullptr;
	int bad = 0;
	if (stays) to = page->open_at;
	else bad = AHardwareBuffer_lock(page->buffer, writing(page->usage), -1, &area, &to);
	t1 = t2 = micros();
	if (bad == 0) {
		for (int y = t; y < b; y++) {
			uint32_t *row = static_cast<uint32_t *>(to) + static_cast<size_t>(y) * page->stride + l;
			std::memcpy(row, static_cast<uint8_t *>(from) + static_cast<size_t>(y) * info.stride + l * 4, (r - l) * 4);
			if (stays) send_out(row, (r - l) * 4);
		}
		if (stays) sent_out();
		t2 = micros();
		if (!stays) bad = AHardwareBuffer_unlock(page->buffer, &ready);
	}
	AndroidBitmap_unlockPixels(env, bitmap);
	int64_t t3 = micros();
	if (bad != 0) {
		if (ready >= 0) ::close(ready);
		return 3;
	}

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
		ASurfaceTransaction_setBufferTransparency(send, page->layer, page->clear ? ASURFACE_TRANSACTION_TRANSPARENCY_TRANSLUCENT : ASURFACE_TRANSACTION_TRANSPARENCY_OPAQUE);
		ASurfaceTransaction_setVisibility(send, page->layer, ASURFACE_TRANSACTION_VISIBILITY_SHOW);
	}
	ASurfaceTransaction_setBuffer(send, page->layer, page->buffer, ready);
	ASurfaceTransaction_setDamageRegion(send, page->layer, damage.data(), static_cast<uint32_t>(damage.size()));
	ASurfaceTransaction_setOnComplete(send, new Sent{ page, number, penTime }, complete);
	ASurfaceTransaction_apply(send);
	ASurfaceTransaction_delete(send);
	page->steps[0] = t1 - t0;
	page->steps[1] = t2 - t1;
	page->steps[2] = t3 - t2;
	page->steps[3] = micros() - t3;
	return 0;
}

static jlongArray numbers(JNIEnv *env, const jlong *from, size_t n) {
	jlongArray out = env->NewLongArray(static_cast<jsize>(n));
	if (out) env->SetLongArrayRegion(out, 0, static_cast<jsize>(n), from);
	return out;
}

extern "C" JNIEXPORT jlongArray JNICALL Java_com_lyndilsaid_matita_DirectPage_steps(JNIEnv *env, jclass, jlong handle) { return numbers(env, (*of(handle))->steps, 4); }

extern "C" JNIEXPORT jlongArray JNICALL Java_com_lyndilsaid_matita_DirectPage_tried(JNIEnv *env, jclass, jlong handle) {
	const auto &tried = (*of(handle))->tried;
	return numbers(env, tried.data(), tried.size());
}

extern "C" JNIEXPORT jlongArray JNICALL Java_com_lyndilsaid_matita_DirectPage_taken(JNIEnv *env, jclass, jlong handle) {
	std::vector<jlong> times;
	{
		std::lock_guard<std::mutex> hold((*of(handle))->lock);
		times.swap((*of(handle))->taken);
	}
	return numbers(env, times.data(), times.size());
}

extern "C" JNIEXPORT jboolean JNICALL Java_com_lyndilsaid_matita_DirectPage_stays(JNIEnv *, jclass, jlong handle) { return (*of(handle))->open_at != nullptr; }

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
