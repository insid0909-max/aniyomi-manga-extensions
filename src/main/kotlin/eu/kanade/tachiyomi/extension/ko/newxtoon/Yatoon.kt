package eu.kanade.tachiyomi.extension.ko.newxtoon

import android.app.Application
import android.content.SharedPreferences
import androidx.preference.EditTextPreference
import androidx.preference.PreferenceScreen
import eu.kanade.tachiyomi.network.GET
import eu.kanade.tachiyomi.source.ConfigurableSource
import eu.kanade.tachiyomi.source.model.Filter
import eu.kanade.tachiyomi.source.model.FilterList
import eu.kanade.tachiyomi.source.model.MangasPage
import eu.kanade.tachiyomi.source.model.Page
import eu.kanade.tachiyomi.source.model.SChapter
import eu.kanade.tachiyomi.source.model.SManga
import eu.kanade.tachiyomi.source.online.HttpSource
import okhttp3.Headers
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.Request
import okhttp3.Response
import org.json.JSONObject
import org.jsoup.Jsoup
import org.jsoup.nodes.Document
import rx.Observable
import java.net.URLDecoder
import java.net.URLEncoder
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.ConcurrentHashMap

/**
 * 야툰 (2026-11-29) — 망가요미 yatoon.js 와 같은 구조를 애니요미용으로 옮김.
 * 목록·검색: /ajax/webtoon-list.php?fin=ongoing|complete&day=&genre=&company=&sort=latest|popular (검색은 keyword=, 다른 조건 무시)
 *   한 번에 30개, 쪽 번호 없음 → 응답 머리글 x-webtoon-has-more·next-id·next-last·next-hit 를 다음 요청 cursor_id·cursor_last·cursor_hit 로
 * 작품: /ajax/episode-list.php?id=N (50개 넘으면 /ajax/episode-more.php?id=N&cursor_id= → JSON {html,hasMore,nextCursor})
 * 회차: /viewer/ID 의 img (/data/file/download/img/)
 */
class Yatoon : HttpSource(), ConfigurableSource {

    override val name = "야툰"
    override val id: Long = uniqueSourceId("newxtoon.yatoon/ko/1")
    override val lang = "ko"
    override val supportsLatest = true

    private val app: Application by lazy {
        Class.forName("android.app.ActivityThread")
            .getMethod("currentApplication").invoke(null) as Application
    }
    private val sp: SharedPreferences by lazy { app.getSharedPreferences("source_$id", 0) }

    private val webUa: String
        get() = try {
            android.webkit.WebSettings.getDefaultUserAgent(app)
        } catch (e: Throwable) {
            FALLBACK_UA
        }

    override val baseUrl: String
        get() = DomainGuard.pick(runCatching { sp }.getOrNull(), KEY_DOMAIN, DEFAULT, autoDomain(), { DOMAIN_REGEX.matches(it) }).also { cur ->
            // 6시간마다 저장소 주소 목록에 더 큰 번호가 있고 진짜 사이트면 그 주소로 (뒤에서)
            DomainList.followLater("yatoon", runCatching { sp }.getOrNull(), KEY_DOMAIN, cur, autoDomain()) { h -> HOST_REGEX.matches(h) && DomainList.realSite(h, webUa, MARK) }
        }

    private fun autoDomain(): Boolean = try {
        sp.getBoolean(KEY_AUTO, true)
    } catch (e: Throwable) {
        true
    }

    private fun saveDomain(url: String) {
        try {
            DomainGuard.saveAuto(sp, KEY_DOMAIN, url)
        } catch (e: Throwable) {
            // 저장 실패는 무시
        }
    }

    // 사이트 요청에 고정 User-Agent 를 넣지 않음 (앱 기본값 그대로)
    override val client: okhttp3.OkHttpClient = network.client.newBuilder()
        .apply { interceptors().add(0, FriendlyErrors) }
        .apply { interceptors().add(1, ImageRetry) }
        .addInterceptor(SiteRateLimit(HOST_REGEX, skipPath = Regex("^/data/.*")))
        .addInterceptor { chain -> domainIntercept(chain) }
        .build()

