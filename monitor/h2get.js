// HTTP/2 로 한 번 더 열어 보기 (2026-12-23)
// node 의 fetch 는 HTTP/1.1 이라 머니툰(Cloudflare)이 403 으로 막아 옛 주소의 301 넘김을 못 봄. 같은 컴퓨터에서 HTTP/2 는 정상.
// → fetch 가 403 일 때만 curl --http2 로 다시. curl 이 없거나 실패하면 null (부르는 쪽은 원래 결과를 그대로 씀)
"use strict";
const { execFile } = require("child_process");

/** follow 가 false 면 넘김(301…)을 따라가지 않고 location 만 줌. 결과: { status, location, url, body(Buffer) } 또는 null */
function h2get(url, ua, follow) {
    if (!/^https:\/\//i.test(url)) return Promise.resolve(null);
    const args = ["-sS", "--http2", "--compressed", "-m", "15", "--proto", "=https", "-A", ua, "-w", "%{stderr}\n%{http_code} %{url_effective} %{redirect_url}"];
    if (follow) args.push("-L", "--max-redirs", "5");
    args.push("--", url);
    return new Promise((done) => {
        execFile("curl", args, { encoding: "buffer", maxBuffer: 20 * 1024 * 1024, timeout: 20000 }, (err, out, info) => {
            if (err) return done(null);
            const m = /^(\d{3}) (\S+) (\S*)$/.exec(String(info).split("\n").pop());
            done(m && m[1] !== "000" ? { status: Number(m[1]), url: m[2], location: m[3], body: out } : null);
        });
    });
}

module.exports = { h2get };
