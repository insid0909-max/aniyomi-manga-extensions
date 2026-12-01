const mangayomiSources = [{
    "id": 870214011,
    "name": "네이버웹툰",
    "lang": "ko",
    "baseUrl": "https://comic.naver.com",
    "apiUrl": "",
    "iconUrl": "https://raw.githubusercontent.com/insid0909-max/aniyomi-manga-extensions/gh-pages/icon/eu.kanade.tachiyomi.extension.ko.newxtoon.png",
    "typeSource": "single",
    "itemType": 0,
    "isNsfw": false,
    "hasCloudflare": false,
    "version": "0.1.38",
    "dateFormat": "",
    "dateFormatLocale": "",
    "pkgPath": "naverwebtoon.js"
}];

const MOBILE_UA = "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36";
const MOBILE = "https://m.comic.naver.com";
const HOST = /^(?:m\.)?comic\.naver\.com$/;
const WEEK_KEYS = ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"];
const LISTS = [
    ["전체 요일", "all"], ["월요웹툰", "mon"], ["화요웹툰", "tue"], ["수요웹툰", "wed"], ["목요웹툰", "thu"],
    ["금요웹툰", "fri"], ["토요웹툰", "sat"], ["일요웹툰", "sun"], ["매일+", "dailyPlus"], ["신작", "new"], ["완결", "finished"]
].concat([
    ["로맨스", "PURE"], ["판타지", "FANTASY"], ["액션", "ACTION"], ["일상", "DAILY"], ["스릴러", "THRILL"],
    ["개그", "COMIC"], ["무협/사극", "HISTORICAL"], ["드라마", "DRAMA"], ["감성", "SENSIBILITY"], ["스포츠", "SPORTS"]
].map((g) => ["장르: " + g[0], "genre:" + g[1]]));
const ORDERS = [["인기순", "user"], ["업데이트순", "update"], ["조회순", "view"], ["별점순", "starScore"]];
// 완결 목록은 정렬 값 모양이 다름
const FINISHED_ORDER = { user: "VIEW", update: "UPDATE", view: "VIEW", starScore: "STAR_SCORE" };

// 네이버웹툰 (공식, 무료 회차만) - Aniyomi 확장(NaverWebtoon.kt)과 같은 구조를 망가요미용으로 옮김
// 목록·작품·회차는 사이트가 쓰는 JSON(/api/...)을 읽고, 그림은 모바일 회차 화면(img.toon_image)에서 가져온다.
// 미리보기·유료 회차(charge)는 넣지 않는다.
// ---------- 인기/최신 탭 규칙 ----------
const TAB_RULE_NAME = "인기/최신 탭 규칙";
const TAB_KEY_POPULAR = "tab_rule_popular";
const TAB_KEY_LATEST = "tab_rule_latest";
const TAB_RULE_OPTIONS = [
    "저장하지 않음 (필터 결과만 보기)",
    "현재 조건을 인기 탭에 저장",
    "현재 조건을 최신 탭에 저장",
    "인기 탭을 기본값으로 복원",
    "최신 탭을 기본값으로 복원",
    "두 탭 모두 기본값으로 복원"
];

// 사이트로 가는 요청 사이에 최소 간격. 그림 요청은 제외
let lastSiteRequest = 0;
async function siteWait(url) {
    const m = /^https?:\/\/([^/?#]+)([^?#]*)/.exec(String(url || ""));
    if (!m || !HOST.test(m[1]) || /\.(?:jpe?g|png|webp|gif|avif|bmp)$/i.test(m[2])) return;
    const wait = lastSiteRequest + 150 - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastSiteRequest = Date.now();
}

// 이름 맨 앞이 작품 제목이면(글자·숫자만 비교) 제목이 끝나는 자리, 아니면 0
// 제목 끝 덧붙임("일진녀 길들이기[탑툰]"·"…(완결)")이 회차 이름에 없으면 그 부분을 뺀 제목으로도 맞춰 봄
// 2026-11-11: 사이트 오타로 작품 제목과 한 글자만 다른 이름("나 혼자만 레벌업 124화" ↔ "나 혼자만 레벨업") — 제목 4글자 이상이고 바로 뒤가 회차 번호일 때만 뗌
function titleCut(name, title) {
    const exact = titleCutExact(name, title);
    if (exact > 0) return exact;
    const T = String(title || "").replace(/[^\p{L}\p{N}]/gu, "").toLowerCase();
    if (T.length < 4) return 0;
    const s = String(name || "");
    let j = 0;
    let miss = 0;
    for (let i = 0; i < s.length; i++) {
        const ch = s[i];
        if (!/[\p{L}\p{N}]/u.test(ch)) continue;
        if (ch.toLowerCase() !== T[j] && ++miss > 1) return 0;
        j++;
        if (j === T.length) return /^\s*\d/.test(s.substring(i + 1)) ? i + 1 : 0;
    }
    return 0;
}
function titleCutExact(name, title) {
    const full = titleCutOne(name, title);
    if (full > 0) return full;
    const core = String(title || "").replace(/\s*[\[(【［（][^\])】］）]*[\])】］）]\s*$/, "");
    if (!core || core === String(title || "")) return 0;
    const cut = titleCutOne(name, core);
    // 괄호 앞 제목만 맞고 바로 괄호가 이어지면("원피스(ONE PI…") 잘린 전체 제목이라 떼지 않음
    return cut > 0 && /^\s*[\[(【［（]/.test(String(name).substring(cut)) ? 0 : cut;
}
function titleCutOne(name, title) {
    const T = String(title || "").replace(/[^\p{L}\p{N}]/gu, "").toLowerCase();
    if (!T) return 0;
    const s = String(name || "");
    let j = 0;
    for (let i = 0; i < s.length; i++) {
        const ch = s[i];
        if (!/[\p{L}\p{N}]/u.test(ch)) continue;
        if (ch.toLowerCase() !== T[j]) return 0;
        j++;
        if (j === T.length) return i + 1;
    }
    return 0;
}

function chapterPosition(list, title) {
    try {
        const v = new SharedPreferences().get("chapter_position");
        if (v === false || v === "false") return list;
    } catch (e) {}
    const t = String(title || "").trim();
    const rows = list.map((c) => {
        // 정렬이 붙인 앞 번호("65 · ")는 두고 그 뒤에서 사이트 순번·작품 제목을 뺌
        const lead = (/^\d+(?:\.\d+)? · /.exec(String(c.name || "").trim()) || [""])[0];
        let n = String(c.name || "").trim().substring(lead.length);
        // 사이트 순번은 빼되, 그 순번이 회차 번호인 이름("230. 제79장. …" 뒤에 화 번호도 숫자로 시작하지도 않음)은 둠
        const seqm = /^\d{2,}(?:\s+[-–.:)\]]|[-–.:)\]]\s)\s*/.exec(n);
        if (seqm) {
            const rest = n.substring(seqm[0].length);
            if (!/^\d+\.\s/.test(seqm[0]) || /^\d/.test(rest) || /\d+\s*(?:화|권|호|話)/.test(rest)) n = rest;
        }
        // 2026-11-11: 제목 표기가 조금 달라도(끝 마침표·물음표·띄어쓰기 — "…결심한다." ↔ "…결심한다 115화") 글자·숫자만 맞춰 맨 앞 작품 제목을 뺌
        // 제목이 두 번 붙은 이름("비밀수업 비밀수업 73화")도 있어 최대 3번
        for (let k = 0; k < 3; k++) {
            const cut = titleCut(n, t);
            if (!(cut > 0)) break;
            const rest = n.substring(cut).replace(/^[\s\-–:·.?!~,)\]）】」』>]+/, "");
            if (!rest || rest === n) break;
            n = rest;
        }
        // 사이트가 긴 제목을 가운데 "…" 로 줄인 이름("샹그릴라 프론티어 …하려하다~ 13화"·"원피스(ONE PI…ECE) 999화") — 앞뒤 조각이 모두 작품 제목의 일부면 뺌
        {
            const el = n.indexOf("…");
            const pt = String(t).replace(/[^\p{L}\p{N}]/gu, "").toLowerCase();
            if (el > 0 && pt.length >= 2) {
                const before = n.slice(0, el).replace(/[^\p{L}\p{N}]/gu, "").toLowerCase();
                const m2 = /^([^\d]*?)\s*(?=\d)/.exec(n.slice(el + 1));
                const after = m2 ? m2[1].replace(/[^\p{L}\p{N}]/gu, "").toLowerCase() : null;
                if (before.length >= 2 && pt.startsWith(before) && after !== null && pt.includes(after)) n = n.slice(el + 1 + m2[0].length);
            }
        }
        return { c, lead, n };
    });
    // 2026-11-11: 작품 제목이 다른 글자로 붙은 경우("GACHIAKUTA" ↔ "가치액터 47화") — 여러 회차(3개 이상) 앞에 똑같이 붙은 글자를 제목으로 보고 뺌
    // (숫자가 들어 있거나 외전·번외·특별·시즌·후기·공지 같은 뜻 있는 말이면 빼지 않음)
    const cnt = {};
    for (const x of rows) {
        const m = /^([^\d]{2,40}?)\s*\d+(?:[.-]\d+)?\s*화/.exec(x.n); // 띄어쓰기 없이 붙은 제목("종말의 왈큐레13화")도
        if (m) cnt[m[1]] = (cnt[m[1]] || 0) + 1;
    }
    // 제목 변형이 여러 가지면("종말의 왈큐레(Re…arok)"·"종말의 왈큐레(Re…ok)"·"종말의 왈큐레") 조건에 맞는 것을 모두, 긴 것부터
    const num = (s) => (/^(\d+(?:[.-]\d+)?)\s*화/.exec(s) || [])[1];
    const commons = Object.keys(cnt).filter((p) => cnt[p] >= 3 && !/외전|번외|특별|시즌|부$|후기|공지|휴재|에필로그|프롤로그|예고|단편|완결|최종|season|ep\b/i.test(p)).filter((p) => {
        // 떼면 다른 회차 번호와 겹치는 말("애프터스토리 1~33화" ↔ 본편 1~62화)은 제목이 아니라 따로 묶인 회차 이름이라 그대로 둠
        const mine = new Set(), other = new Set();
        for (const x of rows) {
            if (x.n.startsWith(p)) { const v = num(x.n.substring(p.length).replace(/^[\s\-–:·.]+/, "")); if (v) mine.add(v); }
            else { const v = num(x.n); if (v) other.add(v); }
        }
        return ![...mine].some((v) => other.has(v));
    }).sort((a, b) => b.length - a.length);
    return rows.map((x, i) => {
        let n = x.n;
        const common = commons.find((p) => n.startsWith(p));
        if (common) {
            const rest = n.substring(common.length).replace(/^[\s\-–:·.]+/, "");
            if (/^\d/.test(rest)) n = rest;
        }
        return Object.assign({}, x.c, { name: x.lead + n + (i === 0 ? " · 마지막" : ` · 남은 ${i}화`) });
    });
}