    // 연결 실패·5xx·접근 차단(451)이면 새 주소를 찾아 한 번 더
    private fun domainIntercept(chain: okhttp3.Interceptor.Chain): Response {
        val req = chain.request()
        val baseHost = baseUrl.toHttpUrlOrNull()?.host
        val ours = autoDomain() && baseHost != null && req.url.host == baseHost && HOST_REGEX.matches(baseHost)
        val res = try {
            chain.proceed(req)
        } catch (e: java.io.IOException) {
            val found = if (ours) discoverDomain(baseHost!!) else null
            if (found == null) throw e
            saveDomain("https://$found")
            return chain.proceed(req.newBuilder().url(req.url.newBuilder().host(found).build()).build())
        }
        if (ours && (res.code >= 500 || res.code == 451)) {
            val found = discoverDomain(baseHost!!)
            if (found != null) {
                res.close()
                saveDomain("https://$found")
                return chain.proceed(req.newBuilder().url(req.url.newBuilder().host(found).build()).build())
            }
        }
        val finalHost = res.request.url.host
        if (ours && res.code == 200 && finalHost != baseHost && HOST_REGEX.matches(finalHost)) saveDomain("https://$finalHost")
        return res
    }

    private val discoverLock = Any()

    @Volatile
    private var lastDiscover = 0L

    private fun hostNumber(host: String): Int = Regex("yatoon(\\d+)").find(host)?.groupValues?.get(1)?.toIntOrNull() ?: 0

    private fun probe(plain: okhttp3.OkHttpClient, url: String): String? = try {
        plain.newCall(Request.Builder().url(url).build()).execute().use { res ->
            val fh = res.request.url.host
            if (res.code == 200 && HOST_REGEX.matches(fh) && res.body?.string().orEmpty().contains(MARK)) fh else null
        }
    } catch (e: Exception) {
        null
    }

    /** 새 주소 찾기: ① 저장소 주소 목록(domains.json "yatoon") ② 지금 주소가 넘겨 주는 주소 ③ 번호 +1~+5 */
    private fun discoverDomain(currentHost: String): String? = synchronized(discoverLock) {
        val now = System.currentTimeMillis()
        if (now - lastDiscover < 60_000) return null
        lastDiscover = now
        val plain = okhttp3.OkHttpClient.Builder()
            .connectTimeout(4, java.util.concurrent.TimeUnit.SECONDS)
            .readTimeout(6, java.util.concurrent.TimeUnit.SECONDS)
            .callTimeout(8, java.util.concurrent.TimeUnit.SECONDS)
            .build()
        DomainList.host("yatoon")?.takeIf { it != currentHost }?.let { probe(plain, "https://$it/") }?.takeIf { it != currentHost }?.let { return it }
        probe(plain, "https://$currentHost/")?.takeIf { it != currentHost }?.let { return it }
        val cur = hostNumber(currentHost).takeIf { it > 0 } ?: hostNumber(DEFAULT)
        val pool = java.util.concurrent.Executors.newFixedThreadPool(5)
        try {
            (cur + 1..cur + 5).map { "yatoon$it.asia" }
                .map { host -> pool.submit<String?> { probe(plain, "https://$host/") } }
                .mapNotNull { it.get() }.filter { it != currentHost }.maxByOrNull { hostNumber(it) }
        } finally {
            pool.shutdown()
        }
    }

    override fun headersBuilder(): Headers.Builder = super.headersBuilder().set("Referer", "$baseUrl/")

    private fun ajaxHeaders(): Headers = headersBuilder().set("X-Requested-With", "XMLHttpRequest").build()

    override fun setupPreferenceScreen(screen: PreferenceScreen) {
        ChapterPosition.addPref(screen)
        EditTextPreference(screen.context).apply {
            key = KEY_DOMAIN
            title = "사이트 주소"
            summary = "비워두면 자동으로 찾은 주소 사용. 직접 넣으면 바로 그 주소를 쓰고, 더 새 주소가 확인되면 자동으로 바뀜 (기본: $DEFAULT)"
            dialogTitle = "사이트 주소"
            setDefaultValue("")
            setOnPreferenceChangeListener { _, v ->
                val s = (v as String).trim().trimEnd('/')
                s.isEmpty() || DOMAIN_REGEX.matches(s)
            }
        }.also(screen::addPreference)
        androidx.preference.SwitchPreferenceCompat(screen.context).apply {
            key = KEY_AUTO
            title = "주소 자동 찾기"
            summary = "접속이 안 되면 저장소 주소 목록·넘겨 주는 주소·다음 번호 주소 중 열리는 주소로 자동 변경"
            setDefaultValue(true)
        }.also(screen::addPreference)
    }

