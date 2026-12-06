package eu.kanade.tachiyomi.extension.ko.newxtoon

import android.app.Application
import android.content.SharedPreferences
import eu.kanade.tachiyomi.source.model.Filter
import eu.kanade.tachiyomi.source.model.FilterList
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.TimeUnit

/** 상태 표시용 필터 항목 표시 (인기/최신 탭 규칙 저장 위치 계산에서는 빠짐) */
internal interface StatusItem

internal class StatusHeader(text: String) : Filter.Header(text), StatusItem

internal class StatusSeparator : Filter.Separator(), StatusItem

/**
 * 필터 화면 맨 위의 현재 상태: 주소 · 자동 찾기 · 감시 점검 결과 · 최근 업데이트 내역(📝).
 * 점검 결과는 저장소 감시 작업이 올리는 status.json, 업데이트 내역은 저장소의 changelog.json 을
 * 백그라운드에서 받아 두었다가 보여 준다 (필터 화면을 여는 순간 네트워크를 기다리지 않음).
 */
internal object ExtStatus {
    private const val URL =
        "https://raw.githubusercontent.com/insid0909-max/aniyomi-manga-extensions/monitor-state/status.json"
    private const val PREF_JSON = "status_json"
    private const val NOTES_URL =
        "https://raw.githubusercontent.com/insid0909-max/aniyomi-manga-extensions/main/changelog.json"
    private const val PREF_NOTES = "notes_json"
    private const val REFRESH_MS = 20 * 60 * 1000L

    @Volatile
    private var json: JSONObject? = null

    @Volatile
    private var notesJson: JSONObject? = null

    @Volatile
    private var lastFetch = 0L

    private val sp: SharedPreferences? by lazy {
        try {
            val app = Class.forName("android.app.ActivityThread")
                .getMethod("currentApplication").invoke(null) as Application
            app.getSharedPreferences("insid_ext_status", 0)
        } catch (e: Throwable) {
            null
        }
    }

    /** 20분에 한 번만 백그라운드로 새로 받음 */
    fun refresh() {
        val now = System.currentTimeMillis()
        if (now - lastFetch < REFRESH_MS) return
        lastFetch = now
        Thread {
            val client = OkHttpClient.Builder().callTimeout(10, TimeUnit.SECONDS).build()
            fun fetch(url: String, pref: String, set: (JSONObject) -> Unit) {
                try {
                    client.newCall(Request.Builder().url(url).build()).execute().use { res ->
                        val text = res.body?.string().orEmpty()
                        if (res.isSuccessful && text.trim().startsWith("{")) {
                            set(JSONObject(text))
                            sp?.edit()?.putString(pref, text)?.apply()
                        }
                    }
                } catch (e: Throwable) {
                    // 다음 기회에 다시 받음
                }
            }
            fetch(URL, PREF_JSON) { json = it }
            fetch(NOTES_URL, PREF_NOTES) { notesJson = it }
        }.start()
    }

    private fun data(): JSONObject? = json ?: try {
        sp?.getString(PREF_JSON, null)?.let { JSONObject(it) }?.also { json = it }
    } catch (e: Throwable) {
        null
    }

    private fun notesData(): JSONObject? = notesJson ?: try {
        sp?.getString(PREF_NOTES, null)?.let { JSONObject(it) }?.also { notesJson = it }
    } catch (e: Throwable) {
        null
    }

    /** 그 소스의 최근 업데이트 내역(마지막 1개) ("📝 10.24 기본 주소 … 로 자동 변경") */
    fun notes(key: String): List<String> {
        refresh()
        val arr = notesData()?.optJSONObject("items")?.optJSONArray(key) ?: return emptyList()
        return (0 until arr.length()).mapNotNull { i ->
            val o = arr.optJSONObject(i) ?: return@mapNotNull null
            val text = o.optString("t").trim()
            // 망가요미에만 해당하는 내역은 애니요미에서 건너뜀
            if (text.isEmpty() || text.startsWith("망가요미")) null else "📝 ${o.optString("d").drop(5).replace('-', '.')} $text"
        }.take(3) // 최근 3개 (사용자 2026-12-06 "3 진행" — 11-03 에는 1개로 줄였었음)
    }

    /** 상태 줄이 없는 소스: 업데이트 내역만 필터 맨 앞에 (내역이 없으면 그대로) */
    fun withNotes(key: String, base: FilterList): FilterList {
        val n = notes(key)
        if (n.isEmpty()) return base
        return FilterList(n.map { StatusHeader(it) } + StatusSeparator() + base.list)
    }

    private fun kst(iso: String): String = try {
        val inFmt = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", Locale.US).apply { timeZone = TimeZone.getTimeZone("UTC") }
        val outFmt = SimpleDateFormat("MM/dd HH:mm", Locale.KOREA).apply { timeZone = TimeZone.getTimeZone("Asia/Seoul") }
        outFmt.format(inFmt.parse(iso.substring(0, 19))!!)
    } catch (e: Throwable) {
        ""
    }

    fun lines(key: String, baseUrl: String, autoDomain: Boolean): List<String> {
        refresh()
        val host = baseUrl.substringAfter("://").trimEnd('/')
        val out = mutableListOf("📡 주소: $host · 자동 찾기 ${if (autoDomain) "켜짐" else "꺼짐"}")
        DomainList.note(key)?.let { out.add("🔎 주소 목록 확인: $it") }
        val item = data()?.optJSONObject("items")?.optJSONObject(key)
        if (item == null || !item.has("ok")) {
            out.add("🩺 점검: 정보 없음 (잠시 후 필터를 다시 열면 표시)")
        } else {
            val time = kst(item.optString("checkedAt"))
            out.add(
                if (item.optBoolean("ok")) {
                    "🩺 점검: 정상 · $time"
                } else {
                    "❌ 점검: 문제 · $time · ${item.optString("msg").take(40)}"
                },
            )
        }
        out.add("🛡 Cloudflare에 막히면: 메뉴 → WebView에서 열기로 한 번 통과")
        out.addAll(notes(key))
        return out
    }

    /** 같은 작품·회차를 가진 확장 안내 (전체 웹툰 비교, 2026-11-06) — 확장 이름은 바꾸지 않음(서재 연결) */
    private val twinNotes = mapOf(
        "goraetoon" to "블랙툰과 같은 사이트예요 — 작품·회차가 같아서 한쪽이 막히면 다른 쪽에서 보세요",
        "blacktoon" to "고래툰과 같은 사이트예요 — 작품·회차가 같아서 한쪽이 막히면 다른 쪽에서 보세요",
        "goodtoon" to "늑대닷컴 웹툰에 모든 작품이 있어요 — 회차도 같아서 한쪽이 막히면 다른 쪽에서 보세요",
        "wolftoon" to "굿툰 작품이 모두 여기에도 있어요 — 회차도 같아서 한쪽이 막히면 다른 쪽에서 보세요",
    )

    /** 상태 줄을 필터 목록 맨 앞에 붙임 (twin = false 면 같은 확장 안내 줄은 뺌) */
    fun prepend(key: String, baseUrl: String, autoDomain: Boolean, base: FilterList, twin: Boolean = true): FilterList {
        val extra = if (twin) listOfNotNull(twinNotes[key]?.let { "📝 🔗 $it" }) else emptyList()
        val head = (lines(key, baseUrl, autoDomain) + extra).map { StatusHeader(it) }
        return FilterList(head + StatusSeparator() + base.list)
    }
}