// 오류를 쉬운 말로 (Aniyomi 확장과 같은 문구)
function friendlyHttp(code) {
    if (code === 403) return "사이트가 접속을 막았어요 (HTTP 403). 오른쪽 위 웹뷰로 한 번 열어 본 뒤 다시 시도해 주세요.";
    if (code === 429) return "요청이 너무 많아 사이트가 잠시 막았어요 (HTTP 429). 1~2분 뒤 다시 시도해 주세요.";
    if (code >= 500 && code <= 599) return `사이트가 지금 응답하지 않아요 (HTTP ${code}). 잠시 뒤 다시 시도해 주세요.`;
    return null;
}

function friendlyError(e) {
    const m = String((e && e.message) || e || "");
    if (/host lookup|UnknownHost|No address associated|nodename nor servname|ERR_NAME_NOT_RESOLVED/i.test(m)) return "사이트 주소를 찾지 못했어요. ① 잠시 뒤 다시 ② 앱을 완전히 껐다 켜기 ③ 유니콘 등 DNS 앱을 쓰면 DNS 를 Google 로 ④ 주소가 바뀌었으면 검색창에 새 주소 붙여 넣기";
    if (/timed? ?out|timeout/i.test(m)) return "사이트 응답이 너무 늦어요 (시간 초과). 잠시 뒤 다시 시도해 주세요.";
    if (/Connection (refused|reset|closed|failed)|HandshakeException|SocketException|CERTIFICATE/i.test(m)) {
        return "사이트에 연결하지 못했어요. 인터넷 연결을 확인하거나 잠시 뒤 다시 시도해 주세요.";
    }
    return m;
}

function todayWeek() {
    // 한국 시간 기준 오늘 요일
    const d = new Date(Date.now() + 9 * 3600000).getUTCDay();
    return ["sun", "mon", "tue", "wed", "thu", "fri", "sat"][d];
}

// "26.09.13" → 밀리초 (한국 시간)
function dateOf(s) {
    const m = /^(\d{2})\.(\d{2})\.(\d{2})$/.exec(String(s || "").trim());
    return m ? String(new Date(`20${m[1]}-${m[2]}-${m[3]}T00:00:00+09:00`).valueOf()) : null;
}

const NW_SLICE = 60;
const NW_LIST_CACHE = {};

class DefaultExtension extends MProvider {
    constructor() {
        super();
        this.client = appClient(new Client());
    }

    get base() {
        return this.source.baseUrl;
    }

    showAdult() {
        try {
            const v = new SharedPreferences().get("show_adult");
            return v === true || v === "true";
        } catch (e) {
            return false;
        }
    }

    // 목록 그림(표지) 요청에 앱이 붙이는 헤더 (네이버 그림 서버는 Referer 가 있어야 그림을 줌)
    getHeaders(url) {
        return { "User-Agent": MOBILE_UA, "Referer": this.source.baseUrl + "/" };
    }

    headers(referer) {
        return { "User-Agent": MOBILE_UA, "Referer": referer || this.base + "/" };
    }

    async req(url, headers) {
        await siteWait(url);
        let res;
        try {
            res = await this.client.get(url, headers || this.headers());
        } catch (e) {
            throw new Error(friendlyError(e));
        }
        const msg = friendlyHttp(res && Number(res.statusCode));
        if (msg) throw new Error(msg);
        return res;
    }

    async json(url) {
        const res = await this.req(url);
        try {
            return JSON.parse(res.body);
        } catch (e) {
            throw new Error(`사이트 응답을 읽지 못했어요 (HTTP ${res.statusCode})`);
        }
    }

    // ---------- 목록 ----------
    listUrl(kind, order, page) {
        if (kind === "new") return `${this.base}/api/webtoon/titlelist/new?order=${order}`;
        if (kind === "finished") return `${this.base}/api/webtoon/titlelist/finished?order=${FINISHED_ORDER[order] || "VIEW"}&page=${page}`;
        if (kind.startsWith("genre:")) return `${this.base}/api/webtoon/titlelist/genre?genre=${kind.substring(6)}&order=${order}&page=${page}`;
        if (kind === "all") return `${this.base}/api/webtoon/titlelist/weekday?order=${order}`;
        return `${this.base}/api/webtoon/titlelist/weekday?week=${kind}&order=${order}`;
    }

    /**
     * 요일·신작 목록은 사이트가 한 번에 전부 줌(전체 요일 846개) → 카드를 한꺼번에 만드느라 첫 화면이 오래 걸림.
     * 60개씩 나눠 쪽으로 보여 주고, 같은 목록은 5분 동안 다시 받지 않음
     */
    async listPage(url, page) {
        if (!/\/api\/webtoon\/titlelist\/(weekday|new)\?/.test(url)) return this.parseList(await this.json(url));
        const now = Date.now();
        let hit = NW_LIST_CACHE[url];
        if (!hit || now - hit.at > 5 * 60000) {
            hit = { at: now, list: this.parseList(await this.json(url)).list };
            NW_LIST_CACHE[url] = hit;
        }
        const p = Math.max(1, Number(page) || 1);
        const from = (p - 1) * NW_SLICE;
        return { list: hit.list.slice(from, from + NW_SLICE), hasNextPage: from + NW_SLICE < hit.list.length };
    }