    // ---------- 목록 (쪽 번호 없음 → 쪽마다 다음 cursor 기억) ----------
    private data class Params(val fin: String, val day: String, val genre: String, val company: String, val sort: String, val keyword: String)

    private data class Cursor(val id: String, val last: String, val hit: String)

    private val cursors = ConcurrentHashMap<String, Cursor>()

    private fun enc(s: String) = URLEncoder.encode(s, "UTF-8")

    private fun listPath(p: Params, cur: Cursor?): String {
        val q = mutableListOf<String>()
        if (p.keyword.isNotEmpty()) {
            q.add("keyword=${enc(p.keyword)}")
            q.add("sort=latest")
        } else {
            q.add("fin=${p.fin}")
            if (p.day.isNotEmpty()) q.add("day=${enc(p.day)}")
            if (p.genre.isNotEmpty()) q.add("genre=${enc(p.genre)}")
            if (p.company.isNotEmpty()) q.add("company=${enc(p.company)}")
            q.add("sort=${p.sort}")
        }
        if (cur != null) {
            if (cur.id.isNotEmpty()) q.add("cursor_id=${enc(cur.id)}")
            if (cur.last.isNotEmpty() && (p.keyword.isNotEmpty() || p.sort != "popular")) q.add("cursor_last=${enc(cur.last)}")
            if (cur.hit.isNotEmpty() && p.keyword.isEmpty() && p.sort == "popular") q.add("cursor_hit=${enc(cur.hit)}")
        }
        return "/ajax/webtoon-list.php?" + q.joinToString("&")
    }

    private fun listing(p: Params, page: Int): MangasPage {
        val key = p.toString()
        var at = page
        while (at > 1 && cursors["$key|$at"] == null) at--
        var out = MangasPage(emptyList(), false)
        while (at <= page) {
            val cur = if (at == 1) null else cursors["$key|$at"] ?: return MangasPage(emptyList(), false)
            client.newCall(GET(baseUrl + listPath(p, cur), ajaxHeaders())).execute().use { res ->
                if (res.code >= 400) throw Exception("야툰 접속 실패 [HTTP ${res.code} · 목록] · 설정에서 새 주소(yatoonNNN)를 넣거나 검색창에 붙여 넣어 주세요")
                val more = res.header("x-webtoon-has-more") == "1"
                val next = Cursor(
                    res.header("x-webtoon-next-id").orEmpty(),
                    runCatching { URLDecoder.decode(res.header("x-webtoon-next-last").orEmpty(), "UTF-8") }.getOrDefault(""),
                    res.header("x-webtoon-next-hit").orEmpty(),
                )
                val list = cards(res.body?.string().orEmpty())
                val has = more && next.id.isNotEmpty() && list.isNotEmpty()
                if (has) cursors["$key|${at + 1}"] = next
                out = MangasPage(list, has)
            }
            at++
        }
        return out
    }

    private fun abs(u: String): String = when {
        u.isEmpty() -> ""
        u.startsWith("http") -> u
        u.startsWith("//") -> "https:$u"
        else -> baseUrl + (if (u.startsWith("/")) "" else "/") + u
    }

    private fun cards(html: String): List<SManga> {
        val d = Jsoup.parse(html, baseUrl)
        val seen = HashSet<String>()
        return d.select("article.webtoon-card").mapNotNull { c ->
            val wid = c.attr("data-id").ifEmpty { c.selectFirst("[data-webtoon-id]")?.attr("data-webtoon-id").orEmpty() }
            if (wid.isEmpty() || !seen.add(wid)) return@mapNotNull null
            val img = c.selectFirst("img")
            SManga.create().apply {
                url = "/ajax/episode-list.php?id=$wid"
                title = c.selectFirst("h3")?.text()?.trim().orEmpty().ifEmpty { img?.attr("alt").orEmpty() }.ifEmpty { wid }
                thumbnail_url = img?.attr("src")?.let { abs(it) }?.ifEmpty { null }
            }
        }
    }

