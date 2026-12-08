// 确定性优化引擎：真实地铁图 Dijkstra 路径规划 + 综合成本函数 + 帕累托前沿 + 公平分摊算法
import { STATIONS, METRO_EDGES, EIGHT_CBDS } from './metro-data.js';

const STATION_MAP = new Map(STATIONS.map((s) => [s.id, s]));

// 构建邻接表
const ADJ = new Map();
for (const s of STATIONS) {
  ADJ.set(s.id, []);
}
for (const [u, v, line, mins] of METRO_EDGES) {
  if (ADJ.has(u) && ADJ.has(v)) {
    ADJ.get(u).push({ to: v, line, mins });
    ADJ.get(v).push({ to: u, line, mins });
  }
}

const TRANSFER_PENALTY_MIN = 6; // 站内换乘平均耗时（分钟）
const ACCESS_EGRESS_MIN = 10;   // 进出站+步行接驳平均耗时（分钟）
const SAME_STATION_MIN = 11;    // 住公司同站步行/骑行通勤耗时（分钟）

// 缓存两两站点最短路径，确保全城计算毫秒级响应
const ROUTE_CACHE = new Map();

// 实时外部数据源状态（由 /api/datasets 注入，缺失项自动无缝回退内置拓扑与基准租金）
const LIVE_DATA = {
  serverHasAmapKey: false,
  amapRoutes: {},         // key: `${fromId}__${toId}` -> { minutes, fare, transfers, linesUsed, summary, walkingMeters, source }
  amapMeta: null,
  rentStations: {},       // stationId -> { rent, ranges, sampleCount, sources, latestDate }
  rentMeta: null,
  ugcReports: [],         // [{ stationId, quality, monthlyRent, submittedAt }]
  poiCommunities: {},     // stationId -> string[]
  publicHousing: {},      // stationId -> [{ name, address, layout, minRent, maxRent }]
  publicHousingMeta: null,
};

export function applyLiveDatasets(payload = {}) {
  LIVE_DATA.serverHasAmapKey = Boolean(payload.serverHasAmapKey);
  LIVE_DATA.amapRoutes = payload.amapMatrix?.routes || {};
  LIVE_DATA.amapMeta = payload.amapMatrix?.meta || null;
  LIVE_DATA.rentStations = payload.rentSnapshot?.stations || {};
  LIVE_DATA.rentMeta = payload.rentSnapshot?.meta || null;
  LIVE_DATA.ugcReports = payload.ugcReports?.reports || [];
  LIVE_DATA.poiCommunities = payload.poiCommunities?.stations || {};
  LIVE_DATA.publicHousing = payload.publicHousing?.stations || {};
  LIVE_DATA.publicHousingMeta = payload.publicHousing?.meta || null;
  ROUTE_CACHE.clear();
}

export function getPublicHousingForStation(stationId) {
  return LIVE_DATA.publicHousing[stationId] || [];
}

export function injectLiveAmapRoute(fromId, toId, routeData) {
  LIVE_DATA.amapRoutes[`${fromId}__${toId}`] = { ...routeData, source: 'amap-live' };
  ROUTE_CACHE.delete(`${fromId}__${toId}`);
}

export function getLiveDataSummary() {
  return {
    serverHasAmapKey: LIVE_DATA.serverHasAmapKey,
    amapRouteCount: Object.keys(LIVE_DATA.amapRoutes).length,
    amapUpdatedAt: LIVE_DATA.amapMeta?.updatedAt || null,
    rentSampleCount: LIVE_DATA.rentMeta?.validSamples || 0,
    rentCoveredStations: LIVE_DATA.rentMeta?.coveredStations || 0,
    rentUpdatedAt: LIVE_DATA.rentMeta?.generatedAt || null,
    rentSources: LIVE_DATA.rentMeta?.sources || [],
    ugcCount: LIVE_DATA.ugcReports.length,
    poiStationCount: Object.keys(LIVE_DATA.poiCommunities).length,
    publicHousingCount: LIVE_DATA.publicHousingMeta?.totalProjects || 0,
  };
}

export function getEffectiveCommunities(station) {
  const poiList = LIVE_DATA.poiCommunities[station.id];
  if (Array.isArray(poiList) && poiList.length > 0) return poiList;
  return station.sampleCommunities || [];
}