    parseList(o) {
        let items = [].concat(o.titleList || [], o.searchList || []);
        // 전체 요일: 요일별 묶음을 월→일 순서로 이어 붙임
        if (o.titleListMap) {
            const keys = WEEK_KEYS.concat(Object.keys(o.titleListMap).filter((k) => WEEK_KEYS.indexOf(k) < 0));
            for (const k of keys) items = items.concat(o.titleListMap[k] || []);
        }
        const adult = this.showAdult();
        const seen = {};
        const list = [];
        for (const t of items) {
            const id = t && t.titleId;
            if (!id || seen[id]) continue;
            seen[id] = true;
            if (!adult && (t.adult || t.nineteen)) continue;
            // 도전만화·베스트도전은 회차 주소가 달라서 뺌 (검색 결과)
            if (t.webtoonLevelCode && t.webtoonLevelCode !== "WEBTOON") continue;
            const name = String(t.titleName || "").trim();
            if (!name) continue;
            list.push({ name, imageUrl: t.thumbnailUrl || "", link: `/webtoon/list?titleId=${id}` });
        }
        const info = o.pageInfo;
        return { list, hasNextPage: !!info && Number(info.page) < Number(info.totalPages) };
    }

    async basePopular(page) {
        return this.listPage(this.listUrl("all", "user", page), page);
    }

    async baseLatest(page) {
        // 최신 = 오늘 요일 웹툰을 업데이트순으로
        return this.listPage(this.listUrl(todayWeek(), "update", page), page);
    }

    async baseSearch(query, page, filters) {
        if (query && query.trim()) {
            return this.parseList(await this.json(`${this.base}/api/search/webtoon?keyword=${encodeURIComponent(query.trim())}&page=${page}`));
        }
        const v = {};
        for (const f of filters || []) {
            if (f.type_name === "SelectFilter" && f.param && f.values && f.values[f.state]) v[f.param] = f.values[f.state].value;
        }
        return this.listPage(this.listUrl(v.list || "all", v.order || "user", page), page);
    }

    // ---------- 상세 + 회차 (무료 회차 전부, 최신순) ----------
    titleId(url) {
        const m = /titleId=(\d+)/.exec(String(url || ""));
        if (!m) throw new Error("작품 번호를 찾을 수 없습니다: " + url);
        return m[1];
    }

    async getDetail(url) {
        const id = this.titleId(url);
        const o = await this.json(`${this.base}/api/article/list/info?titleId=${id}`);
        const names = (type) => (o.communityArtists || [])
            .filter((a) => (a.artistTypeList || []).indexOf(type) >= 0).map((a) => a.name).filter((n) => n);
        const ageType = String((o.age && o.age.type) || "");
        const adult = /18|19/.test(ageType);
        const meta = [o.publishDescription, o.age && o.age.description, o.rest ? "휴재 중" : ""].filter((x) => x).join(" · ");
        const title = String(o.titleName || "").trim();

        // 회차 목록: 20개씩 여러 쪽
        const chapters = [];
        const seen = {};
        let page = 1;
        let last = 1;
        do {
            const a = await this.json(`${this.base}/api/article/list?titleId=${id}&page=${page}`);
            for (const c of a.articleList || []) {
                // 미리보기·유료 회차는 뺌 (무료 회차만)
                if (!c || c.charge || c.no === undefined || seen[c.no]) continue;
                seen[c.no] = true;
                chapters.push({
                    no: Number(c.no),
                    name: String(c.subtitle || "").trim() || `${c.no}화`,
                    url: `/webtoon/detail?titleId=${id}&no=${c.no}`,
                    dateUpload: dateOf(c.serviceDateDescription)
                });
            }
            last = (a.pageInfo && Number(a.pageInfo.totalPages)) || page;
            page++;
        } while (page <= last && page <= 200);
        chapters.sort((x, y) => y.no - x.no);
        // 망가요미는 이름 맨 앞 숫자로 회차 순서를 정하므로, 숫자로 시작하지 않으면 회차 번호를 붙임
        const named = chapterPosition(chapters, title).map((c) => ({
            name: /^\d/.test(c.name) ? c.name : `${c.no} · ${c.name}`,
            url: c.url,
            dateUpload: c.dateUpload
        }));

        return {
            name: title,
            imageUrl: o.thumbnailUrl || o.posterThumbnailUrl || "",
            author: names("ARTIST_WRITER").concat(names("ARTIST_NOVEL_ORIGIN")).filter((n, i, arr) => arr.indexOf(n) === i).join(", "),
            artist: names("ARTIST_PAINTER").join(", "),
            description: [
                String(o.synopsis || "").trim(),
                meta,
                adult ? "19세 작품: 웹뷰에서 네이버에 로그인해야 볼 수 있어요." : "",
                "미리보기·유료 회차는 목록에 나오지 않아요 (무료 회차만)."
            ].filter((x) => x).join("\n\n"),
            genre: (o.curationTagList || []).map((t) => String(t.tagName || "").trim()).filter((t) => t),
            // 0 연재, 1 완결
            status: o.finished ? 1 : 0,
            link: `${this.base}/webtoon/list?titleId=${id}`,
            chapters: named
        };
    }