    private fun defaultParams(sort: String) = Params("ongoing", "", "", "", sort, "")

    // 아래 *Request·*Parse 는 형식만 (목록은 fetch* 에서 cursor 로 직접 받음)
    override fun popularMangaRequest(page: Int) = GET(baseUrl + listPath(defaultParams("popular"), null), ajaxHeaders())
    override fun latestUpdatesRequest(page: Int) = GET(baseUrl + listPath(defaultParams("latest"), null), ajaxHeaders())
    override fun searchMangaRequest(page: Int, query: String, filters: FilterList) = popularMangaRequest(page)
    override fun popularMangaParse(response: Response) = MangasPage(cards(response.body?.string().orEmpty()), false)
    override fun latestUpdatesParse(response: Response) = popularMangaParse(response)
    override fun searchMangaParse(response: Response) = popularMangaParse(response)

    // ---------- 인기/최신 탭 규칙 ----------
    private val tabRules by lazy { TabRules(id) }

    override fun fetchPopularManga(page: Int): Observable<MangasPage> =
        tabRules.saved(TabRules.POPULAR, getFilterList())?.let { fetchSearchManga(page, "", it) }
            ?: Observable.fromCallable { listing(defaultParams("popular"), page) }

    override fun fetchLatestUpdates(page: Int): Observable<MangasPage> =
        tabRules.saved(TabRules.LATEST, getFilterList())?.let { fetchSearchManga(page, "", it) }
            ?: Observable.fromCallable { listing(defaultParams("latest"), page) }

    // 검색 띄어쓰기: 결과가 없으면 띄어쓰기 뺀 검색어 등으로 다시 찾음(SearchSpacing)
    override fun fetchSearchManga(page: Int, query: String, filters: FilterList): Observable<MangasPage> =
        SearchSpacing.wrap(page, query) { q, p -> fetchSearchMangaInner(p, q, filters) }

    private fun fetchSearchMangaInner(page: Int, query: String, filters: FilterList): Observable<MangasPage> {
        val q = query.trim()
        // 검색창에 새 주소(https:// 없어도)를 붙여 넣으면 확인 후 그 주소로 바꿈
        PASTE_REGEX.matchEntire(q)?.let { m ->
            return Observable.fromCallable {
                val origin = "https://" + m.groupValues[1].lowercase()
                if (origin != baseUrl) {
                    val plain = okhttp3.OkHttpClient.Builder().callTimeout(10, java.util.concurrent.TimeUnit.SECONDS).build()
                    probe(plain, "$origin/") ?: throw Exception("${m.groupValues[1]} 는 야툰 화면이 아니에요. 주소를 다시 확인해 주세요.")
                    sp.edit().putString(KEY_DOMAIN, origin).apply()
                    saveDomain(origin)
                }
                if (page > 1) MangasPage(emptyList(), false) else listing(defaultParams("latest"), 1)
            }
        }
        tabRules.apply(filters)
        if (q.isNotEmpty()) return Observable.fromCallable { listing(Params("ongoing", "", "", "", "latest", q), page) }
        var p = defaultParams("latest")
        filters.forEach { f ->
            if (f is Pick) {
                val v = f.pairs[f.state].second
                p = when (f.param) {
                    "fin" -> p.copy(fin = v)
                    "day" -> p.copy(day = v)
                    "genre" -> p.copy(genre = v)
                    "company" -> p.copy(company = v)
                    "sort" -> p.copy(sort = v)
                    else -> p
                }
            }
        }
        val pp = p
        return Observable.fromCallable { listing(pp, page) }
    }

    // ---------- 작품 ----------
    override fun getMangaUrl(manga: SManga): String = "$baseUrl/ongoing"

    override fun mangaDetailsRequest(manga: SManga) = GET(baseUrl + manga.url, ajaxHeaders())

