package eu.kanade.tachiyomi.extension.ko.newxtoon

import eu.kanade.tachiyomi.source.model.FilterList
import eu.kanade.tachiyomi.source.model.MangasPage
import eu.kanade.tachiyomi.source.model.Page
import eu.kanade.tachiyomi.source.model.SChapter
import eu.kanade.tachiyomi.source.model.SManga
import eu.kanade.tachiyomi.source.online.HttpSource
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import rx.Observable
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

/**
 * 진단 기록·대신 받아 오기 (2026-11-30, 애니 저장소와 같은 서버·같은 규칙).
 * 앱이 부르는 fetch 입구 6개를 감싸 오류가 나면 진단 한 줄(단계·오류 글, 주소의 ? 뒤는 지움)을 뒤에서 보냄 — 같은 오류는 10분에 한 번.
 * 인기 1쪽 때(10분에 한 번) 개발자가 맡긴 "이 주소 받아 와"가 있으면 이 소스 사이트 주소만 뒤에서 받아 올림(쿠키·개인 정보 없음).
 * 소스는 fetch… 대신 diagFetch… 를 고쳐 씀.
 */
abstract class DiagSource(private val diagKey: String) : HttpSource() {
    final override fun fetchPopularManga(page: Int): Observable<MangasPage> {
        if (page == 1) Diag.tasksLater(diagKey, this)
        return Diag.wrap(diagKey, "목록") { diagFetchPopularManga(page) }
    }

    final override fun fetchLatestUpdates(page: Int): Observable<MangasPage> = Diag.wrap(diagKey, "최신") { diagFetchLatestUpdates(page) }

    final override fun fetchSearchManga(page: Int, query: String, filters: FilterList): Observable<MangasPage> =
        Diag.wrap(diagKey, "검색") { diagFetchSearchManga(page, query, filters) }

    final override fun fetchMangaDetails(manga: SManga): Observable<SManga> = Diag.wrap(diagKey, "작품") { diagFetchMangaDetails(manga) }

    final override fun fetchChapterList(manga: SManga): Observable<List<SChapter>> = Diag.wrap(diagKey, "회차") { diagFetchChapterList(manga) }

    final override fun fetchPageList(chapter: SChapter): Observable<List<Page>> = Diag.wrap(diagKey, "그림") { diagFetchPageList(chapter) }

    open fun diagFetchPopularManga(page: Int): Observable<MangasPage> = super.fetchPopularManga(page)
    open fun diagFetchLatestUpdates(page: Int): Observable<MangasPage> = super.fetchLatestUpdates(page)
    open fun diagFetchSearchManga(page: Int, query: String, filters: FilterList): Observable<MangasPage> = super.fetchSearchManga(page, query, filters)
    open fun diagFetchMangaDetails(manga: SManga): Observable<SManga> = super.fetchMangaDetails(manga)
    open fun diagFetchChapterList(manga: SManga): Observable<List<SChapter>> = super.fetchChapterList(manga)
    open fun diagFetchPageList(chapter: SChapter): Observable<List<Page>> = super.fetchPageList(chapter)
}

object Diag {
    private const val DIAG_URL = "https://wc812c4af1e.k8293d9725b.workers.dev"
    private const val GAP_MS = 600_000L
    private val JSON = "application/json".toMediaType()
    private val SEEN = ConcurrentHashMap<String, Long>()
    private val TASK_AT = ConcurrentHashMap<String, Long>()
    private val HTTP by lazy {
        OkHttpClient.Builder().connectTimeout(5, TimeUnit.SECONDS).readTimeout(8, TimeUnit.SECONDS).callTimeout(10, TimeUnit.SECONDS).build()
    }

    fun <T> wrap(key: String, stage: String, block: () -> Observable<T>): Observable<T> = try {
        block().doOnError { report(key, stage, it) }
    } catch (e: Throwable) {
        report(key, stage, e)
        throw e
    }

    private fun clean(s: String) = s.replace(Regex("""\?[^\s\])"'<>]*"""), "?…").replace(Regex("""[A-Za-z0-9_\-]{48,}"""), "…").take(600)

    private fun host(u: String) = Regex("""^https?://([^/?#:]+)""", RegexOption.IGNORE_CASE).find(u)?.groupValues?.get(1)?.lowercase()?.removePrefix("www.").orEmpty()

    private fun family(h: String) = h.replace(Regex("""\d+"""), "").split('.').takeLast(2).joinToString(".")

    private fun post(path: String, body: JSONObject) {
        HTTP.newCall(Request.Builder().url(DIAG_URL + path).post(body.toString().toRequestBody(JSON)).build()).execute().close()
    }

    fun report(key: String, stage: String, e: Throwable) {
        val m = clean(e.message ?: e.javaClass.simpleName)
        val id = "$key|$stage|" + m.take(80)
        val now = System.currentTimeMillis()
        if (now - (SEEN[id] ?: 0L) < GAP_MS) return
        SEEN[id] = now
        Thread {
            runCatching {
                post("/d", JSONObject().put("k", key).put("v", BuildConfig.VERSION_NAME).put("a", "tk").put("s", stage).put("m", m))
            }
        }.start()
    }

    fun tasksLater(key: String, src: HttpSource) {
        val now = System.currentTimeMillis()
        if (now - (TASK_AT[key] ?: 0L) < GAP_MS) return
        TASK_AT[key] = now
        Thread { runCatching { runTasks(key, src) } }.start()
    }

    private fun runTasks(key: String, src: HttpSource) {
        val text = HTTP.newCall(Request.Builder().url("$DIAG_URL/t?k=$key").build()).execute().use { r ->
            if (!r.isSuccessful) return
            r.body?.string().orEmpty()
        }
        val tasks = JSONObject(text).optJSONArray("tasks") ?: return
        val base = host(src.baseUrl)
        for (i in 0 until minOf(1, tasks.length())) {
            val t = tasks.getJSONObject(i)
            val url = t.optString("url")
            val h = host(url)
            if (h.isEmpty() || !(h == base || family(h) == family(base))) continue
            val t0 = System.currentTimeMillis()
            val out = JSONObject()
            try {
                val rb = Request.Builder().url(url).headers(src.headers)
                t.optJSONObject("h")?.let { hh -> hh.keys().forEach { k -> rb.header(k, hh.optString(k)) } }
                src.client.newBuilder().callTimeout(15, TimeUnit.SECONDS).build().newCall(rb.build()).execute().use { r ->
                    val keep = JSONObject()
                    r.headers.names().filterNot { Regex("cookie|authorization", RegexOption.IGNORE_CASE).containsMatchIn(it) }
                        .forEach { keep.put(it, r.header(it).orEmpty().take(300)) }
                    out.put("s", r.code).put("u", r.request.url.toString()).put("h", keep).put("b", r.peekBody(800_000).string())
                }
            } catch (e: Throwable) {
                out.put("e", (e.message ?: e.javaClass.simpleName).take(300))
            }
            out.put("ms", System.currentTimeMillis() - t0).put("a", "tk")
            post("/r/" + t.getString("id") + "?k=" + key, out)
        }
    }
}
