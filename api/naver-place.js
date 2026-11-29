function decodeUnicode(str) {
  return String(str || "")
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, g) => String.fromCharCode(parseInt(g, 16)))
    .replace(/\\"/g, '"')
    .replace(/\\\//g, "/");
}

function getMeta(html, prop) {
  const re = new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]+content=["']([^"']*)["']`, "i");
  const m = html.match(re);
  if (m) return m[1];
  const re2 = new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+(?:property|name)=["']${prop}["']`, "i");
  const m2 = html.match(re2);
  return m2 ? m2[1] : "";
}

function mapNaverCategory(rawCat, text) {
  const src = `${rawCat || ""} ${text || ""}`.toLowerCase();
  const mapped = [];
  if (/회|수산|초밥|스시|오마카세|참치|해물|생선|조개|대게|일식|이자카야|요리주점|오뎅|사시미/.test(src)) {
    mapped.push("해산물/회");
  }
  if (/주점|이자카야|호프|포차|바\b|펍|와인|사케|막걸리/.test(src)) {
    mapped.push("이자카야/술집");
  }
  if (/양고기|양갈비|양꼬치|징기스칸/.test(src)) {
    mapped.push("양고기");
  }
  if (/고기|구이|갈비|삼겹|한우|소고기|돼지|곱창|대창|막창|스테이크|육류|정육|보쌈|족발/.test(src)) {
    mapped.push("돼지/소고기");
  }
  if (/중식|중국|마라|훠궈|딤섬|짜장|짬뽕/.test(src)) {
    mapped.push("중식");
  }
  if (/매운|불닭|낙지|쭈꾸미|닭발|떡볶이/.test(src)) {
    mapped.push("매운 요리");
  }
  if (!mapped.length && /한식|국밥|백반|찌개|전골|국수|한정식|냉면/.test(src)) {
    mapped.push("한식/안주");
  }
  return [...new Set(mapped)];
}

module.exports = async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(200).end();

  const rawUrl = (req.query && req.query.url) || "";
  if (!/^https?:\/\/(naver\.me|m\.place\.naver\.com|place\.naver\.com|map\.naver\.com)/i.test(rawUrl)) {
    return res.status(400).json({ ok: false, error: "올바른 네이버 지도 링크가 아닙니다." });
  }

  try {
    const ua = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
    let resp = await fetch(rawUrl, { redirect: "follow", headers: { "User-Agent": ua } });
    let finalUrl = resp.url || rawUrl;
    let html = await resp.text();

    // PC map.naver.com URL인 경우 m.place.naver.com/place/{id}/home 으로 재조회
    const placeIdMatch = finalUrl.match(/\/(?:place|restaurant|cafe|bar)\/(\d+)/) || html.match(/\/(?:place|restaurant|cafe|bar)\/(\d+)/);
    if (placeIdMatch && !finalUrl.includes("m.place.naver.com")) {
      const mUrl = `https://m.place.naver.com/place/${placeIdMatch[1]}/home`;
      const resp2 = await fetch(mUrl, { redirect: "follow", headers: { "User-Agent": ua } });
      if (resp2.ok) {
        finalUrl = resp2.url || mUrl;
        html = await resp2.text();
      }
    }

    const ogTitle = decodeUnicode(getMeta(html, "og:title")).replace(/\s*:\s*네이버.*$/, "").trim();
    const ogDesc = decodeUnicode(getMeta(html, "og:description")).trim();
    const ogUrl = decodeUnicode(getMeta(html, "og:url")).trim() || finalUrl;

    const nameMatch = html.match(/"PlaceDetailBase:[^"]+":\{[^}]*?"name":"([^"]+)"/) || html.match(/"name":"([^"]+)"/);
    const catMatch = html.match(/"category":"([^"]+)"/);
    const addrMatch = html.match(/"roadAddress":"([^"]+)"/) || html.match(/"address":"([^"]+)"/);

    const name = decodeUnicode((nameMatch && nameMatch[1]) || ogTitle);
    const rawCategory = decodeUnicode((catMatch && catMatch[1]) || "");
    const roadAddress = decodeUnicode((addrMatch && addrMatch[1]) || "");

    const menuMatches = [...html.matchAll(/"Menu:[^"]+":\{[^}]*?"name":"([^"]+)"/g)]
      .map(m => decodeUnicode(m[1]))
      .filter(Boolean)
      .slice(0, 4);

    const mappedCategories = mapNaverCategory(rawCategory, `${name} ${menuMatches.join(" ")}`);
    const categories = mappedCategories.length ? mappedCategories : (rawCategory ? [rawCategory] : ["기타"]);

    const memoParts = [];
    if (rawCategory) memoParts.push(rawCategory);
    if (menuMatches.length) memoParts.push(`대표메뉴: ${menuMatches.slice(0, 3).join(", ")}`);
    if (ogDesc) memoParts.push(ogDesc);

    return res.status(200).json({
      ok: true,
      name,
      rawCategory,
      categories,
      address: roadAddress,
      menus: menuMatches,
      description: ogDesc,
      memo: memoParts.join(" · "),
      url: rawUrl,
      placeUrl: ogUrl
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message || "조회 실패" });
  }
};