    override fun mangaDetailsParse(response: Response): SManga {
        val d = response.asDoc()
        val labels = d.select(".episode-meta-label").map { it.text().trim() }
        val values = d.select(".episode-meta-value").map { it.text().trim() }
        val meta = labels.mapIndexed { i, l -> l to values.getOrElse(i) { "" } }.toMap()
        val writer = meta["작가"] ?: meta["글/그림"]
        val statusText = d.selectFirst(".episode-status")?.text().orEmpty()
        return SManga.create().apply {
            title = (d.selectFirst("h1.episode-webtoon-title") ?: d.selectFirst("h1"))?.text()?.trim().orEmpty()
            thumbnail_url = d.selectFirst(".episode-cover img")?.attr("src")?.let { abs(it) }?.ifEmpty { null }
            author = writer?.ifEmpty { null }
            genre = meta["장르"]?.split(",", "/", "·")?.map { it.trim() }?.filter { it.isNotEmpty() }?.joinToString(", ")?.ifEmpty { null }
            status = when {
                statusText.contains("완결") -> SManga.COMPLETED
                statusText.contains("연재") -> SManga.ONGOING
                else -> SManga.UNKNOWN
            }
            description = listOfNotNull(
                writer?.ifEmpty { null }?.let { "작가: $it" },
                d.selectFirst(".episode-intro")?.text()?.trim()?.ifEmpty { null },
            ).joinToString("\n")
        }
    }

    @Suppress("DEPRECATION")
    override fun fetchMangaDetails(manga: SManga): Observable<SManga> =
        super.fetchMangaDetails(manga).map { MissingNote.apply(it) { fetchChapterList(manga).toBlocking().first() } }

    // ---------- 회차 (50개씩 이어 받음) ----------
    override fun chapterListRequest(manga: SManga) = GET(baseUrl + manga.url, ajaxHeaders())

    override fun fetchChapterList(manga: SManga): Observable<List<SChapter>> =
        super.fetchChapterList(manga).map {
            ChapterOrder.sort(it, manga.title).let { l -> if (ChapterPosition.enabled(sp)) ChapterPosition.label(l, manga.title) else l }
        }

    private fun relDate(t: String): Long {
        Regex("(\\d{2,4})[-.](\\d{1,2})[-.](\\d{1,2})").find(t)?.let { m ->
            val y = m.groupValues[1].let { if (it.length == 2) "20$it" else it }
            return runCatching { DAY_FMT.parse("$y-${m.groupValues[2].padStart(2, '0')}-${m.groupValues[3].padStart(2, '0')}")?.time }.getOrNull() ?: 0L
        }
        val m = Regex("(\\d+)\\s*(분|시간|일|주|개월|달|년)\\s*전").find(t) ?: return 0L
        val unit = when (m.groupValues[2]) {
            "분" -> 60_000L
            "시간" -> 3_600_000L
            "일" -> 86_400_000L
            "주" -> 7 * 86_400_000L
            "개월", "달" -> 30 * 86_400_000L
            else -> 365 * 86_400_000L
        }
        val ms = System.currentTimeMillis() - m.groupValues[1].toLong() * unit
        return ms / 3_600_000L * 3_600_000L
    }

    override fun chapterListParse(response: Response): List<SChapter> {
        val wid = response.request.url.queryParameter("id").orEmpty()
        val html = response.body?.string().orEmpty()
        val out = ArrayList<SChapter>()
        val seen = HashSet<String>()
        fun addRows(d: Document) {
            d.select("a.episode-item").forEach { a ->
                val eid = a.attr("data-episode-id").ifEmpty { Regex("/viewer/(\\d+)").find(a.attr("href"))?.groupValues?.get(1).orEmpty() }
                if (eid.isEmpty() || !seen.add(eid)) return@forEach
                out.add(
                    SChapter.create().apply {
                        url = "/viewer/$eid"
                        name = a.selectFirst(".episode-item-title")?.text()?.trim().orEmpty().ifEmpty { eid }
                        date_upload = relDate(a.selectFirst(".episode-item-date")?.text().orEmpty())
                    },
                )
            }
        }
        addRows(Jsoup.parse(html, baseUrl))
        var more = Regex("data-has-more=\"(\\d)\"").find(html)?.groupValues?.get(1) == "1"
        var cursor = Regex("data-cursor-id=\"(\\d+)\"").find(html)?.groupValues?.get(1).orEmpty()
        var guard = 0
        while (more && cursor.isNotEmpty() && guard++ < 60) {
            val j = client.newCall(GET("$baseUrl/ajax/episode-more.php?id=$wid&cursor_id=$cursor", ajaxHeaders())).execute().use { r ->
                runCatching { JSONObject(r.body?.string().orEmpty()) }.getOrNull()
            } ?: break
            val part = j.optString("html")
            if (part.isEmpty()) break
            addRows(Jsoup.parse(part, baseUrl))
            more = j.optBoolean("hasMore")
            cursor = j.optString("nextCursor")
        }
        return out
    }

