// 零依赖 Node.js 本地服务：
// 1) 静态文件托管
// 2) /api/datasets —— 实时加载高德通勤矩阵、真实房源租金快照、POI 小区库与 UGC 众包校准数据
// 3) /api/amap/test | /api/amap/geocode | /api/amap/transit —— 高德 Web 服务 API 安全代理与本地地标兜底
// 4) /api/rent/submit —— 合规 UGC 真实租金上报与离群校验入库
// 5) /api/llm —— 大模型 API 代理

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { STATIONS } from './js/metro-data.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// 加载 .env 配置
function loadEnvFile() {
  const envPath = path.join(__dirname, '.env');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const eq = t.indexOf('=');
    if (eq === -1) continue;
    const k = t.slice(0, eq).trim();
    const v = t.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    if (k && !process.env[k]) process.env[k] = v;
  }
}
loadEnvFile();

const PORT = Number(process.env.PORT) || 3080;
const DATA_DIR = path.join(__dirname, 'data');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

// 上海常见企业园区/写字楼地标兜底库（未配置高德 Key 时也可体验精准公司地址接驳）
const SHANGHAI_LANDMARKS = [
  { name: '米哈游（光启园）', aliases: ['米哈游', 'mihoyo', '光启园'], lat: 31.1742, lng: 121.4102 },
  { name: '字节跳动（新江湾城广场）', aliases: ['字节', '字节跳动', '抖音', '尚浦'], lat: 31.3264, lng: 121.5098 },
  { name: '拼多多（金虹桥国际中心）', aliases: ['拼多多', 'pdd', '金虹桥'], lat: 31.2098, lng: 121.4046 },
  { name: '小红书（马当路/新天地）', aliases: ['小红书', '复兴soho'], lat: 31.2179, lng: 121.4748 },
  { name: '携程总部（凌空 SOHO）', aliases: ['携程', '凌空soho', '临空'], lat: 31.2216, lng: 121.3519 },
  { name: '哔哩哔哩（杨浦国正中心）', aliases: ['b站', '哔哩哔哩', 'bilibili', '国正中心'], lat: 31.3048, lng: 121.5194 },
  { name: '美团上海总部（杨浦滨江）', aliases: ['美团', '杨浦滨江'], lat: 31.2625, lng: 121.5292 },
  { name: '蚂蚁集团（前滩中心）', aliases: ['蚂蚁', '支付宝', '前滩太古里', '前滩中心'], lat: 31.1508, lng: 121.4781 },
  { name: '微软上海研发园（张江）', aliases: ['微软', '张江微软'], lat: 31.2089, lng: 121.6012 },
  { name: '中芯国际 / 华虹（张江）', aliases: ['中芯国际', '华虹', '张江芯片'], lat: 31.2030, lng: 121.6138 },
  { name: '静安嘉里中心', aliases: ['嘉里中心', '静安嘉里'], lat: 31.2248, lng: 121.4496 },
  { name: '陆家嘴国金中心 IFC', aliases: ['国金中心', 'ifc', '上海中心', '环球金融中心'], lat: 31.2361, lng: 121.5015 },
  { name: '腾讯滨江 / 西岸智塔', aliases: ['西岸', '西岸智塔', '徐汇滨江', '腾讯西岸'], lat: 31.1782, lng: 121.4586 },
  { name: '华为上海研究所（金桥）', aliases: ['华为', '金桥华为', '上研所'], lat: 31.2452, lng: 121.6054 },
  { name: '商汤科技（漕河泾）', aliases: ['商汤', '莉莉丝', '鹰角', '漕河泾腾讯'], lat: 31.1682, lng: 121.3948 },
  { name: '兴业太古汇（南京西路）', aliases: ['太古汇', '兴业太古汇', '恒隆广场'], lat: 31.2291, lng: 121.4608 },
  { name: '创智天地（五角场）', aliases: ['创智天地', '大创智'], lat: 31.3036, lng: 121.5122 },
  { name: '环宇城 MAX（真如）', aliases: ['环宇城', '真如山姆'], lat: 31.2518, lng: 121.4064 },
  { name: '龙湖虹桥天街', aliases: ['虹桥天街', '虹桥商务区'], lat: 31.1922, lng: 121.3168 },
  { name: '日月光中心（打浦桥）', aliases: ['日月光', '田子坊'], lat: 31.2066, lng: 121.4694 },
];

const liveTransitCache = new Map();

function readJsonSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function sendJson(res, status, payload) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1024 * 1024) reject(new Error('Payload too large'));
    });
    req.on('end', () => resolve(raw));
    req.on('error', reject);
  });
}

function haversineKm(lat1, lng1, lat2, lng2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

function findNearestStation(lat, lng) {
  let best = STATIONS[0];
  let bestKm = Infinity;
  for (const s of STATIONS) {
    const d = haversineKm(lat, lng, s.lat, s.lng);
    if (d < bestKm) {
      bestKm = d;
      best = s;
    }
  }
  const walkingMeters = Math.round(bestKm * 1250); // 城市道路折线系数 ~1.25
  // 距离 <= 1.2km 按步行估算（75m/分），更远按共享单车接驳估算（210m/分 + 2分取还车）
  const accessMinutes =
    walkingMeters <= 1200
      ? Math.max(2, Math.round(walkingMeters / 75))
      : Math.max(5, Math.round(walkingMeters / 210) + 2);
  const accessMode = walkingMeters <= 1200 ? '步行' : '骑行接驳';
  return {
    stationId: best.id,
    stationName: best.name,
    distanceKm: Number(bestKm.toFixed(2)),
    walkingMeters,
    accessMinutes,
    accessMode,
  };
}

function resolveAmapKey(bodyKey) {
  const k = (bodyKey || '').trim();
  if (k) return { key: k, source: 'client' };
  if (process.env.AMAP_KEY) return { key: process.env.AMAP_KEY.trim(), source: 'env' };
  return { key: '', source: 'none' };
}

async function handleAmapGeocode(query, apiKey) {
  const trimmed = String(query || '').trim();
  if (!trimmed) throw new Error('请输入写字楼、园区或地址名称');

  const { key } = resolveAmapKey(apiKey);
  if (key) {
    // 优先使用高德输入提示（对写字楼、公司园区名命中率最高）
    const tipsParams = new URLSearchParams({
      key,
      keywords: trimmed,
      city: '021',
      citylimit: 'true',
      datatype: 'poi',
    });
    const tipResp = await fetch(`https://restapi.amap.com/v3/assistant/inputtips?${tipsParams.toString()}`);
    const tipData = await tipResp.json();

    if (tipData.status === '1' && Array.isArray(tipData.tips)) {
      const hit = tipData.tips.find((t) => typeof t.location === 'string' && t.location.includes(','));
      if (hit) {
        const [lng, lat] = hit.location.split(',').map(Number);
        const nearest = findNearestStation(lat, lng);
        return {
          name: hit.name,
          address: typeof hit.address === 'string' ? hit.address : hit.district || '上海市',
          lat,
          lng,
          source: 'amap',
          nearest,
        };
      }
    }

    // 兜底高德地理编码接口
    const geoParams = new URLSearchParams({ key, address: trimmed, city: '上海' });
    const geoResp = await fetch(`https://restapi.amap.com/v3/geocode/geo?${geoParams.toString()}`);
    const geoData = await geoResp.json();
    if (geoData.status === '1' && geoData.geocodes?.length > 0) {
      const g = geoData.geocodes[0];
      const [lng, lat] = g.location.split(',').map(Number);
      const nearest = findNearestStation(lat, lng);
      return {
        name: trimmed,
        address: g.formatted_address || trimmed,
        lat,
        lng,
        source: 'amap',
        nearest,
      };
    }

    if (tipData.status !== '1') {
      throw new Error(`高德接口返回异常：${tipData.info || '请检查是否为「Web服务」类型 Key'}`);
    }
  }

  // 未配置高德 Key 或未命中时，回退上海热门写字楼/企业园区地标库
  const lower = trimmed.toLowerCase();
  const lm = SHANGHAI_LANDMARKS.find(
    (item) =>
      item.name.toLowerCase().includes(lower) ||
      item.aliases.some((a) => lower.includes(a.toLowerCase()) || a.toLowerCase().includes(lower))
  );
  if (lm) {
    return {
      name: lm.name,
      address: '上海热门企业地标库（配置高德 Key 可解析任意门牌号）',
      lat: lm.lat,
      lng: lm.lng,
      source: 'landmark-fallback',
      nearest: findNearestStation(lm.lat, lm.lng),
    };
  }

  // 尝试匹配地铁站名
  const stMatch = STATIONS.find((s) => trimmed.includes(s.id) || trimmed.includes(s.name));
  if (stMatch) {
    return {
      name: `${stMatch.name}地铁站`,
      address: `上海市${stMatch.district}区`,
      lat: stMatch.lat,
      lng: stMatch.lng,
      source: 'station-match',
      nearest: {
        stationId: stMatch.id,
        stationName: stMatch.name,
        distanceKm: 0,
        walkingMeters: 200,
        accessMinutes: 3,
        accessMode: '步行',
      },
    };
  }

  throw new Error(
    key
      ? `未在上海找到「${trimmed}」，请尝试更具体的写字楼或路名`
      : `本地地标库暂未收录「${trimmed}」；在右上角「数据与引擎」中填入高德 Web 服务 Key 即可解析全上海任意地址`
  );
}

async function handleAmapTransit({ origin, destination, apiKey, time = '08:30' }) {
  const { key } = resolveAmapKey(apiKey);
  if (!key) throw new Error('未配置高德 Web 服务 Key');

  const cacheKey = `${origin}__${destination}__${time}`;
  if (liveTransitCache.has(cacheKey)) {
    return { ...liveTransitCache.get(cacheKey), cached: true };
  }

  const params = new URLSearchParams({
    key,
    origin,
    destination,
    city: '021',
    cityd: '021',
    strategy: '0',
    time,
    extensions: 'base',
  });
  const resp = await fetch(`https://restapi.amap.com/v3/direction/transit/integrated?${params.toString()}`);
  const data = await resp.json();
  if (data.status !== '1') {
    throw new Error(`高德路径规划失败：${data.info}`);
  }
  const best = [...(data?.route?.transits || [])].sort((a, b) => Number(a.duration) - Number(b.duration))[0];
  if (!best) throw new Error('未规划出可用公共交通路线');

  const lines = [];
  for (const seg of best.segments || []) {
    for (const bl of seg?.bus?.buslines || []) {
      const m = String(bl?.name || '').match(/地铁(\d+)号线|(\d+)号线/);
      const ln = m ? m[1] || m[2] : null;
      if (ln && lines[lines.length - 1] !== ln) lines.push(ln);
    }
  }

  const result = {
    minutes: Math.max(8, Math.round(Number(best.duration) / 60)),
    walkingMeters: Number(best.walking_distance) || 0,
    fare: Math.round(Number(best.cost) || 4),
    linesUsed: lines,
    transfers: Math.max(0, lines.length - 1),
    summary: lines.length === 0 ? '高德公交直达' : lines.length === 1 ? `${lines[0]}号线直达` : lines.map((l) => `${l}号线`).join(' → '),
    source: 'amap-live',
  };
  liveTransitCache.set(cacheKey, result);
  return result;
}

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
  const urlPath = urlObj.pathname;

  // 1. 聚合实时数据集接口（高德矩阵 + 房源清洗快照 + UGC 校准 + POI 小区 + 官方公租房/保租房）
  if (req.method === 'GET' && urlPath === '/api/datasets') {
    const amapMatrix = readJsonSafe(path.join(DATA_DIR, 'amap-transit-matrix.json'));
    const rentSnapshot = readJsonSafe(path.join(DATA_DIR, 'real-rent-snapshot.json'));
    const ugcReports = readJsonSafe(path.join(DATA_DIR, 'ugc-rent-reports.json')) || { reports: [] };
    const poiCommunities = readJsonSafe(path.join(DATA_DIR, 'amap-poi-communities.json'));
    const publicHousing = readJsonSafe(path.join(DATA_DIR, 'public-housing-by-station.json'));

    return sendJson(res, 200, {
      serverHasAmapKey: Boolean(process.env.AMAP_KEY),
      amapMatrix,
      rentSnapshot,
      ugcReports,
      poiCommunities,
      publicHousing,
    });
  }

  // 2. 高德 Key 连通性测试
  if (req.method === 'POST' && urlPath === '/api/amap/test') {
    try {
      const body = JSON.parse((await readBody(req)) || '{}');
      const { key, source } = resolveAmapKey(body.apiKey);
      if (!key) {
        return sendJson(res, 400, { ok: false, message: '未检测到高德 Key，请先输入或配置 .env 中的 AMAP_KEY' });
      }
      const r = await fetch(`https://restapi.amap.com/v3/geocode/geo?${new URLSearchParams({ key, address: '上海人民广场', city: '上海' })}`);
      const d = await r.json();
      if (d.status === '1') {
        return sendJson(res, 200, {
          ok: true,
          keySource: source,
          message: `高德 Web 服务连通正常（来源：${source === 'env' ? '.env 环境变量' : '当前表单配置'}）`,
        });
      }
      return sendJson(res, 400, {
        ok: false,
        message: `高德返回错误 [${d.infocode}] ${d.info}（请确认创建的是「Web服务」类型 Key）`,
      });
    } catch (err) {
      return sendJson(res, 500, { ok: false, message: err.message });
    }
  }

  // 3. 高德精准地址解析 + 最近地铁接驳计算
  if (req.method === 'POST' && urlPath === '/api/amap/geocode') {
    try {
      const body = JSON.parse((await readBody(req)) || '{}');
      const result = await handleAmapGeocode(body.query, body.apiKey);
      return sendJson(res, 200, { ok: true, data: result });
    } catch (err) {
      return sendJson(res, 400, { ok: false, message: err.message });
    }
  }

  // 4. 高德实时早高峰公交地铁路径规划
  if (req.method === 'POST' && urlPath === '/api/amap/transit') {
    try {
      const body = JSON.parse((await readBody(req)) || '{}');
      const result = await handleAmapTransit(body);
      return sendJson(res, 200, { ok: true, data: result });
    } catch (err) {
      return sendJson(res, 400, { ok: false, message: err.message });
    }
  }

  // 5. UGC 真实租金众包回流校准接口
  if (req.method === 'POST' && urlPath === '/api/rent/submit') {
    try {
      const body = JSON.parse((await readBody(req)) || '{}');
      const stationId = String(body.stationId || '').trim();
      const quality = ['economy', 'standard', 'quality', 'twoBed'].includes(body.quality) ? body.quality : 'standard';
      const monthlyRent = Math.round(Number(body.monthlyRent));

      if (!STATIONS.some((s) => s.id === stationId)) {
        return sendJson(res, 400, { ok: false, message: '无效的地铁站名' });
      }
      if (!Number.isFinite(monthlyRent) || monthlyRent < 1600 || monthlyRent > 28000) {
        return sendJson(res, 400, { ok: false, message: '月租金额超出合理校准范围（¥1,600–¥28,000）' });
      }

      fs.mkdirSync(DATA_DIR, { recursive: true });
      const ugcPath = path.join(DATA_DIR, 'ugc-rent-reports.json');
      const store = readJsonSafe(ugcPath) || { updatedAt: '', reports: [] };
      store.reports.push({
        stationId,
        quality,
        monthlyRent,
        submittedAt: new Date().toISOString().slice(0, 10),
      });
      store.updatedAt = new Date().toISOString();
      fs.writeFileSync(ugcPath, JSON.stringify(store, null, 2), 'utf8');

      return sendJson(res, 200, {
        ok: true,
        totalReports: store.reports.length,
        stationReports: store.reports.filter((r) => r.stationId === stationId).length,
      });
    } catch (err) {
      return sendJson(res, 500, { ok: false, message: err.message });
    }
  }

  // 6. 大模型 API 本地转发端点
  if (req.method === 'POST' && urlPath === '/api/llm') {
    try {
      const { baseUrl, apiKey, model, messages, temperature = 0.3 } = JSON.parse(await readBody(req));
      if (!baseUrl || !apiKey || !model) {
        return sendJson(res, 400, { error: '缺少 baseUrl / apiKey / model' });
      }
      const endpoint = `${baseUrl.replace(/\/+$/, '')}/chat/completions`;
      const upstream = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({ model, messages, temperature }),
      });
      const data = await upstream.json();
      if (!upstream.ok) {
        return sendJson(res, upstream.status, { error: data?.error?.message || '上游 LLM 请求失败' });
      }
      return sendJson(res, 200, { content: data?.choices?.[0]?.message?.content || '' });
    } catch (err) {
      return sendJson(res, 500, { error: err.message || '代理异常' });
    }
  }

  // 7. 静态文件托管
  const safePath = path.normalize(urlPath === '/' ? '/index.html' : urlPath).replace(/^(\.\.[/\\])+/, '');
  const filePath = path.join(__dirname, safePath);

  if (!filePath.startsWith(__dirname) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('404 Not Found');
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
  fs.createReadStream(filePath).pipe(res);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`\n[折中费雷达 · Zhonghuan AI] 本地服务已启动`);
  console.log(`访问地址: http://127.0.0.1:${PORT}`);
  console.log(`高德服务端 Key: ${process.env.AMAP_KEY ? '已从 .env 加载' : '未配置（支持本地地标库与前端配置）'}\n`);
});
