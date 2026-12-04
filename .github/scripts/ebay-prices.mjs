// 위시 항목(data.json의 wish:true)을 eBay Browse API로 검색해 최저가를 prices.json에 하루 1건씩 기록
import fs from 'node:fs';

const { EBAY_CLIENT_ID: ID, EBAY_CLIENT_SECRET: SECRET } = process.env;
if (!ID || !SECRET) { console.error('EBAY_CLIENT_ID / EBAY_CLIENT_SECRET 시크릿이 없습니다.'); process.exit(1); }

const TODAY = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10); // KST 날짜
const CD_CATEGORY = '176984';            // eBay: Music > CDs
const INCLUDE_SHIPPING = true;           // false면 물품가만 비교
const BAD = /\b(lp|vinyl|cassette|tape|mp3|digital|box ?set lot|lot of)\b/i;

const norm = s => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const clean = s => String(s || '').replace(/\s*[\(\[][^\)\]]*[\)\]]/g, '').trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function getToken() {
  const r = await fetch('https://api.ebay.com/identity/v1/oauth2/token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: 'Basic ' + Buffer.from(`${ID}:${SECRET}`).toString('base64'),
    },
    body: 'grant_type=client_credentials&scope=' + encodeURIComponent('https://api.ebay.com/oauth/api_scope'),
  });
  if (!r.ok) throw new Error('eBay 토큰 발급 실패 ' + r.status + ' ' + (await r.text()));
  return (await r.json()).access_token;
}

async function lowest(token, album, artist) {
  const q = `${clean(artist)} ${clean(album)}`.trim();
  const url = 'https://api.ebay.com/buy/browse/v1/item_summary/search?' + new URLSearchParams({
    q, category_ids: CD_CATEGORY, limit: '50', sort: 'price',
    filter: 'buyingOptions:{FIXED_PRICE},deliveryCountry:KR,priceCurrency:USD',
  });
  const r = await fetch(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      'X-EBAY-C-MARKETPLACE-ID': 'EBAY_US',
      'X-EBAY-C-ENDUSERCTX': 'contextualLocation=country%3DKR',
    },
  });
  if (!r.ok) throw new Error(`검색 실패 ${r.status} (${q})`);
  const items = (await r.json()).itemSummaries || [];
  const key = norm(clean(album));
  let best = null;
  for (const it of items) {
    if (BAD.test(it.title || '')) continue;
    if (key.length >= 3 && !norm(it.title).includes(key)) continue;   // 엉뚱한 매물 제외
    if (it.price?.currency !== 'USD') continue;
    const ship = INCLUDE_SHIPPING ? parseFloat(it.shippingOptions?.[0]?.shippingCost?.value || 0) : 0;
    const p = Math.round((parseFloat(it.price.value) + ship) * 100) / 100;
    if (!best || p < best.p) best = { p, url: it.itemWebUrl, title: it.title };
  }
  return best;
}

const data = JSON.parse(fs.readFileSync('data.json', 'utf8'));
const wishes = (data.cds || []).filter(c => c.wish);
let db = { items: {} };
try { db = JSON.parse(fs.readFileSync('prices.json', 'utf8')); db.items ||= {}; } catch {}

// 더 이상 위시가 아닌 항목은 정리
const ids = new Set(wishes.map(c => c.id));
for (const k of Object.keys(db.items)) if (!ids.has(k)) delete db.items[k];

if (wishes.length) {
  const token = await getToken();
  for (const cd of wishes) {
    try {
      const best = await lowest(token, cd.title, cd.artist);
      const e = (db.items[cd.id] ||= { history: [] });
      if (best) {
        const row = { d: TODAY, p: best.p, url: best.url, title: best.title };
        const i = e.history.findIndex(h => h.d === TODAY);
        if (i >= 0) e.history[i] = row; else e.history.push(row);
        console.log(`✔ ${cd.artist} - ${cd.title}: $${best.p}`);
      } else console.log(`– ${cd.artist} - ${cd.title}: 매물 없음`);
    } catch (err) { console.error(`✘ ${cd.title}: ${err.message}`); }
    await sleep(400);
  }
}
db.updatedAt = new Date().toISOString();
fs.writeFileSync('prices.json', JSON.stringify(db, null, 1));
