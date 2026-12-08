#!/usr/bin/env node
/**
 * 高德地图 Web 服务 API 早高峰通勤矩阵与周边住宅 POI 拉取脚本（零第三方依赖）
 *
 * 使用前提：
 *   1. 在高德开放平台 (https://lbs.amap.com/) 创建「Web服务」类型 Key
 *   2. 复制 .env.example 为 .env 并填入 AMAP_KEY=你的Key，或通过环境变量传入
 *
 * 使用示例：
 *   node scripts/fetch-amap-matrix.mjs --dry-run                 # 预估配额，不发请求
 *   node scripts/fetch-amap-matrix.mjs --mode=cbd                # 64站 × 8大CBD（约504次请求，免费额度轻松覆盖）
 *   node scripts/fetch-amap-matrix.mjs --mode=cbd --fetch-poi    # 同步拉取各站1.2km真实住宅小区POI
 *   node scripts/fetch-amap-matrix.mjs --mode=full               # 全量 64×64 矩阵（支持断点续传）
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { STATIONS, EIGHT_CBDS } from '../js/metro-data.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

function loadEnvFile() {
  const envPath = path.join(ROOT, '.env');
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const k = trimmed.slice(0, eq).trim();
    const v = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    if (k && !process.env[k]) process.env[k] = v;
  }
}

function getNextMondayStr() {
  const d = new Date();
  const day = d.getDay();
  const delta = day === 0 ? 1 : 8 - day;
  d.setDate(d.getDate() + delta);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function parseArgs(argv) {
  const opts = {
    mode: 'cbd', // cbd | full
    dryRun: false,
    fetchPoi: false,
    qps: 3,
    time: '08:30',
    date: getNextMondayStr(),
    output: path.join(ROOT, 'data', 'amap-transit-matrix.json'),
    poiOutput: path.join(ROOT, 'data', 'amap-poi-communities.json'),
  };
  for (const arg of argv) {
    if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--fetch-poi') opts.fetchPoi = true;
    else if (arg.startsWith('--mode=')) opts.mode = arg.split('=')[1];
    else if (arg.startsWith('--qps=')) opts.qps = Math.max(1, Number(arg.split('=')[1]) || 3);
    else if (arg.startsWith('--time=')) opts.time = arg.split('=')[1];
    else if (arg.startsWith('--date=')) opts.date = arg.split('=')[1];
  }
  return opts;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function extractMetroLines(transit) {
  const lines = [];
  const segs = transit?.segments || [];
  for (const seg of segs) {
    const buslines = seg?.bus?.buslines || [];
    for (const bl of buslines) {
      const name = String(bl?.name || '');
      const m = name.match(/地铁(\d+)号线|(\d+)号线/);
      const lineId = m ? m[1] || m[2] : null;
      if (lineId && lines[lines.length - 1] !== lineId) {
        lines.push(lineId);
      }
    }
  }
  return lines;
}

async function fetchTransitPair(key, originSt, destSt, date, time, attempt = 1) {
  const params = new URLSearchParams({
    key,
    origin: `${originSt.lng.toFixed(6)},${originSt.lat.toFixed(6)}`,
    destination: `${destSt.lng.toFixed(6)},${destSt.lat.toFixed(6)}`,
    city: '021',
    cityd: '021',
    strategy: '0', // 最快捷模式
    date,
    time,
    extensions: 'base',
  });

  const url = `https://restapi.amap.com/v3/direction/transit/integrated?${params.toString()}`;
  const resp = await fetch(url);
  const data = await resp.json();

  if (data.status !== '1') {
    if (String(data.info || '').includes('CUQPS') && attempt <= 4) {
      await sleep(700 * attempt);
      return fetchTransitPair(key, originSt, destSt, date, time, attempt + 1);
    }
    throw new Error(`高德接口错误 [${data.infocode}] ${data.info}`);
  }

  const transits = data?.route?.transits || [];
  if (transits.length === 0) return null;

  // 选耗时最短的一条方案
  const best = [...transits].sort((a, b) => Number(a.duration) - Number(b.duration))[0];
  const durationSec = Number(best.duration) || 0;
  const walkingMeters = Number(best.walking_distance) || 0;
  const fare = Math.round(Number(best.cost) || 4);
  const linesUsed = extractMetroLines(best);
  const transfers = Math.max(0, linesUsed.length - 1);
  const summary =
    linesUsed.length === 0
      ? '高德公交/步行直达'
      : linesUsed.length === 1
      ? `${linesUsed[0]}号线直达`
      : linesUsed.map((l) => `${l}号线`).join(' → ');

  return {
    minutes: Math.max(8, Math.round(durationSec / 60)),
    walkingMeters,
    transfers,
    fare,
    linesUsed,
    summary,
    source: 'amap',
    fetchedAt: new Date().toISOString().slice(0, 10),
  };
}

async function fetchPoiForStation(key, st) {
  const params = new URLSearchParams({
    key,
    location: `${st.lng.toFixed(6)},${st.lat.toFixed(6)}`,
    types: '120300', // 住宅小区
    radius: '1200',
    sortrule: 'weight',
    offset: '6',
    page: '1',
  });
  const url = `https://restapi.amap.com/v3/place/around?${params.toString()}`;
  const resp = await fetch(url);
  const data = await resp.json();
  if (data.status !== '1') return [];
  return (data.pois || []).map((p) => p.name).filter(Boolean).slice(0, 4);
}

async function main() {
  loadEnvFile();
  const opts = parseArgs(process.argv.slice(2));
  const key = process.env.AMAP_KEY || '';

  const targets = opts.mode === 'full' ? STATIONS.map((s) => s.id) : EIGHT_CBDS;
  const stationMap = new Map(STATIONS.map((s) => [s.id, s]));

  // 加载已有断点数据
  let store = {
    meta: {
      city: '上海 (021)',
      rushDate: opts.date,
      rushTime: opts.time,
      mode: opts.mode,
      updatedAt: new Date().toISOString(),
      totalPairs: 0,
    },
    routes: {},
  };
  if (fs.existsSync(opts.output)) {
    try {
      const existing = JSON.parse(fs.readFileSync(opts.output, 'utf8'));
      if (existing?.routes) store = existing;
    } catch {
      // 忽略损坏旧文件
    }
  }

  const queue = [];
  for (const origin of STATIONS) {
    for (const destId of targets) {
      if (origin.id === destId) continue;
      const pairKey = `${origin.id}__${destId}`;
      if (!store.routes[pairKey]) {
        queue.push([origin, stationMap.get(destId), pairKey]);
      }
    }
  }

  console.log(`\n[高德早高峰通勤矩阵拉取计划]`);
  console.log(`  模式: ${opts.mode} | 基准早高峰: ${opts.date} ${opts.time} | QPS上限: ${opts.qps}`);
  console.log(`  已缓存条数: ${Object.keys(store.routes).length} | 待拉取条数: ${queue.length}`);
  console.log(`  预计耗时: 约 ${Math.ceil(queue.length / opts.qps)} 秒`);

  if (opts.dryRun) {
    console.log(`  [--dry-run] 预演结束，未消耗任何 API 配额。\n`);
    return;
  }

  if (!key) {
    console.error(`\n[ERROR] 未检测到 AMAP_KEY。请先复制 .env.example 为 .env 并填入你的高德「Web服务」Key。\n`);
    process.exit(1);
  }

  fs.mkdirSync(path.dirname(opts.output), { recursive: true });
  const intervalMs = Math.ceil(1000 / opts.qps) + 30;
  let completed = 0;

  for (const [origin, dest, pairKey] of queue) {
    try {
      const res = await fetchTransitPair(key, origin, dest, opts.date, opts.time);
      if (res) {
        store.routes[pairKey] = res;
        completed++;
      }
    } catch (err) {
      console.error(`  [跳过] ${pairKey}: ${err.message}`);
    }

    if (completed > 0 && completed % 10 === 0) {
      store.meta.updatedAt = new Date().toISOString();
      store.meta.totalPairs = Object.keys(store.routes).length;
      fs.writeFileSync(opts.output, JSON.stringify(store, null, 2), 'utf8');
      process.stdout.write(`\r  进度: ${completed} / ${queue.length} (累计已保存 ${store.meta.totalPairs} 条)`);
    }
    await sleep(intervalMs);
  }

  store.meta.updatedAt = new Date().toISOString();
  store.meta.totalPairs = Object.keys(store.routes).length;
  fs.writeFileSync(opts.output, JSON.stringify(store, null, 2), 'utf8');
  console.log(`\n  通勤矩阵已落盘: ${opts.output}（共 ${store.meta.totalPairs} 条高德实测路径）`);

  if (opts.fetchPoi) {
    console.log(`\n[拉取各站 1.2km 真实住宅小区 POI]`);
    const poiOut = { updatedAt: new Date().toISOString(), stations: {} };
    for (const st of STATIONS) {
      try {
        const names = await fetchPoiForStation(key, st);
        if (names.length > 0) poiOut.stations[st.id] = names;
      } catch (err) {
        console.error(`  [POI 跳过] ${st.id}: ${err.message}`);
      }
      await sleep(intervalMs);
    }
    fs.writeFileSync(opts.poiOutput, JSON.stringify(poiOut, null, 2), 'utf8');
    console.log(`  住宅小区 POI 已落盘: ${opts.poiOutput}\n`);
  }
}

main();
