// 纯静态托管兜底模块（用于 GitHub Pages 等无后端环境）
// 直接加载 ./data/*.json 中的高德 504 组实测矩阵、64 站 POI、707 保租房与 768 条行情快照，并提供本地地标定位与 UGC 持久化

import { STATIONS } from './metro-data.js';

const LOCAL_UGC_KEY = 'zhonghuan_ai_local_ugc_v1';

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
  { name: '上海张江药谷大厦', aliases: ['张江药谷', '药谷大厦', '浦东软件园'], lat: 31.2055, lng: 121.6001 },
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
  const walkingMeters = Math.round(bestKm * 1250);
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

export function getLocalUgcReports() {
  try {
    const raw = localStorage.getItem(LOCAL_UGC_KEY);
    if (!raw) return { reports: [] };
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed?.reports) ? parsed : { reports: [] };
  } catch {
    return { reports: [] };
  }
}

export function saveLocalUgcReport({ stationId, quality, monthlyRent }) {
  const store = getLocalUgcReports();
  store.reports.push({
    stationId,
    quality,
    monthlyRent: Math.round(Number(monthlyRent)),
    submittedAt: new Date().toISOString().slice(0, 10),
  });
  localStorage.setItem(LOCAL_UGC_KEY, JSON.stringify(store));
  return {
    ok: true,
    totalReports: store.reports.length,
    stationReports: store.reports.filter((r) => r.stationId === stationId).length,
  };
}

async function fetchJsonOptional(relPath) {
  try {
    const r = await fetch(relPath);
    if (!r.ok) return null;
    return await r.json();
  } catch {
    return null;
  }
}

/**
 * 纯静态模式加载全部预计算真实数据集（适配 GitHub Pages）
 */
export async function loadStaticDatasets() {
  const [amapMatrix, rentSnapshot, poiCommunities, publicHousing] = await Promise.all([
    fetchJsonOptional('./data/amap-transit-matrix.json'),
    fetchJsonOptional('./data/real-rent-snapshot.json'),
    fetchJsonOptional('./data/amap-poi-communities.json'),
    fetchJsonOptional('./data/public-housing-by-station.json'),
  ]);

  return {
    serverHasAmapKey: false,
    amapMatrix,
    rentSnapshot,
    poiCommunities,
    publicHousing,
    ugcReports: getLocalUgcReports(),
    isStaticHost: true,
  };
}

/**
 * 纯静态模式写字楼/公司名精准定位（优先支持用户自带高德 Key 直连，默认回退上海 21 大企业地标库）
 */
export async function geocodeOfficeStatic(query, apiKey = '') {
  const trimmed = String(query || '').trim();
  if (!trimmed) throw new Error('请输入写字楼、园区或地址名称');

  // 若用户在弹窗中填写了自己的高德 Web Key，尝试前端直连高德输入提示
  if (apiKey) {
    try {
      const params = new URLSearchParams({
        key: apiKey,
        keywords: trimmed,
        city: '021',
        citylimit: 'true',
        datatype: 'poi',
      });
      const r = await fetch(`https://restapi.amap.com/v3/assistant/inputtips?${params.toString()}`);
      const d = await r.json();
      const hit = d?.status === '1' && d.tips?.find((t) => typeof t.location === 'string' && t.location.includes(','));
      if (hit) {
        const [lng, lat] = hit.location.split(',').map(Number);
        return {
          name: hit.name,
          address: typeof hit.address === 'string' ? hit.address : hit.district || '上海市',
          lat,
          lng,
          source: 'amap',
          nearest: findNearestStation(lat, lng),
        };
      }
    } catch {
      // 跨域或网络受限时静默回退本地地标库
    }
  }

  const lower = trimmed.toLowerCase();
  const lm = SHANGHAI_LANDMARKS.find(
    (item) =>
      item.name.toLowerCase().includes(lower) ||
      item.aliases.some((a) => lower.includes(a.toLowerCase()) || a.toLowerCase().includes(lower))
  );
  if (lm) {
    return {
      name: lm.name,
      address: '上海热门企业地标库',
      lat: lm.lat,
      lng: lm.lng,
      source: 'landmark-fallback',
      nearest: findNearestStation(lm.lat, lm.lng),
    };
  }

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

  throw new Error(`地标库暂未收录「${trimmed}」，可尝试输入附近地铁站名或大厂园区名（如米哈游、字节、静安嘉里）`);
}