    // ---------- 이미지 (모바일 회차 화면) ----------
    async getPageList(url) {
        const path = /^https?:\/\//.test(url) ? url.replace(/^https?:\/\/[^/]+/, "") : url;
        const res = await this.req(MOBILE + path, this.headers(MOBILE + "/"));
        const html = String(res.body || "");
        const doc = new Document(html);
        const urls = [];
        for (const img of doc.select("img.toon_image, #toonLayer img, #sectionContWide img, .wt_viewer img")) {
            const u = [img.attr("data-src"), img.attr("src")].map((s) => (s || "").trim())
                .find((s) => /pstatic\.net/.test(s) && !/\/static\//.test(s));
            if (u && urls.indexOf(u) < 0) urls.push(u);
        }
        if (!urls.length) {
            if (/nid\.naver\.com/.test(String(res.url || "")) || /nid\.naver\.com\/nidlogin/.test(html)) {
                throw new Error("19세 작품이에요. 웹뷰에서 네이버에 로그인한 뒤 다시 열어 주세요.");
            }
            throw new Error("이 회차의 그림을 찾을 수 없어요 (유료·미리보기 회차이거나 앱 전용 회차일 수 있어요).");
        }
        return urls.map((u) => ({ url: u, headers: this.headers(MOBILE + "/") }));
    }

    baseFilterList() {
        const sel = (name, param, pairs) => ({
            type_name: "SelectFilter", name, param, state: 0,
            values: pairs.map((p) => ({ type_name: "SelectOption", name: p[0], value: p[1] }))
        });
        return [
            { type_name: "HeaderFilter", name: "검색어가 없을 때만 적용 (무료 회차만 보여요)" },
            sel("목록", "list", LISTS),
            sel("정렬", "order", ORDERS)
        ];
    }

    // ---------- 인기/최신 탭 규칙: 필터에서 고른 조건을 인기/최신 탭에 저장 ----------
    tabLoad(key) {
        try {
            const v = JSON.parse(new SharedPreferences().getString(key, "") || "null");
            return Array.isArray(v) ? v : null;
        } catch (e) {
            return null;
        }
    }

    tabStore(key, value) {
        try {
            new SharedPreferences().setString(key, value === null ? "" : JSON.stringify(value));
        } catch (e) {
            // 저장 실패는 무시
        }
    }

    /** 저장된 상태값을 새 필터 목록에 채움 (필터 구성이 바뀐 항목은 기본값 유지) */
    tabRestore(states) {
        const list = this.tabFilterList();
        list.forEach((f, i) => {
            const s = states[i];
            if (s === null || s === undefined || !f || f.name === TAB_RULE_NAME) return;
            if (f.type_name === "SelectFilter" && typeof s === "number" && s >= 0 && s < f.values.length) f.state = s;
        });
        return list;
    }

    tabDescribe(key, base, fallback) {
        const states = this.tabLoad(key);
        if (!states) return fallback;
        const parts = [];
        base.forEach((f, i) => {
            const s = states[i];
            if (!f || f.name === TAB_RULE_NAME || s === null || s === undefined) return;
            if (f.type_name === "SelectFilter" && f.values[s]) parts.push(f.values[s].name);
        });
        return parts.join(" / ") || fallback;
    }

    async getPopular(page) {
        await notesRefresh(this.client);
        const s = this.tabLoad(TAB_KEY_POPULAR);
        return s ? this.baseSearch("", page, this.tabRestore(s)) : this.basePopular(page);
    }

    async getLatestUpdates(page) {
        const s = this.tabLoad(TAB_KEY_LATEST);
        return s ? this.baseSearch("", page, this.tabRestore(s)) : this.baseLatest(page);
    }

    async search(query, page, filters) {
        // 작품(또는 회차) 주소를 붙여 넣으면 그 작품을 바로 보여 줌
        const m = /^https?:\/\/([^/?#]+)[^#]*[?&]titleId=(\d+)/.exec(String(query || "").trim());
        if (m && HOST.test(m[1])) {
            const link = `/webtoon/list?titleId=${m[2]}`;
            const d = await this.getDetail(link);
            return { list: d && d.name ? [{ name: d.name, imageUrl: d.imageUrl || "", link }] : [], hasNextPage: false };
        }
        const list = withParams(filters, this.tabFilterList());
        const rule = list.find((f) => f && f.name === TAB_RULE_NAME);
        const r = rule ? Number(rule.state) || 0 : 0;
        if (r === 1 || r === 2) {
            const states = list.map((f) => (!f || f.name === TAB_RULE_NAME || f.state === undefined || typeof f.state === "object") ? null : f.state);
            this.tabStore(r === 1 ? TAB_KEY_POPULAR : TAB_KEY_LATEST, states);
        }
        if (r === 3 || r === 5) this.tabStore(TAB_KEY_POPULAR, null);
        if (r === 4 || r === 5) this.tabStore(TAB_KEY_LATEST, null);
        return this.baseSearch(query, page, list);
    }

    tabFilterList() {
        const base = this.baseFilterList();
        return base.concat([
            { type_name: "HeaderFilter", name: "조건을 고른 뒤 Filter를 누르면 저장됩니다." },
            { type_name: "HeaderFilter", name: `현재 인기: ${this.tabDescribe(TAB_KEY_POPULAR, base, "기본값 (전체 요일 인기순)")}` },
            { type_name: "HeaderFilter", name: `현재 최신: ${this.tabDescribe(TAB_KEY_LATEST, base, "기본값 (오늘 요일 업데이트순)")}` },
            {
                type_name: "SelectFilter", name: TAB_RULE_NAME, state: 0,
                values: TAB_RULE_OPTIONS.map((n, i) => ({ type_name: "SelectOption", name: n, value: String(i) }))
            }
        ]);
    }

    getFilterList() {
        const notes = notesFilters("naverwebtoon");
        return notes.concat(this.tabFilterList());
    }

    getSourcePreferences() {
        return [{
            key: "chapter_position",
            switchPreferenceCompat: {
                title: "회차 이름에 남은 화 표시",
                summary: "예: 51화 · 남은 102화 (작품 제목은 빼고 짧게). 끄면 원래 이름만 표시 (새 화가 올라오면 이름이 바뀌어, 다운로드한 회차가 안 받은 것처럼 보일 수 있음)",
                value: true
            }
        }, {
            key: "show_adult",
            switchPreferenceCompat: {
                title: "19세 작품도 목록에 표시",
                summary: "19세 작품은 웹뷰에서 네이버에 로그인해야 볼 수 있어요. 끄면 목록에서 뺍니다.",
                value: false
            }
        }];
    }
}

function withParams(list, base) {
    const out = [];
    for (const f of list || []) {
        // 맨 위 업데이트 내역 줄은 빼고 넘김 (규칙 저장 위치가 밀리지 않게)
        if (!f || f._status || (f.type_name === "HeaderFilter" && /^📝/.test(String(f.name || "")))) continue;
        if (!f.param) {
            const b = (base || []).find((x) => x && x.name === f.name && x.type_name === f.type_name);
            if (b && b.param) f.param = b.param;
        }
        out.push(f);
    }
    return out;
}

// 망가요미 앱 기본 User-Agent 를 쓰도록 페이지 요청에서는 User-Agent 를 뺌 (그림·영상 요청은 그대로)
// 망가요미 변형 앱(Mangayomi Glitch 등)은 User-Agent 를 넣어 주지 않아, 빼고 보내면 사이트가 연결을 끊거나 403 을 줌
// → 그런 응답이면 User-Agent 를 넣어 다시 보내고, 그 뒤로는 처음부터 넣음 (원래 망가요미는 첫 요청이 성공해 그대로)
let APP_NO_UA = false;
// 2026-11-30: 연결 오류 한 번에 고정 User-Agent 를 계속 켜면 웹뷰 인증(브라우저 표시에 묶임)과 어긋나 인증이 일찍 끊김 → 연속 두 번일 때만 켬
let APP_UA_HITS = 0;
let APP_ALT = null;
function appClient(raw) {
    const media = /\.(?:m3u8|mp4|ts|m4s|jpe?g|png|webp|gif|avif)(?:[?#]|$)/i;
    const fallbackUa = "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36";
    const strip = (url, headers) => {
        if (!headers || media.test(String(url || ""))) return headers || {};
        const out = {};
        for (const k in headers) if (k.toLowerCase() !== "user-agent") out[k] = headers[k];
        return out;
    };
    const withUa = (headers) => {
        const out = Object.assign({}, headers || {});
        if (!Object.keys(out).some((k) => k.toLowerCase() === "user-agent")) out["User-Agent"] = webUa() || fallbackUa;
        return out;
    };
    // 망가요미 기본 통신이 끊기면 연결을 재사용하지 않는 별도 통신으로 한 번 더 (애니24에서 효과 확인, DC 확장과 같은 방법)
    const alt = () => {
        if (!APP_ALT) {
            try {
                APP_ALT = new Client({ persistentConnection: false, noProxy: true, timeout: 25, connectTimeout: 10 });
            } catch (e) {
                APP_ALT = null;
            }
        }
        return APP_ALT;
    };
    const send = async (call, url, headers) => {
        if (APP_NO_UA || media.test(String(url || ""))) {
            try {
                return await call(raw, url, APP_NO_UA ? withUa(headers) : headers || {});
            } catch (e) {
                const c = alt();
                if (!c) throw e;
                return call(c, url, withUa(headers));
            }
        }
        let res;
        try {
            res = await call(raw, url, strip(url, headers));
        } catch (e) {
            res = null;
            try {
                const again = await call(raw, url, withUa(headers));
                if (++APP_UA_HITS >= 2) APP_NO_UA = true;
                return again;
            } catch (e2) {
                const c = alt();
                if (!c) throw e;
                try {
                    return await call(c, url, withUa(headers));
                } catch (e3) {
                    throw e;
                }
            }
        }
        if (res && res.statusCode === 403) {
            try {
                const again = await call(raw, url, withUa(headers));
                if (again && again.statusCode && again.statusCode < 400) {
                    if (++APP_UA_HITS >= 2) APP_NO_UA = true;
                    return again;
                }
            } catch (e) {}
        }
        if (res && res.statusCode < 400) APP_UA_HITS = 0;
        return res;
    };
    return {
        get: (url, headers) => send((c, u, h) => c.get(u, h), url, headers),
        post: (url, headers, body) => send((c, u, h) => c.post(u, h, body), url, headers),
    };
}

// ---------- 업데이트 내역 (필터 맨 위 📝 줄) ----------
// 저장소의 changelog.json 을 1시간에 한 번 받아 두었다가 그 소스의 최근 3개를 보여 줌 (필터 화면을 열 때 기다리지 않음)
const NOTES_URL = "https://raw.githubusercontent.com/insid0909-max/aniyomi-manga-extensions/main/changelog.json";

async function notesRefresh(client) {
    let p;
    try {
        p = new SharedPreferences();
    } catch (e) {
        return;
    }
    await verRefresh(client, p);
    const last = Number(p.getString("notes_at", "0")) || 0;
    if (Date.now() - last < 60 * 60000) return;
    p.setString("notes_at", String(Date.now()));
    try {
        const r = await client.get(NOTES_URL, {});
        const body = String(r.body || "");
        if (r.statusCode === 200 && body.trim().startsWith("{")) p.setString("notes_json", body);
    } catch (e) {
        // 다음 기회에 다시 받음
    }
}

// ---------- 설치 버전 확인 (필터 맨 위 📝 줄) ----------
// 망가요미는 자동 업데이트를 해도 알림이 없어 → 설치된 버전과 저장소의 최신 버전을 1시간마다 비교해 보여 줌 (2026-11-03)
const VER_INDEX_URLS = ["https://raw.githubusercontent.com/insid0909-max/aniyomi-manga-extensions/gh-pages/mangayomi/index.json", "https://raw.githubusercontent.com/insid0909-max/aniyomi-manga-extensions/gh-pages/mangayomi/novel_index.json"];

function verCmp(a, b) {
    const x = String(a || "").split(".").map((n) => parseInt(n, 10) || 0);
    const y = String(b || "").split(".").map((n) => parseInt(n, 10) || 0);
    for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
    return 0;
}

async function verRefresh(client, p) {
    const last = Number(p.getString("ver_at", "0")) || 0;
    if (Date.now() - last < 60 * 60000) return;
    p.setString("ver_at", String(Date.now()));
    const file = String(mangayomiSources[0].pkgPath || "").split("/").pop();
    for (const u of VER_INDEX_URLS) {
        try {
            const r = await client.get(u, {});
            const arr = JSON.parse(String(r.body || "[]"));
            const hit = (Array.isArray(arr) ? arr : []).find((x) => x && String(x.sourceCodeUrl || "").endsWith("/" + file));
            if (hit && hit.version) {
                p.setString("ver_latest", String(hit.version));
                return;
            }
        } catch (e) {
            // 다음 기회에 다시 확인
        }
    }
}

function verLine(key, note) {
    // 버전과 마지막 업데이트 내역을 한 줄로 (필터가 지저분해 보여, 사용자 2026-11-03)
    const mine = String(mangayomiSources[0].version || "");
    let latest = "";
    try {
        latest = new SharedPreferences().getString("ver_latest", "") || "";
    } catch (e) {
        latest = "";
    }
    const last = note && note.t ? ` · ${String(note.d || "").substring(5).replace("-", ".")} ${String(note.t).replace(/^망가요미:\s*/, "")}` : "";
    let name = `📝 ${mine}${last}`;
    if (latest && verCmp(latest, mine) > 0) name = `📝 ⚠️ OLD ${mine} → 새 버전 ${latest} 있음, 확장 화면에서 업데이트`;
    else if (latest) name = `📝 🆕 NEW ${mine}${last}`;
    return { type_name: "HeaderFilter", name, _status: true };
}

function notesFilters(key) {
    let list = [];
    try {
        list = (JSON.parse(new SharedPreferences().getString("notes_json", "") || "{}").items || {})[key] || [];
    } catch (e) {
        list = [];
    }
    return [verLine(key, list.filter((n) => n && n.t)[0])];
}

// ---------- 필터 맨 끝 빈 줄 (2026-11-03) ----------
// 망가요미 필터 창이 휴대폰 하단 버튼(|||·○·<)에 가려 맨 아래 항목이 안 눌림 → 맨 끝에 빈 줄을 두어 위로 올릴 수 있게.
// 맨 끝에만 붙여 기존 필터 순서·저장된 탭 규칙은 그대로
(function () {
    const base = DefaultExtension.prototype.getFilterList;
    DefaultExtension.prototype.getFilterList = function () {
        const list = base.apply(this, arguments) || [];
        return list.concat([1, 2, 3].map(() => ({ type_name: "HeaderFilter", name: "\u3000", _status: true })));
    };
})();

// ---------- 빠진 회차 번호 (2026-11-04) ----------
// 망가요미는 "N화 누락됨" 개수만 보여 줌 → 작품 설명 맨 위에 빠진 회차 번호를 적음 (회차 이름 맨 앞 번호 기준)
// 2026-11-14: 하이픈 묶음 회차 — "1-6화"·"7-12화" 처럼 범위가 서로 맞닿아 이어질 때만 "1~6화" 묶음으로 (늑대닷컴 건방진 그 녀석).
// 이어지지 않는 "2-15화"(덴마 2부)·"6-1화"(나눠 올린 회차)는 그대로
function hyphenChain(names) {
    const re = /(\d{1,5})\s*-\s*(\d{1,5})\s*화/;
    const items = [];
    for (const n of names || []) {
        const s = String(n || "").trim();
        const m = re.exec(s);
        if (m && +m[2] > +m[1]) items.push({ s, a: +m[1], b: +m[2] });
    }
    const starts = new Set(items.map((x) => x.a));
    const ends = new Set(items.map((x) => x.b));
    // 2026-11-14: 하나만 있는 "25-27화"·"11-12화" 도 묶음 — 같은 앞 번호의 다른 하이픈 회차("11-1화"·"11-2화" = 나눠 올린 회차, 덴마 "2-N화")가 없을 때만 (머니툰 손맛 시즌1)
    const sameA = {};
    for (const n of names || []) {
        const m = /(\d{1,5})\s*-\s*(\d{1,5})\s*화/.exec(String(n || ""));
        if (m) sameA[m[1]] = (sameA[m[1]] || 0) + 1;
    }
    return new Set(items.filter((x) => starts.has(x.b + 1) || ends.has(x.a - 1) || sameA[String(x.a)] === 1).map((x) => x.s));
}
function hyphenBundle(name, chain) {
    const s = String(name || "").trim();
    // "81화~85화" (앞 번호에도 "화") 도 "81~85화" 묶음으로 (머니툰 손맛)
    const u = s.replace(/(\d{1,5})\s*화\s*[~～]\s*(\d{1,5})(\s*화)/g, (x, a, b, h) => (+b > +a ? a + "~" + b + h : x));
    return chain && chain.has(s) ? u.replace(/(\d{1,5})\s*-\s*(\d{1,5})(\s*화)/, "$1~$2$3") : u;
}
function missingNote(chapters) {
    const hyChain = hyphenChain((chapters || []).map((c) => c && c.name));
    const nums = {};
    let max = 0;
    let min = Infinity;
    for (const c of chapters || []) {
        // 여러 화를 묶은 회차("14~18화")는 그 범위를 모두 있는 것으로 (2026-11-11, 나 혼자 소설 속 망나니)
        const m = /^\D{0,6}?(\d{1,5})(?:\.\d+)?(?:\s*[~～]\s*(\d{1,5}))?\s*(?:화|회|부|권|장|편|$|\s|\D)/.exec(hyphenBundle(c && c.name, hyChain).trim().replace(/(\d{1,5})\s*,\s*(\d{1,5})(\s*화)/g, (x, a, b, h) => (+b > +a && +b - +a <= 3 ? a + "~" + b + h : x)));
        if (!m) continue;
        const n = Number(m[1]);
        if (!(n > 0) || n > 20000) continue;
        nums[n] = true;
        const end = Number(m[2] || 0);
        if (end > n && end - n <= 50) for (let k = n + 1; k <= end; k++) nums[k] = true;
        if (n > max) max = n;
        if (n < min) min = n;
    }
    if (!max || max - min > 5000) return "";
    // 가장 작은 번호 ~ 가장 큰 번호 사이만 (앞쪽 1~21화가 원래 없는 작품은 세지 않음, 애니요미와 같음)
    const miss = [];
    for (let i = min; i <= max; i++) if (!nums[i]) miss.push(i);
    if (!miss.length || miss.length > (max - min + 1) / 2) return "";
    const shown = miss.slice(0, 10).map((n) => `${n}화`).join(", ");
    return `⚠️ 빠진 회차: ${shown}${miss.length > 10 ? ` 외 ${miss.length - 10}개` : ""} (사이트에 없거나 확장이 못 받아 온 회차)`;
}
(function () {
    const base = DefaultExtension.prototype.getDetail;
    if (!base) return;
    DefaultExtension.prototype.getDetail = async function () {
        const d = await base.apply(this, arguments);
        try {
            const note = d ? missingNote(d.chapters) : "";
            if (note) d.description = note + (d.description ? "\n\n" + d.description : "");
        } catch (e) {
            // 그대로
        }
        return d;
    };
})();

// ---------- 검색 띄어쓰기 (2026-11-05) ----------
// 사이트 검색이 띄어쓰기를 구분해 "괴력난신"·"나혼자만레벨업" 으로는 "괴력 난신"·"나 혼자만 레벨업" 이 안 나오는 곳이 있음.
// 결과가 0개일 때만: ① 띄어쓰기를 뺀 검색어 ② 검색어 앞부분(절반) ③ 두 글자씩(앞에서부터) 으로 최대 6번 다시 찾아,
// 띄어쓰기·기호를 빼고 비교했을 때 검색어가 들어 있는 작품만 보여 줌. 결과가 있으면 원래 그대로
(function () {
    const base = DefaultExtension.prototype.search;
    DefaultExtension.prototype.search = async function (query, page, filters) {
        const r = await base.apply(this, arguments);
        const q = String(query || "").trim();
        if (!q || Number(page) > 1 || /^(?:https?:\/\/|[\w-]+(?:\.[\w-]+)+(?:[/?#]|$))/i.test(q) || (r && r.list && r.list.length)) return r;
        const squash = (s) => String(s || "").normalize("NFC").replace(/[^\p{L}\p{N}]/gu, "").toLowerCase();
        const want = squash(q);
        if (want.length < 2) return r;
        const joined = q.replace(/\s+/g, "");
        const tries = [];
        const add = (t) => { if (t && t.length >= 2 && t !== q && tries.indexOf(t) < 0) tries.push(t); };
        // 사이트 검색은 쉼표·쌍점·물결·괄호·한자 같은 기호가 있으면 못 찾음("밑도 끝도 없이, 너다" 0개, 2026-11-06 검색 검사)
        // → 기호를 뺀 검색어, 앞쪽 단어만으로 먼저 찾아 봄
        const plain = q.replace(/[^\p{L}\p{N}\s]+/gu, " ").replace(/[\u3400-\u9fff]+/g, " ").replace(/\s+/g, " ").trim();
        const words = plain.split(" ").filter((w) => w);
        add(plain);
        if (words.length > 2) add(words.slice(0, words.length - 1).join(" "));
        if (words.length > 1) add(words.slice(0, Math.ceil(words.length / 2)).join(" "));
        add(joined);
        if (joined.length > 2) add(joined.substring(0, Math.max(2, Math.ceil(joined.length / 2))));
        for (let i = 0; i + 2 <= joined.length; i++) add(joined.substring(i, i + 2));
        for (const t of tries.slice(0, 8)) {
            try {
                const r2 = await base.call(this, t, 1, filters);
                const hit = ((r2 && r2.list) || []).filter((x) => squash(x && x.name).includes(want));
                if (hit.length) return { list: hit, hasNextPage: false };
            } catch (e) {
                // 다음 방법으로
            }
        }
        return r;
    };
})();

// ---------- 회차 번호 겹침 막기 (2026-11-07 회차 점검) ----------
// 망가요미는 회차 이름에서 숫자를 읽어 번호를 매기고(lib/utils/chapter_recognition.dart: 작품 제목을 지운 뒤 첫 숫자,
// "season/s/t N"·"ep N" 따로), 번호가 같은 회차는 하나만 남김 → "프롤로그 · 남은 98화"(98)와 "98화"가 겹치거나
// "키스 대신 7초 34화"가 모두 7 이 되어 회차가 사라짐. 같은 방식으로 미리 읽어 보고, 겹치거나 번호가 없는 작품만
// 오래된 회차부터 겹치지 않는 번호를 이름 앞에 붙임("35. …", 겹치면 "39.01. …"). 문제없는 작품은 그대로
(function () {
    const base = DefaultExtension.prototype.getDetail;
    const unwanted = /\b(?:v|ver|vol|version|volume|season|staffel|saison|temporada|s|t)[^a-z]?[0-9]+/g;
    const seasonKw = /\b(?:staffel|season|saison|temporada|s|t)\s*([0-9]+)/;
    const epKw = /\b(?:folge|episode|episodio|ep\.?)\s*([0-9]+(?:\.[0-9]+)?)/;
    const chNot = /(?<=ch\.) *([0-9]+)(\.[0-9]+)?(\.?[a-z]+)?/;
    const bare = /([0-9]+)(\.[0-9]+)?(\.?[a-z]+)?/;
    const dec = (d, a) => {
        if (d) return parseFloat(d);
        if (a) {
            if (a.includes("extra")) return 0.99;
            if (a.includes("omake")) return 0.98;
            if (a.includes("special")) return 0.97;
            const t = a.replace(".", "");
            if (t.length === 1) { const k = t.charCodeAt(0) - 96; return k >= 10 ? 0 : k / 10; }
        }
        return 0;
    };
    const read = (title, ch) => {
        let n = String(ch || "").toLowerCase();
        if (title) n = n.split(String(title).toLowerCase()).join("");
        n = n.trim().replace(/,/g, ".").replace(/-/g, ".").replace(/\s(?=extra|special|omake)/g, "");
        const sm = seasonKw.exec(n);
        const season = sm ? sm[1] : "0";
        const em = epKw.exec(n);
        if (em) return { season, ep: parseFloat(em[1]) };
        const s2 = n.replace(unwanted, "");
        const m = chNot.exec(s2) || bare.exec(s2);
        return { season, ep: m ? parseFloat(m[1]) + dec(m[2], m[3]) : null };
    };
    const ok = (list, title) => {
        const seen = {};
        for (const x of list) {
            const r = read(title, x.name);
            if (r.ep === null || !(r.ep > 0)) return false;
            const k = `${r.season}::${r.ep}::${x.scanlator || ""}`;
            if (seen[k]) return false;
            seen[k] = true;
        }
        return true;
    };
    // 붙일 번호 짐작: "34화"·"5회" 를 먼저, 없으면 앱 방식. 확장이 붙인 " · 남은 N화"·" · 마지막"·끝 날짜 "(11.05)" 는 빼고 읽음
    const guessNo = (title, name) => {
        const core = String(name || "").replace(/\s*·\s*(?:남은\s*\d+\s*화|마지막)\s*$/, "").replace(/\s*\(\d{2}(?:\.\d{2}){1,2}\)\s*$/, "");
        // 2026-11-11: 정렬이 붙인 차례 번호("86 · 시즌2 43화")가 있으면 그 번호 먼저 (가비지타임: 43 을 읽어 "43.43. 86 · …" 로 꼬였음)
        const pos = /^\s*(\d+(?:\.\d+)?) · /.exec(core);
        if (pos) return parseFloat(pos[1]);
        const m = /(\d+(?:[.-]\d+)?)\s*(?:화|회|話)/.exec(core);
        if (m) return parseFloat(m[1].replace("-", "."));
        return read(title, core).ep;
    };
    DefaultExtension.prototype.getDetail = async function (url) {
        const d = await base.apply(this, arguments);
        const list = d && (d.episodes || d.chapters);
        if (!list || !list.length) return d;
        const title = String(d.name || "");
        // 2026-11-14: 여러 화를 묶은 회차("1~5화")가 있으면 앱이 묶음마다 "4화 누락"으로 셈(11toon 나의 히어로 아카데미아 "36화 누락됨")
        // → 그 작품만 오래된 회차부터 차례 번호 "N. " (진짜 빠진 회차는 설명 맨 위 ⚠️ 줄, 애니요미판과 같음)
        const hyChain = hyphenChain(list.map((x) => x.name));
        if (list.some((x) => { const m = /(\d{1,5})\s*[~～]\s*(\d{1,5})\s*화/.exec(hyphenBundle(x.name, hyChain).replace(/(\d{1,5})\s*,\s*(\d{1,5})(\s*화)/g, (x, a, b, h) => (+b > +a && +b - +a <= 3 ? a + "~" + b + h : x))); return m && +m[2] > +m[1]; })) {
            for (let i = list.length - 1, n = 1; i >= 0; i--, n++) {
                const plain = String(list[i].name || "").replace(/^\s*\d+(?:\.\d+)?\.\s+/, "").replace(/^\s*\d+(?:\.\d+)? · /, "");
                list[i].name = `${n}. ${plain}`;
            }
            return d;
        }
        // 앱이 기억한 제목이 조금 달라 지워지지 않는 경우까지 보려고 제목을 지운 것·안 지운 것 둘 다 확인
        if (ok(list, title) && ok(list, "")) return d;
        // 2026-11-11: 이름 속 "Episode3"·"EP 2" 는 앱이 맨 앞 번호보다 먼저 회차 번호로 읽음(북코 난공블락 로맨스 "122화 Episode3. 수확철" 26개가 3화로 겹침)
        // → 겹칠 때만 "Episode#3" 으로 바꿔 앱이 맨 앞 "122화" 를 읽게 함
        for (const x of list) x.name = String(x.name || "").replace(/\b(folge|episode|episodio|ep\.?)(\s*)(?=\d)/gi, "$1$2#");
        if (ok(list, title) && ok(list, "")) return d;
        let last = 0;
        const fmt = (v) => String(Math.round(v * 100) / 100);
        for (let i = list.length - 1; i >= 0; i--) { // 목록은 최신이 위 → 오래된 것부터
            const x = list[i];
            const plain = String(x.name || "").replace(/^\s*\d+(?:\.\d+)?\.\s+/, "");
            const guess = guessNo(title, plain);
            const v = guess !== null && guess > last ? guess : Math.round((last + 0.01) * 100) / 100;
            last = v;
            const lead = /^\s*(\d+(?:\.\d+)?)/.exec(plain);
            x.name = lead && parseFloat(lead[1]) === v && !/^\s*\d+(?:\.\d+)?\s*[-.,]\s*\d/.test(plain) ? plain : `${fmt(v)}. ${plain}`;
        }
        return d;
    };
})();
// ── 웹뷰의 진짜 브라우저 표시 (2026-11-30 사용자 "1 3 진행" — 인증 유효 시간을 끝까지 쓰기): 보안 확인 통과 쿠키는 웹뷰의 브라우저 표시(User-Agent)에 묶임.
// 확장 코드에 박힌 가짜 표시(Pixel 7 크롬 등)로 보내면 그 요청은 인증이 안 맞음 → 숨은 웹뷰에서 navigator.userAgent 를 한 번 읽어(1주일마다 다시) 저장하고,
// 표지·고정 표시 모드 등 표시를 넣는 모든 곳에 그 값을 씀(애니요미 WebUa 와 같은 생각). 못 읽으면 예전 값 그대로.
var WEB_UA_CACHE = null;
function webUa() {
    if (WEB_UA_CACHE === null) {
        WEB_UA_CACHE = "";
        try { WEB_UA_CACHE = String(new SharedPreferences().getString("webview_ua", "") || ""); } catch (e) { WEB_UA_CACHE = ""; }
    }
    return WEB_UA_CACHE;
}
function uaFix(h) {
    const ua = webUa();
    if (!ua || !h || typeof h !== "object") return h;
    const out = {};
    for (const k in h) out[k] = k.toLowerCase() === "user-agent" ? ua : h[k];
    return out;
}
async function webUaLearn() {
    return; // 2026-12-01 끔: 글자 파일 화면에선 웹뷰 답이 안 와 매번 5초 기다리다 실패(1시간마다) — 한 번도 성공 못 함
    if (typeof evaluateJavascriptViaWebview !== "function") return;
    let sp;
    try { sp = new SharedPreferences(); } catch (e) { return; }
    if (webUa() && Date.now() - (Number(sp.getString("webview_ua_at", "0")) || 0) < 7 * 86400000) return;
    if (Date.now() - (Number(sp.getString("webview_ua_try", "0")) || 0) < 3600000) return;
    sp.setString("webview_ua_try", String(Date.now()));
    try {
        const r = await Promise.race([
            evaluateJavascriptViaWebview("https://raw.githubusercontent.com/insid0909-max/aniyomi-extensions/master/domains.json", {}, ["window.flutter_inappwebview.callHandler('setResponse','UA:'+navigator.userAgent);"], 5),
            new Promise((ok) => setTimeout(() => ok(null), 5500)),
        ]);
        const s = String(r || "");
        if (s.startsWith("UA:") && /^Mozilla\/5\.0 /.test(s.slice(3)) && s.length < 400) {
            WEB_UA_CACHE = s.slice(3);
            sp.setString("webview_ua", WEB_UA_CACHE);
            sp.setString("webview_ua_at", String(Date.now()));
        }
    } catch (e) { /* 다음에 다시 */ }
}
(function () {
    const ext = DefaultExtension.prototype;
    for (const name of ["getHeaders", "headers"]) {
        const fn = ext[name];
        if (typeof fn !== "function") continue;
        ext[name] = function () { return uaFix(fn.apply(this, arguments)); };
    }
    for (const name of ["getPopular", "getLatestUpdates"]) {
        const fn = ext[name];
        if (typeof fn !== "function") continue;
        ext[name] = async function (page) {
            if (Number(page) === 1) { try { await webUaLearn(); } catch (e) { /* 목록은 그대로 */ } }
            return fn.apply(this, arguments);
        };
    }
})();

// ---------- 실사용 속도 기록 (2026-12-01) ----------
// 목록·작품·재생(웹툰은 그림)이 3초를 넘기면 단계별 시간 한 줄을 진단 서버로 보냄(화면엔 아무것도 안 바뀜).
// 사이트·주소 목록(저장소)·웹뷰·그 밖 서버별 요청 수·합계·가장 긴 한 번·실패 코드만(주소의 ? 뒤·작품 제목·검색어는 안 보냄).
// 같은 단계는 2분에 한 번. 망가요미는 부를 때마다 확장을 새로 띄우므로 한 번 부를 때의 요청만 모임.
(function (P) {
    const URL = "https://wc812c4af1e.k8293d9725b.workers.dev", S = mangayomiSources[0];
    const KEY = "naverwebtoon";
    const G = globalThis, LOG = (G.__perf = G.__perf || { on: 0, reqs: [] });
    const host = (u) => (/^https?:\/\/([^/?#:]+)/i.exec(String(u || "")) || [])[1]?.toLowerCase().replace(/^www\./, "") || "";
    const fam = (h) => h.replace(/\d+/g, "").split(".").slice(-2).join(".");
    if (!G.__perfPatched && typeof Client === "function") {
        G.__perfPatched = 1;
        for (const m of ["get", "post", "head"]) {
            const f = Client.prototype[m];
            if (typeof f !== "function") continue;
            Client.prototype[m] = async function (u) {
                const h = host(u), t = Date.now();
                if (!LOG.on || h === host(URL)) return f.apply(this, arguments);
                try {
                    const r = await f.apply(this, arguments);
                    LOG.reqs.push({ h, ms: Date.now() - t, c: Number(r && r.statusCode) || 0 });
                    return r;
                } catch (e) { LOG.reqs.push({ h, ms: Date.now() - t, c: -1 }); throw e; }
            };
        }
        if (typeof evaluateJavascriptViaWebview === "function") {
            const w = evaluateJavascriptViaWebview;
            G.evaluateJavascriptViaWebview = async function () {
                const t = Date.now();
                try { return await w.apply(this, arguments); } finally { if (LOG.on) LOG.reqs.push({ h: "웹뷰", ms: Date.now() - t, c: 0 }); }
            };
        }
    }
    const sec = (ms) => (ms / 1000).toFixed(1) + "s";
    function line(base, total, ok, page) {
        const b = fam(host(base)), g = {};
        for (const r of LOG.reqs) {
            const k = r.h === "웹뷰" ? "웹뷰" : r.h && fam(r.h) === b ? "사이트" : /githubusercontent|github\.com/.test(r.h) ? "저장소" : r.h;
            const x = (g[k] = g[k] || { n: 0, ms: 0, max: 0, bad: {} });
            x.n++; x.ms += r.ms; x.max = Math.max(x.max, r.ms);
            if (r.c !== 200 && r.c !== 0) x.bad[r.c === -1 ? "실패" : r.c] = (x.bad[r.c === -1 ? "실패" : r.c] || 0) + 1;
        }
        const parts = Object.entries(g).sort((a, c) => c[1].ms - a[1].ms).slice(0, 6).map(([k, x]) =>
            k + " " + x.n + "회 " + sec(x.ms) + (x.n > 1 ? "(최대 " + sec(x.max) + ")" : "") +
            (Object.keys(x.bad).length ? " [" + Object.entries(x.bad).map(([c, n]) => c + "×" + n).join(",") + "]" : ""));
        const sum = Object.values(g).reduce((a, x) => a + x.ms, 0);
        return "총 " + sec(total) + (ok ? "" : " (오류)") + (page ? " · 쪽" + page : "") + " · " + (parts.join(" · ") || "요청 없음") +
            " · 요청 밖 " + sec(Math.max(0, total - sum));
    }
    const stages = [["getPopular", "목록"], ["getLatestUpdates", "최신"], ["search", "검색"], ["getDetail", "작품"], ["getVideoList", "재생"], ["getPageList", "그림"]];
    for (const [name, stage] of stages) {
        const f = P[name];
        if (typeof f !== "function") continue;
        P[name] = async function (...a) {
            if (LOG.on) return f.apply(this, a); // 안쪽에서 다시 부른 것은 바깥 한 번으로만 잼
            LOG.on = 1; LOG.reqs = [];
            const t0 = Date.now(); let ok = true;
            try { return await f.apply(this, a); }
            catch (e) { ok = false; throw e; }
            finally {
                LOG.on = 0;
                const total = Date.now() - t0;
                if (total >= 3000 && KEY) {
                    try {
                        const sp = new SharedPreferences(), now = Date.now();
                        let last = {}; try { last = JSON.parse(sp.getString("perf_last", "{}")) || {}; } catch (_) {}
                        if (now - (last[stage] || 0) > 120000) {
                            last[stage] = now; sp.setString("perf_last", JSON.stringify(last));
                            let base = S.baseUrl; try { base = String((typeof this.getBaseUrl === "function" && (await this.getBaseUrl())) || base); } catch (_) {}
                            const pg = name === "getPopular" || name === "getLatestUpdates" || name === "search" ? Number(name === "search" ? a[1] : a[0]) || 0 : 0;
                            const m = line(base, total, ok, pg);
                            await Promise.race([new Client().post(URL + "/d", { "Content-Type": "application/json" }, { k: KEY, v: S.version, a: "mg", s: "속도·" + stage, m }), new Promise((r) => setTimeout(r, 1500))]);
                        }
                    } catch (_) { /* 기록 못 해도 동작엔 영향 없음 */ }
                }
            }
        };
    }
})(DefaultExtension.prototype);

// ---------- 진단 기록·대신 받아 오기 (2026-11-30) ----------
// 오류가 나면 짧은 진단 한 줄(단계·오류 글, 주소의 ? 뒤는 지움)을 보냄 — 같은 오류는 10분에 한 번, 최대 1.5초.
// 인기 1쪽을 열 때(10분에 한 번) 개발자가 맡긴 "이 주소 받아 와"가 있으면 이 확장 사이트 주소만 받아 올림(쿠키·개인 정보 없음).
(function (P) {
    const DIAG_URL = "https://wc812c4af1e.k8293d9725b.workers.dev", DIAG_KEY = "naverwebtoon", S = mangayomiSources[0], TO = { to: 1 };
    const race = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(() => r(TO), ms))]);
    const sp = () => { try { return new SharedPreferences(); } catch (_) { return null; } };
    const gs = (k, d) => { try { const v = sp()?.getString("diag_" + k, d); return v == null ? d : String(v); } catch (_) { return d; } };
    const ss = (k, v) => { try { sp()?.setString("diag_" + k, String(v)); } catch (_) {} };
    const clean = (s) => String(s || "").replace(/\?[^\s\]\)"'<>]*/g, "?…").replace(/[A-Za-z0-9_\-]{48,}/g, "…").slice(0, 600);
    const host = (u) => (/^https?:\/\/([^/?#:]+)/i.exec(String(u || "")) || [])[1]?.toLowerCase().replace(/^www\./, "") || "";
    const fam = (h) => h.replace(/\d+/g, "").split(".").slice(-2).join(".");
    const seen = {};
    async function base(self) {
        try { if (typeof self.getBaseUrl === "function") return String(await self.getBaseUrl()); } catch (_) {}
        try { if (self.baseUrl) return String(self.baseUrl); } catch (_) {}
        return S.baseUrl;
    }
    const cl = (self) => { try { return self.client || new Client(); } catch (_) { return new Client(); } };
    async function send(self, stage, e) {
        try {
            const m = clean(e && e.message ? e.message : e), id = stage + "|" + m.slice(0, 80), now = Date.now();
            let last = {}; try { last = JSON.parse(gs("last", "{}")); } catch (_) {}
            if (now - (seen[id] || last[id] || 0) < 600000) return;
            seen[id] = now; last[id] = now;
            for (const k of Object.keys(last)) if (now - last[k] > 600000) delete last[k];
            ss("last", JSON.stringify(last));
            await race(new Client().post(DIAG_URL + "/d", { "Content-Type": "application/json" }, { k: DIAG_KEY, v: S.version, a: "mg", s: stage, m }), 1500);
        } catch (_) {}
    }
    async function tasks(self, listP, t0) {
        try {
            // 망가요미는 목록을 40초까지만 기다림 → 목록이 이미 20초 넘게 걸렸으면 받아 오기는 다음 기회로(맡긴 일은 서버에 그대로 남음)
            if (Date.now() - t0 > 20000) return;
            const r = await race(listP, 1500);
            if (r === TO || Number(r.statusCode) !== 200) return;
            const list = (JSON.parse(r.body).tasks || []).slice(0, 1), b = host(await base(self));
            for (const t of list) {
                const h = host(t.url);
                if (!h || !(h === b || fam(h) === fam(b))) continue;
                const t0 = Date.now(); let out;
                try {
                    let base0 = {}; try { if (typeof self.getHeaders === "function") base0 = self.getHeaders(t.url) || {}; } catch (_) { base0 = {}; }
                    const hd = { ...base0, ...(t.h || {}) };
                    const x = await race(cl(self).get(t.url, hd), 6000);
                    if (x === TO) out = { e: "6초 시간 초과" };
                    else {
                        const keep = {};
                        for (const [k, v] of Object.entries(x.headers || {})) if (!/cookie|authorization/i.test(k)) keep[k] = String(v).slice(0, 300);
                        out = { s: Number(x.statusCode), u: String(x.request?.url || t.url), h: keep, b: String(x.body || "").slice(0, 800000) };
                    }
                } catch (e) { out = { e: String(e && e.message || e).slice(0, 300) }; }
                out.ms = Date.now() - t0; out.a = "mg";
                await race(new Client().post(DIAG_URL + "/r/" + t.id + "?k=" + DIAG_KEY, { "Content-Type": "application/json" }, out), 4000);
            }
        } catch (_) {}
    }
    for (const [name, stage] of [["getPopular", "목록"], ["getLatestUpdates", "최신"], ["search", "검색"], ["getDetail", "작품"], ["getVideoList", "재생"]]) {
        const f = P[name];
        if (typeof f !== "function") continue;
        P[name] = async function (...a) {
            let listP = null; const t0 = Date.now();
            if (name === "getPopular" && Number(a[0]) === 1 && Date.now() - Number(gs("t_at", "0")) > 600000) {
                ss("t_at", Date.now());
                try { listP = new Client().get(DIAG_URL + "/t?k=" + DIAG_KEY, {}); } catch (_) {}
            }
            try {
                const r = await f.apply(this, a);
                if (listP) await tasks(this, listP, t0);
                return r;
            } catch (e) {
                await send(this, stage, e);
                if (listP) await tasks(this, listP, t0);
                throw e;
            }
        };
    }
})(DefaultExtension.prototype);