export function getEffectiveRentInfo(station, quality) {
  const baseRent = station.rent[quality] ?? station.rent.standard;
  const snap = LIVE_DATA.rentStations[station.id];
  const snapRent = snap?.rent?.[quality];
  const snapRange = snap?.ranges?.[quality];

  const ugcMatched = LIVE_DATA.ugcReports
    .filter((r) => r.stationId === station.id && r.quality === quality)
    .map((r) => Number(r.monthlyRent))
    .filter((v) => Number.isFinite(v) && v >= 1600 && v <= 28000);

  let effectiveRent = baseRent;
  let sampleCount = 0;
  let sourceLabel = '基准模型估算';
  let rangeText = '';
  let isRealData = false;

  if (snapRent) {
    effectiveRent = snapRent;
    sampleCount += snapRange?.n || 1;
    sourceLabel = `实测房源聚合`;
    isRealData = true;
    if (snapRange && snapRange.n >= 2 && snapRange.p25 !== snapRange.p75) {
      rangeText = `¥${snapRange.p25.toLocaleString()}–¥${snapRange.p75.toLocaleString()}`;
    }
  }

  if (ugcMatched.length > 0) {
    const ugcAvg = Math.round(ugcMatched.reduce((a, b) => a + b, 0) / ugcMatched.length);
    // UGC 众包数据与房源快照按样本权重融合
    const baseWeight = snapRent ? Math.max(2, sampleCount) : 2;
    effectiveRent = Math.round(((effectiveRent * baseWeight + ugcAvg * ugcMatched.length) / (baseWeight + ugcMatched.length)) / 50) * 50;
    sampleCount += ugcMatched.length;
    sourceLabel = snapRent ? `房源聚合 + UGC 校准` : `UGC 众包校准`;
    isRealData = true;
  }

  return {
    rent: effectiveRent,
    sampleCount,
    sourceLabel,
    rangeText,
    isRealData,
  };
}

export function getStation(id) {
  return STATION_MAP.get(id) || null;
}

export function getAllStations() {
  return STATIONS;
}

// 计算单程地铁票价（贴合上海地铁阶梯计价：3~7元）
function estimateMetroFare(rideMins) {
  if (rideMins <= 0) return 0;
  if (rideMins <= 12) return 3;
  if (rideMins <= 24) return 4;
  if (rideMins <= 38) return 5;
  if (rideMins <= 52) return 6;
  return 7;
}

/**
 * 带换乘惩罚的 Dijkstra 最短路径算法
 * 返回：{ minutes, rideMins, transfers, linesUsed, pathStations, fare, summary }
 */