    // ---------- 그림 ----------
    override fun pageListRequest(chapter: SChapter) = GET(baseUrl + chapter.url, headers)

    override fun pageListParse(response: Response): List<Page> {
        val d = response.asDoc()
        val urls = d.select("img").map { img -> img.attr("data-src").ifEmpty { img.attr("src") }.trim() }
            .filter { it.contains("/data/file/download/img/") }.map { abs(it) }.distinct()
        if (urls.isEmpty()) throw Exception("야툰 그림을 못 찾았어요 [${response.request.url.encodedPath}]")
        return urls.mapIndexed { i, u -> Page(i, "", u) }
    }

    override fun imageRequest(page: Page): Request = GET(page.imageUrl!!, headersBuilder().set("Referer", "$baseUrl/").build())

    override fun imageUrlParse(response: Response): String = throw UnsupportedOperationException()

    // ---------- 필터 ----------
    override fun getFilterList() = ExtStatus.prepend(
        "yatoon",
        baseUrl,
        autoDomain(),
        tabRules.attach(
            FilterList(
                Filter.Header("검색어가 있으면 필터 무시 · 검색창에 새 주소를 붙여 넣으면 그 주소로 바꿈"),
                Pick("연재/완결", "fin", listOf("연재" to "ongoing", "완결" to "complete")),
                Pick("요일", "day", listOf("전체" to "") + DAYS.map { it to it }),
                Pick("장르", "genre", listOf("전체" to "") + GENRES.map { it to it }),
                Pick("플랫폼", "company", listOf("전체" to "") + COMPANIES),
                Pick("정렬", "sort", listOf("최신순" to "latest", "인기순" to "popular")),
            ),
        ),
    )

    class Pick(name: String, val param: String, val pairs: List<Pair<String, String>>) :
        Filter.Select<String>(name, pairs.map { it.first }.toTypedArray())

    private fun Response.asDoc(): Document = Jsoup.parse(body?.string().orEmpty(), request.url.toString())

    companion object {
        private const val KEY_DOMAIN = "pref_domain_key"
        private const val KEY_AUTO = "pref_auto_domain"
        private const val MARK = "webtoon-card"
        private const val DEFAULT = "https://yatoon279.asia"
        private const val FALLBACK_UA = "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36"
        private val HOST_REGEX = Regex("^(www\\.)?yatoon\\d*\\.[a-z]{2,8}$")
        private val DOMAIN_REGEX = Regex("^https://(www\\.)?yatoon\\d*\\.[a-z]{2,8}$")
        private val PASTE_REGEX = Regex("^(?:https?://)?((?:www\\.)?yatoon\\d*\\.[a-z]{2,8})(/.*)?$", RegexOption.IGNORE_CASE)
        private val DAY_FMT = SimpleDateFormat("yyyy-MM-dd", Locale.US).apply { timeZone = TimeZone.getTimeZone("Asia/Seoul") }

        private val DAYS = listOf("월", "화", "수", "목", "금", "토", "일", "열흘")
        private val GENRES = listOf(
            "학원", "액션", "SF", "스토리", "판타지", "BL/백합", "개그/코미디", "연애/순정", "드라마", "로맨스", "시대극",
            "스포츠", "일상", "추리/미스터리", "공포/스릴러", "성인", "옴니버스", "에피소드", "무협", "소년", "기타",
        )
        private val COMPANIES = listOf(
            "네이버" to "naver", "다음" to "daum", "카카오" to "kakao", "레진" to "rejin", "투믹스" to "tomics", "탑툰" to "toptoon",
            "코미카" to "comica", "배틀코믹" to "battlecomics", "코믹GT" to "comicgt", "케이툰" to "ktoon", "애니툰" to "anitoon",
            "폭스툰" to "foxtoon", "피너툰" to "peanutoon", "봄툰" to "bom", "코미코" to "comico", "무툰" to "mootoon", "기타" to "etc",
        )
    }
}
