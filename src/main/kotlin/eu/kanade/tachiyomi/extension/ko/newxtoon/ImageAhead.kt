package eu.kanade.tachiyomi.extension.ko.newxtoon

import okhttp3.Headers
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.Interceptor
import okhttp3.MediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/**
 * 앞쪽 그림 미리 받기 (2026-12-27, 머니툰): 앱은 그림을 한 장씩 차례로 받아, 잘게 나뉜 회차(150장)는 내리는 속도를 못 따라감
 * → 앱이 그림 한 장을 달라고 할 때마다 그 뒤 [WINDOW]장을 동시에 받아 메모리에 두고, 앱이 달라고 하면 바로 건네줌.
 * 미리 받기가 실패하거나 늦으면 원래대로 앱이 직접 받음.
 */
internal class ImageAhead(private val client: OkHttpClient) : Interceptor {

    private class Chapter(val urls: List<String>, val headers: Headers) {
        val index = urls.withIndex().associate { (i, u) -> u to i }
        val asked = HashSet<String>()
    }

    private class Item {
        /** 먼저 잡은 쪽(미리 받기 또는 앱)이 받음 */
        val claimed = AtomicBoolean(false)
        val done = CountDownLatch(1)

        @Volatile
        var bytes: ByteArray? = null

        @Volatile
        var type: MediaType? = null
    }

    private val lock = Any()
    private val chapters = ArrayDeque<Chapter>()
    private val items = LinkedHashMap<String, Item>()

    private val pool by lazy {
        Executors.newFixedThreadPool(THREADS) { r -> Thread(r, "image-ahead").apply { isDaemon = true } }
    }

    /** 회차를 열 때: 그림 목록을 기억하고 처음 몇 장을 바로 받기 시작 */
    fun open(urls: List<String>, headers: Headers) {
        val list = urls.mapNotNull { it.toHttpUrlOrNull()?.toString() }
        if (list.isEmpty()) return
        val chapter = Chapter(list, headers)
        synchronized(lock) {
            chapters.removeAll { it.urls == list }
            chapters.addLast(chapter)
            while (chapters.size > MAX_CHAPTERS) chapters.removeFirst()
        }
        fetchFrom(chapter, 0)
    }

    private fun fetchFrom(chapter: Chapter, start: Int) {
        val fresh = ArrayList<Pair<String, Item>>()
        synchronized(lock) {
            for (i in start until minOf(start + WINDOW, chapter.urls.size)) {
                val u = chapter.urls[i]
                if (u in chapter.asked || u in items) continue
                val item = Item()
                items[u] = item
                fresh.add(u to item)
            }
            // 안 쓰인 오래된 것부터 버림 (메모리)
            val it = items.entries.iterator()
            while (items.size > MAX_ITEMS && it.hasNext()) {
                it.next().value.claimed.set(true)
                it.remove()
            }
        }
        fresh.forEach { (u, item) -> pool.execute { download(u, chapter.headers, item) } }
    }

    private fun download(url: String, headers: Headers, item: Item) {
        if (!item.claimed.compareAndSet(false, true)) return
        try {
            client.newCall(Request.Builder().url(url).headers(headers).build()).execute().use { res ->
                val body = res.body
                val type = body?.contentType()
                if (res.code == 200 && body != null && type?.type == "image" && body.contentLength() <= MAX_BYTES) {
                    val bytes = body.bytes()
                    if (bytes.isNotEmpty()) {
                        item.type = type
                        item.bytes = bytes
                    }
                }
            }
        } catch (e: Throwable) {
            // 미리 받기 실패는 무시 (앱이 직접 받음)
        } finally {
            item.done.countDown()
        }
    }

    override fun intercept(chain: Interceptor.Chain): Response {
        val req = chain.request()
        if (req.method != "GET") return chain.proceed(req)
        val url = req.url.toString()
        var item: Item? = null
        val chapter = synchronized(lock) {
            chapters.lastOrNull { url in it.index }?.also {
                it.asked.add(url)
                item = items.remove(url)
            }
        } ?: return chain.proceed(req)
        fetchFrom(chapter, chapter.index.getValue(url) + 1)

        val ready = item ?: return chain.proceed(req)
        // 아직 시작 안 했으면 기다리지 않고 직접 받음
        if (ready.claimed.compareAndSet(false, true)) return chain.proceed(req)
        ready.done.await(WAIT_SECONDS, TimeUnit.SECONDS)
        val bytes = ready.bytes ?: return chain.proceed(req)
        return Response.Builder()
            .request(req)
            .protocol(Protocol.HTTP_1_1)
            .code(200)
            .message("OK")
            .header("Content-Type", ready.type.toString())
            .header("Content-Length", bytes.size.toString())
            .body(bytes.toResponseBody(ready.type))
            .build()
    }

    companion object {
        const val WINDOW = 12
        private const val THREADS = 6
        private const val MAX_CHAPTERS = 4
        private const val MAX_ITEMS = 30
        private const val MAX_BYTES = 4L * 1024 * 1024
        private const val WAIT_SECONDS = 8L
    }
}