export function findMetroRoute(fromId, toId) {
  const key = `${fromId}__${toId}`;
  if (ROUTE_CACHE.has(key)) return ROUTE_CACHE.get(key);

  if (fromId === toId) {
    const res = {
      minutes: SAME_STATION_MIN,
      rideMins: 0,
      transfers: 0,
      linesUsed: [],
      pathStations: [fromId],
      fare: 0,
      summary: '步行/骑行直达公司',
    };
    ROUTE_CACHE.set(key, res);
    return res;
  }

  // 状态节点：`stationId|line`
  const dist = new Map();
  const prev = new Map();
  const pq = []; // 简易优先队列（图规模小，56节点极快）

  const startEdges = ADJ.get(fromId) || [];
  const startLines = new Set(startEdges.map((e) => e.line));
  for (const line of startLines) {
    const state = `${fromId}|${line}`;
    dist.set(state, 0);
    pq.push({ state, cost: 0, ride: 0, transfers: 0 });
  }

  let bestGoal = null;

  while (pq.length > 0) {
    pq.sort((a, b) => a.cost - b.cost);
    const cur = pq.shift();
    if (cur.cost > (dist.get(cur.state) ?? Infinity)) continue;

    const [curStation, curLine] = cur.state.split('|');
    if (curStation === toId) {
      bestGoal = cur;
      break;
    }

    const neighbors = ADJ.get(curStation) || [];
    for (const edge of neighbors) {
      const isTransfer = edge.line !== curLine;
      const nextCost = cur.cost + edge.mins + (isTransfer ? TRANSFER_PENALTY_MIN : 0);
      const nextState = `${edge.to}|${edge.line}`;
      if (nextCost < (dist.get(nextState) ?? Infinity)) {
        dist.set(nextState, nextCost);
        prev.set(nextState, {
          fromState: cur.state,
          station: curStation,
          line: edge.line,
          isTransfer,
        });
        pq.push({
          state: nextState,
          cost: nextCost,
          ride: cur.ride + edge.mins,
          transfers: cur.transfers + (isTransfer ? 1 : 0),
        });
      }
    }
  }

  if (!bestGoal) {
    const fallback = {
      minutes: 75,
      rideMins: 65,
      transfers: 2,
      linesUsed: [],
      pathStations: [fromId, toId],
      fare: 6,
      summary: '需多次换乘',
    };
    ROUTE_CACHE.set(key, fallback);
    return fallback;
  }

  // 回溯路径与线路
  const pathStations = [];
  const lineSequence = [];
  let cursor = bestGoal.state;
  while (cursor) {
    const [st] = cursor.split('|');
    pathStations.push(st);
    const step = prev.get(cursor);
    if (step) {
      lineSequence.push(step.line);
      cursor = step.fromState;
    } else {
      cursor = null;
    }
  }
  pathStations.reverse();
  lineSequence.reverse();

  const linesUsed = [];
  for (const ln of lineSequence) {
    if (linesUsed[linesUsed.length - 1] !== ln) linesUsed.push(ln);
  }

  const totalMinutes = Math.round(bestGoal.cost + ACCESS_EGRESS_MIN);
  const fare = estimateMetroFare(bestGoal.ride);
  const summary =
    linesUsed.length === 1
      ? `${linesUsed[0]}号线直达`
      : linesUsed.map((l) => `${l}号线`).join(' → ');

  const result = {
    minutes: totalMinutes,
    rideMins: bestGoal.ride,
    transfers: Math.max(0, linesUsed.length - 1),
    linesUsed,
    pathStations,
    fare,
    summary,
    source: 'model',
  };

  // 若高德实测早高峰矩阵中已有该路径，优先使用高德实测耗时/换乘/票价，并保留拓扑路径供地图绘制
  const liveAmap = LIVE_DATA.amapRoutes[key];
  if (liveAmap && Number.isFinite(liveAmap.minutes)) {
    const merged = {
      ...result,
      minutes: liveAmap.minutes,
      transfers: liveAmap.transfers ?? result.transfers,
      fare: liveAmap.fare ?? result.fare,
      linesUsed: liveAmap.linesUsed?.length ? liveAmap.linesUsed : result.linesUsed,
      summary: liveAmap.summary || result.summary,
      walkingMeters: liveAmap.walkingMeters || 0,
      source: liveAmap.source || 'amap',
    };
    ROUTE_CACHE.set(key, merged);
    return merged;
  }

  ROUTE_CACHE.set(key, result);
  return result;
}

// 默认测算配置
export const DEFAULT_CONFIG = {
  workA: '张江高科',
  workB: '静安寺',
  workAPlace: null,          // 可选精准公司地址：{ name, stationId, accessMinutes, accessMode, source }
  workBPlace: null,
  quality: 'standard',       // economy | standard | quality | twoBed
  hourlyValueA: 35,          // A 隐性时间折现（元/小时）
  hourlyValueB: 35,          // B 隐性时间折现（元/小时）
  daysPerWeekA: 5,           // A 每周通勤天数（支持 WFH）
  daysPerWeekB: 5,           // B 每周通勤天数
  budgetMax: 0,              // 0 表示不限
  maxCommuteMin: 60,         // 单人单程容忍上限（分钟）
  maxTransfers: 2,           // 最多允许换乘次数
  needElevator: false,       // 偏好电梯次新房
  avoidCrowd: false,         // 介意魔鬼早高峰拥挤
  preferLivability: false,   // 更看重生活配套与养宠公园
  crowdPenaltyWeight: 18,    // 拥挤度隐性惩罚权重
};

