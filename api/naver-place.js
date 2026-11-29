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
  if (/회|수산|초밥|스시|오마카세|참치|해물|생선|조개|대게|게요리|크랩|랍스터|새우|일식|이자카야|요리주점|오뎅|사시미/.test(src)) {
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

// 네이버 플레이스 페이지의 Apollo 캐시에서 "PlaceMenuItem:ID" 항목을 순서대로 추출
function extractMenuItems(html) {
  const items = [];
  const seen = new Set();
  const pos = [];
  const marker = /"(?:__ref":")?PlaceMenuItem:/g;
  let m;
  while ((m = marker.exec(html))) pos.push(m.index);
  for (let i = 0; i < pos.length; i++) {
    const seg = html.slice(pos[i], pos[i + 1] || pos[i] + 3000);
    // 실제 항목 정의만 (__ref 참조·관련링크 제외)
    if (!/PlaceMenuItem:[^"]+":\{"__typename":"PlaceMenuItem"/.test(seg)) continue;
    const nameM = seg.match(/"name":"((?:[^"\\]|\\.)*)"/);
    if (!nameM) continue;
    const name = decodeUnicode(nameM[1]).trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    const priceM = seg.match(/"displayText":"((?:[^"\\]|\\.)*)"/);
    items.push({ name, price: priceM ? decodeUnicode(priceM[1]).trim() : "" });
  }
  return items;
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

    // PC map.naver.com URL 또는 앱 공유(pinId=) 링크인 경우 m.place.naver.com/place/{id}/home 으로 재조회
    const placeIdMatch = finalUrl.match(/(?:\/(?:place|restaurant|cafe|bar)\/|pinId=)(\d+)/) || html.match(/(?:\/(?:place|restaurant|cafe|bar)\/|pinId=)(\d+)/);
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

    const menuItems = extractMenuItems(html);

    // 메뉴가 아닌 안내문구·이용요금 항목은 요약에서 제외
    const NOISE_MENU = /(습니다|합니다|됩니다|입니다|해주세요|품절|문의|확인|콜키지|노쇼|예약금|최소주문|포장|배달|취식|개별결제|주차|대관료)/;
    const realMenus = menuItems.filter(it => it.name.length <= 22 && !NOISE_MENU.test(it.name) && !/[.?!]$/.test(it.name));
    const menuPool = realMenus.length ? realMenus : menuItems;
    const menuMatches = menuPool.map(it => it.name).slice(0, 4);
    const meaningfulMenus = menuPool.filter(it => !/세트\d*$/i.test(it.name));
    const displayMenus = (meaningfulMenus.length ? meaningfulMenus : menuPool).slice(0, 3).map(it => it.name);

    // 가격대 추출 (예: 2~4만 원대) — "59,000~135,000원" 같은 범위 표기는 양끝 모두 반영
    const prices = [];
    menuPool.forEach(it => {
      const raw = String(it.price || "").replace(/,/g, "");
      if (!raw || /변동|무료|문의/.test(raw)) return;
      (raw.match(/\d{4,6}/g) || []).forEach(x => {
        const v = parseInt(x, 10);
        if (v >= 8000 && v <= 500000) prices.push(v);
      });
    });
    let priceRangeText = "";
    if (prices.length) {
      const minMan = Math.floor(Math.min(...prices) / 10000) || 1;
      const maxMan = Math.ceil(Math.max(...prices) / 10000);
      priceRangeText = minMan === maxMan ? `${minMan}만 원대` : `${minMan}~${maxMan}만 원대`;
    }

    const convMatch = html.match(/"conveniences":\[([^\]]*)\]/);
    const allConv = convMatch
      ? [...convMatch[1].matchAll(/"([^"]+)"/g)].map(m => decodeUnicode(m[1]))
      : [];

    // 1) 공간/룸/단체 안내
    const hasRoom = allConv.some(c => /룸|대관/.test(c));
    const hasGroup = allConv.some(c => /단체/.test(c));
    const hasReserv = allConv.some(c => /예약/.test(c));
    let spaceText = "";
    if (hasRoom) spaceText = "룸 보유(15인 가능 여부 확인 필요)";
    else if (hasGroup) spaceText = `단체석${hasReserv ? "·예약" : ""} 가능(단독 룸 확인 필요)`;
    else spaceText = `${hasReserv ? "예약 가능 · " : ""}단체·룸 여부 확인 필요`;

    // 2) 대표 메뉴 + 가격대
    let menuSummary = "";
    if (displayMenus.length && priceRangeText) {
      menuSummary = `${displayMenus.join("·")} 등 ${priceRangeText}`;
    } else if (displayMenus.length) {
      menuSummary = displayMenus.join("·");
    } else if (priceRangeText) {
      menuSummary = `메뉴 ${priceRangeText}`;
    }

    // 3) 주차 / 한 줄 특징
    const extraParts = [];
    const parkingConv = allConv.find(c => /주차|발렛/.test(c));
    if (parkingConv) extraParts.push(parkingConv);
    const microMatch = html.match(/"microReviews":\["([^"]+)"/);
    if (microMatch) {
      const micro = decodeUnicode(microMatch[1]).trim();
      if (micro && !extraParts.includes(micro)) extraParts.push(micro);
    }

    const mappedCategories = mapNaverCategory(rawCategory, `${name} ${menuMatches.join(" ")}`);
    const categories = mappedCategories.length ? mappedCategories : (rawCategory ? [rawCategory] : ["기타"]);

    const memoParts = [spaceText, menuSummary, ...extraParts].filter(Boolean);

    return res.status(200).json({
      ok: true,
      name,
      rawCategory,
      categories,
      address: roadAddress,
      menus: menuMatches,
      menuItems: menuItems.slice(0, 4),
      menuText: menuSummary,
      description: ogDesc,
      memo: memoParts.join(" · "),
      url: rawUrl,
      placeUrl: ogUrl ? ogUrl.replace(/\/home(\?.*)?$/, "/location") : ""
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message || "조회 실패" });
  }
};