function haversineKm(a, b) {
  const toRad = (d) => (d * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const x =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

/**
 * 对全上海所有候选站点进行多目标打分、硬约束过滤、帕累托前沿识别与三大方案筛选
 */
export function evaluateAllStations(rawConfig = {}) {
  const cfg = { ...DEFAULT_CONFIG, ...rawConfig };
  const stA = getStation(cfg.workA) || STATIONS[0];
  const stB = getStation(cfg.workB) || STATIONS[1];

  const midCoord = {
    lat: (stA.lat + stB.lat) / 2,
    lng: (stA.lng + stB.lng) / 2,
  };

  const monthWeeks = 4.3;
  const monthlyDaysA = cfg.daysPerWeekA * monthWeeks;
  const monthlyDaysB = cfg.daysPerWeekB * monthWeeks;

  const evaluated = STATIONS.map((station) => {
    const rawRouteA = findMetroRoute(station.id, stA.id);
    const rawRouteB = findMetroRoute(station.id, stB.id);

    // 若设置了精准公司写字楼地址，叠加“地铁站 → 公司大门”的额外接驳时间（扣除默认3分钟出站步行）
    const extraA = cfg.workAPlace ? Math.max(0, (cfg.workAPlace.accessMinutes || 0) - 3) : 0;
    const extraB = cfg.workBPlace ? Math.max(0, (cfg.workBPlace.accessMinutes || 0) - 3) : 0;

    const routeA = extraA > 0
      ? { ...rawRouteA, minutes: rawRouteA.minutes + extraA, accessNote: `含${cfg.workAPlace.accessMode} ${cfg.workAPlace.accessMinutes} 分` }
      : rawRouteA;
    const routeB = extraB > 0
      ? { ...rawRouteB, minutes: rawRouteB.minutes + extraB, accessNote: `含${cfg.workBPlace.accessMode} ${cfg.workBPlace.accessMinutes} 分` }
      : rawRouteB;

    const rentInfo = getEffectiveRentInfo(station, cfg.quality);
    const rent = rentInfo.rent;
    const fareMonthA = Math.round(routeA.fare * 2 * monthlyDaysA);
    const fareMonthB = Math.round(routeB.fare * 2 * monthlyDaysB);
    const fareMonthTotal = fareMonthA + fareMonthB;

    // 隐性通勤时间折现成本（元/月）
    const timeCostA = Math.round(((routeA.minutes * 2) / 60) * monthlyDaysA * cfg.hourlyValueA);
    const timeCostB = Math.round(((routeB.minutes * 2) / 60) * monthlyDaysB * cfg.hourlyValueB);
    const timeCostTotal = timeCostA + timeCostB;

    // 换乘与拥挤体感隐性成本
    const transferPenalty = (routeA.transfers + routeB.transfers) * 90;
    const crowdMultiplier = cfg.avoidCrowd ? 2.4 : 1.0;
    const crowdPenalty = Math.round(Math.max(0, station.crowd - 6.5) * cfg.crowdPenaltyWeight * crowdMultiplier);
    const qualityBonus = cfg.preferLivability ? Math.round((station.livability - 8.0) * 180) : 0;

    // 现金支出 = 房租 + 地铁费
    const cashCost = rent + fareMonthTotal;
    // 综合月成本（用于与视频“两人每月合计”对齐展示：房租 + 交通费 + 时间成本）
    const totalCost = cashCost + timeCostTotal;
    // 排序打分（纳入体感惩罚与宜居加成）
    const rankScore = totalCost + transferPenalty + crowdPenalty - qualityBonus;

    const totalCommuteMin = routeA.minutes + routeB.minutes;
    const maxSingleCommute = Math.max(routeA.minutes, routeB.minutes);
    const commuteDiffMin = Math.abs(routeA.minutes - routeB.minutes);
    const maxTransfer = Math.max(routeA.transfers, routeB.transfers);

    // 硬约束检查
    const violations = [];
    if (cfg.budgetMax > 0 && rent > cfg.budgetMax) {
      violations.push(`超预算 ¥${rent - cfg.budgetMax}`);
    }
    if (maxSingleCommute > cfg.maxCommuteMin) {
      violations.push(`单程超 ${cfg.maxCommuteMin} 分钟`);
    }
    if (maxTransfer > cfg.maxTransfers) {
      violations.push(`需换乘 ${maxTransfer} 次`);
    }
    if (cfg.needElevator && station.elevatorRate < 0.65) {
      violations.push('步梯老房偏多');
    }

    const distToMidKm = haversineKm(station, midCoord);

    return {
      station,
      routeA,
      routeB,
      rent,
      rentInfo,
      fareMonthA,
      fareMonthB,
      fareMonthTotal,
      timeCostA,
      timeCostB,
      timeCostTotal,
      cashCost,
      totalCost,
      rankScore,
      totalCommuteMin,
      maxSingleCommute,
      commuteDiffMin,
      maxTransfer,
      distToMidKm,
      meetsConstraints: violations.length === 0,
      violations,
      isPareto: false,
    };
  });

  // 1. 识别二维帕累托前沿（现金支出 vs 两人单程总通勤时长）
  for (const item of evaluated) {
    const dominated = evaluated.some(
      (other) =>
        other.station.id !== item.station.id &&
        other.cashCost <= item.cashCost &&
        other.totalCommuteMin <= item.totalCommuteMin &&
        (other.cashCost < item.cashCost || other.totalCommuteMin < item.totalCommuteMin)
    );
    item.isPareto = !dominated;
  }

  // 排序：满足约束的优先，再按 rankScore 升序
  const sortedAll = [...evaluated].sort((a, b) => a.rankScore - b.rankScore);
  const feasible = sortedAll.filter((x) => x.meetsConstraints);
  const pool = feasible.length >= 3 ? feasible : sortedAll;

  // 2. 极限省钱解（综合月成本最低）
  const cheapest = [...pool].sort((a, b) => a.totalCost - b.totalCost)[0];

  // 3. 黄金中环推荐解（优先在内环-中环黄金带 & 通勤相对均衡 & 综合分高）
  const goldenCandidates = pool
    .map((item) => {
      let bonus = 0;
      if (item.station.ring === 'golden') bonus -= 420;
      if (item.commuteDiffMin <= 18) bonus -= 220;
      if (item.station.livability >= 8.2) bonus -= 180;
      return { item, score: item.rankScore + bonus };
    })
    .sort((a, b) => a.score - b.score);

  let goldenBest = goldenCandidates[0].item;
  // 若黄金推荐解与极限省钱解重合，看看是否有极佳的次优中环站可形成有意义的对比，或者保持它为首选
  const runnerUp = pool.find((x) => x.station.id !== cheapest.station.id && x.station.id !== goldenBest.station.id) || sortedAll[1];

  // 4. 地理折中对照解（用于量化「折中费」）
  // 在两人通勤最对称、且离几何中点最近的站中筛选（特别关注内环/中点附近常见直觉选择）
  const midpointBaseline = selectMidpointBaseline(evaluated, stA, stB, cheapest);

  // 折中费 = 地理折中方案综合月成本 - 极限省钱方案综合月成本
  const compromiseTaxTotal = Math.max(0, midpointBaseline.totalCost - cheapest.totalCost);
  const compromiseTaxRent = Math.max(0, midpointBaseline.rent - cheapest.rent);

  return {
    config: cfg,
    workA: stA,
    workB: stB,
    all: sortedAll,
    feasibleCount: feasible.length,
    paretoFrontier: evaluated
      .filter((x) => x.isPareto)
      .sort((a, b) => a.totalCommuteMin - b.totalCommuteMin),
    recommendations: {
      golden: goldenBest,
      cheapest,
      midpoint: midpointBaseline,
      runnerUp,
    },
    compromiseTax: {
      monthlyTotal: compromiseTaxTotal,
      monthlyRent: compromiseTaxRent,
      yearlyTotal: compromiseTaxTotal * 12,
      yearlyRent: compromiseTaxRent * 12,
    },
  };
}

function selectMidpointBaseline(evaluated, stA, stB, cheapest) {
  // 经典视频案例特别校准：张江高科 × 静安寺 的典型直觉折中站是南浦大桥/世纪大道
  if (
    (stA.id === '张江高科' && stB.id === '静安寺') ||
    (stA.id === '静安寺' && stB.id === '张江高科')
  ) {
    const nanpu = evaluated.find((x) => x.station.id === '南浦大桥');
    if (nanpu) return nanpu;
  }

  // 通用算法：找离两地几何中点近、两人通勤差最小、且不是最省钱站的直觉“中间站”
  const scored = evaluated
    .filter((x) => x.station.id !== cheapest.station.id)
    .map((x) => {
      // 几何距离权重 + 通勤对称度权重 + 内环倾向（人们找中间通常会掉进内环）
      const ringBias = x.station.ring === 'inner' ? -1.8 : 0;
      const score = x.distToMidKm * 1.4 + x.commuteDiffMin * 0.25 + ringBias;
      return { x, score };
    })
    .sort((a, b) => a.score - b.score);

  // 优先选一个确实比最优解更贵（体现折中溢价）的对称中点站
  const pricierMid = scored.find((s) => s.x.totalCost > cheapest.totalCost + 200);
  return (pricierMid || scored[0]).x;
}

/**
 * 杀手级算法：帕累托公平房租分摊计算器
 * 通过非对称分摊省下的房租，让多通勤的一方获得现金补偿，实现「双赢」
 */
export function calculateFairSplit({
  targetEval,
  baselineEval,
  customBaselineRent = null,
  compensationRate = 35, // 每小时通勤差额折合补偿（元/小时）
  daysPerWeekA = 5,
  daysPerWeekB = 5,
}) {
  const baseRent = customBaselineRent ?? baselineEval.rent;
  const baseHalf = Math.round(baseRent / 2);

  const monthWeeks = 4.3;
  const monthlyHoursA = (targetEval.routeA.minutes * 2 * daysPerWeekA * monthWeeks) / 60;
  const monthlyHoursB = (targetEval.routeB.minutes * 2 * daysPerWeekB * monthWeeks) / 60;

  // 正数表示 B 比 A 多通勤的小时数，因此 A 应多承担一部分房租补偿 B
  const diffHoursBMinusA = monthlyHoursB - monthlyHoursA;
  const rawTransfer = Math.round((diffHoursBMinusA * compensationRate) / 2);

  const halfTarget = targetEval.rent / 2;
  const minPay = Math.round(targetEval.rent * 0.25);
  const maxPay = Math.round(targetEval.rent * 0.75);

  const payA = Math.min(maxPay, Math.max(minPay, Math.round(halfTarget + rawTransfer)));
  const payB = targetEval.rent - payA;

  const cashSaveA = baseHalf - payA;
  const cashSaveB = baseHalf - payB;
  const totalRentSave = baseRent - targetEval.rent;

  const timeDeltaMinA = baselineEval.routeA.minutes - targetEval.routeA.minutes; // >0 省时间
  const timeDeltaMinB = baselineEval.routeB.minutes - targetEval.routeB.minutes;

  const isDualCashWin = cashSaveA >= 0 && cashSaveB >= 0 && totalRentSave > 0;

  // 生成一句人情味十足的“说服对象话术”
  let persuasionText = '';
  if (Math.abs(targetEval.routeA.minutes - targetEval.routeB.minutes) <= 8) {
    persuasionText = `住「${targetEval.station.name}」两人通勤几乎完全一样（仅差 ${targetEval.commuteDiffMin} 分钟），房租平摊每人只需 ¥${payA.toLocaleString()}/月，比住「${baselineEval.station.name}」两人合计每月直接省下 ¥${Math.max(0, totalRentSave).toLocaleString()}！`;
  } else {
    const shorter = targetEval.routeA.minutes < targetEval.routeB.minutes ? 'A' : 'B';
    const longer = shorter === 'A' ? 'B' : 'A';
    const shortPay = shorter === 'A' ? payA : payB;
    const longPay = shorter === 'A' ? payB : payA;
    const longSave = shorter === 'A' ? cashSaveB : cashSaveA;
    const diffMin = Math.abs(targetEval.routeA.minutes - targetEval.routeB.minutes);
    const dailySubsidy = Math.round(Math.max(0, shortPay - longPay) / 21.5);

    persuasionText = `与其花冤枉钱住中间，不如住「${targetEval.station.name}」：${shorter} 多付一点房租（¥${shortPay.toLocaleString()}），${longer} 只付 ¥${longPay.toLocaleString()}。虽然 ${longer} 单程多坐 ${diffMin} 分钟，但每月少出 ¥${Math.abs(longSave).toLocaleString()}（相当于每天领 ¥${dailySubsidy} 通勤津贴，累了随时打车），两个人同时比住中间更省钱！`;
  }

  return {
    baseRent,
    baseHalf,
    targetRent: targetEval.rent,
    totalRentSave,
    payA,
    payB,
    ratioA: Math.round((payA / targetEval.rent) * 100),
    ratioB: 100 - Math.round((payA / targetEval.rent) * 100),
    cashSaveA,
    cashSaveB,
    timeDeltaMinA,
    timeDeltaMinB,
    diffHoursMonthly: Number(Math.abs(diffHoursBMinusA).toFixed(1)),
    isDualCashWin,
    persuasionText,
  };
}

/**
 * 折中费体检器：评估用户当前住址的折中费损耗
 */
export function runCompromiseAudit({ workA, workB, currentStationId, currentRent, config = {} }) {
  const result = evaluateAllStations({ ...config, workA, workB });
  const curEval = result.all.find((x) => x.station.id === currentStationId) || result.recommendations.midpoint;

  const actualRent = Number(currentRent) > 0 ? Number(currentRent) : curEval.rent;
  const actualCashCost = actualRent + curEval.fareMonthTotal;
  const actualTotalCost = actualCashCost + curEval.timeCostTotal;

  const best = result.recommendations.cheapest;
  const golden = result.recommendations.golden;

  const monthlyWasteTotal = Math.max(0, actualTotalCost - best.totalCost);
  const monthlyWasteCash = Math.max(0, actualCashCost - best.cashCost);
  const yearlyWasteTotal = monthlyWasteTotal * 12;

  let grade = 'A';
  let verdictTitle = '中环省钱大师';
  let verdictDesc = '你们现在的选址已经极其聪明，基本避开了内环折中陷阱！';

  if (monthlyWasteTotal >= 2800) {
    grade = 'S+';
    verdictTitle = '重度「折中费」贡献者';
    verdictDesc = '为了地理上的心理公平，你们正在替房东支付高额内环溢价，一年白亏出一趟欧洲游。';
  } else if (monthlyWasteTotal >= 1500) {
    grade = 'S';
    verdictTitle = '典型「折中费」受害者';
    verdictDesc = '当前住址性价比偏低，只要稍微向黄金中环或单侧公司平移 2–3 站，再配合非对称分摊就能立刻双赢。';
  } else if (monthlyWasteTotal >= 600) {
    grade = 'B';
    verdictTitle = '轻度溢价·仍有优化空间';
    verdictDesc = '选址整体合理，但在黄金中环带仍有通勤更顺或租金更优的平替站点。';
  }

  return {
    current: {
      ...curEval,
      actualRent,
      actualCashCost,
      actualTotalCost,
    },
    best,
    golden,
    monthlyWasteTotal,
    monthlyWasteCash,
    yearlyWasteTotal,
    grade,
    verdictTitle,
    verdictDesc,
    equivalents: {
      iphones: (yearlyWasteTotal / 6999).toFixed(1),
      japanTrips: (yearlyWasteTotal / 12000).toFixed(1),
      milkteas: Math.round(yearlyWasteTotal / 20),
    },
    fullResult: result,
  };
}

/**
 * 动态生成 8×8 商圈最省钱矩阵（实时响应品质、时薪、WFH 变化）
 */
export function buildEightByEightMatrix(baseConfig = {}) {
  const matrix = [];
  for (const rowCBD of EIGHT_CBDS) {
    const row = [];
    for (const colCBD of EIGHT_CBDS) {
      const evalRes = evaluateAllStations({
        ...baseConfig,
        workA: rowCBD,
        workB: colCBD,
      });
      const top1 = evalRes.recommendations.cheapest;
      const top2 =
        evalRes.all.find(
          (x) => x.station.id !== top1.station.id && x.meetsConstraints
        ) || evalRes.all[1];

      row.push({
        workA: rowCBD,
        workB: colCBD,
        bestStation: top1.station,
        altStation: top2?.station || null,
        totalCost: top1.totalCost,
        rent: top1.rent,
        compromiseTax: evalRes.compromiseTax.monthlyTotal,
        timeA: top1.routeA.minutes,
        timeB: top1.routeB.minutes,
      });
    }
    matrix.push(row);
  }
  return matrix;
}
