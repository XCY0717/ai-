#!/usr/bin/env node
/**
 * 真实房源租金清洗、离群值过滤与地铁站聚合脚本
 *
 * 使用方式：
 *   node scripts/build-rent-dataset.mjs --input data/sample-listings.csv
 *   node scripts/build-rent-dataset.mjs --input your_listings.json --radius 1.5
 *
 * 核心流程：
 *   1. 支持读取 CSV 或 JSON 格式房源明细（可对接链家/贝壳/自如/长租公寓导出的公开房源表）
 *   2. 按站名提示或 1.5km 经纬度最近邻（Haversine）归属到上海 64 个核心地铁站
 *   3. 自动根据户型、电梯与房龄映射到 4 大品质档位（economy / standard / quality / twoBed）
 *   4. 使用物理合理边界 + Tukey IQR（四分位距）自动剔除虚假引流低价与异常豪宅离群值
 *   5. 输出带样本量、P25/中位数/P75 分布与数据来源的标准化 data/real-rent-snapshot.json
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { STATIONS } from '../js/metro-data.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

function parseArgs(argv) {
  const opts = {
    input: path.join(ROOT, 'data', 'sample-listings.csv'),
    output: path.join(ROOT, 'data', 'real-rent-snapshot.json'),
    radiusKm: 1.8,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--input' && argv[i + 1]) opts.input = path.resolve(ROOT, argv[++i]);
    else if (arg === '--output' && argv[i + 1]) opts.output = path.resolve(ROOT, argv[++i]);
    else if (arg === '--radius' && argv[i + 1]) opts.radiusKm = Number(argv[++i]) || 1.8;
  }
  return opts;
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

function parseCsvLine(line) {
  const out = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === ',' && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function loadRawRecords(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
  if (filePath.endsWith('.json')) {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : parsed.records || [];
  }
  const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const headers = parseCsvLine(lines[0]);
  return lines.slice(1).map((line) => {
    const cols = parseCsvLine(line);
    const obj = {};
    headers.forEach((h, idx) => {
      obj[h] = cols[idx] ?? '';
    });
    return obj;
  });
}

const STATION_BY_ID = new Map(STATIONS.map((s) => [s.id, s]));
const STATION_BY_NAME = new Map(STATIONS.map((s) => [s.name, s]));

function matchStation(record, radiusKm) {
  const hint = (record.station_hint || record.station || '').trim();
  if (hint) {
    if (STATION_BY_ID.has(hint)) return STATION_BY_ID.get(hint);
    if (STATION_BY_NAME.has(hint)) return STATION_BY_NAME.get(hint);
    const fuzzy = STATIONS.find((s) => hint.includes(s.id) || hint.includes(s.name));
    if (fuzzy) return fuzzy;
  }

  const lat = Number(record.lat);
  const lng = Number(record.lng);
  if (Number.isFinite(lat) && Number.isFinite(lng) && lat > 30 && lng > 120) {
    let best = null;
    let bestDist = Infinity;
    for (const s of STATIONS) {
      const d = haversineKm(lat, lng, s.lat, s.lng);
      if (d < bestDist) {
        bestDist = d;
        best = s;
      }
    }
    if (best && bestDist <= radiusKm) return best;
  }
  return null;
}

function classifyTier(record) {
  const layout = String(record.layout || '');
  const title = String(record.title || '');
  const hasElevator = String(record.has_elevator).toLowerCase() === 'true' || record.has_elevator === '1';
  const buildYear = Number(record.build_year) || 2002;

  if (/2室|两室|两居|2居|两房/.test(layout) || /两居|两室/.test(title)) {
    return 'twoBed';
  }
  if (hasElevator && (buildYear >= 2012 || /次新|品质|公寓/.test(title))) {
    return 'quality';
  }
  if (!hasElevator && (buildYear <= 1998 || /1室0厅|简装|经济|老房/.test(layout + title))) {
    return 'economy';
  }
  return 'standard';
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return Math.round(sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo));
}

function cleanOutliers(values) {
  // 1. 物理合理边界（剔除引流假房源 < 1600 元/月 或 极端豪宅 > 28000 元/月）
  const plausible = values.filter((v) => v >= 1600 && v <= 28000).sort((a, b) => a - b);
  if (plausible.length < 4) return plausible;
  // 2. Tukey IQR 离群值过滤
  const q1 = percentile(plausible, 0.25);
  const q3 = percentile(plausible, 0.75);
  const iqr = Math.max(400, q3 - q1);
  const low = q1 - 1.5 * iqr;
  const high = q3 + 1.5 * iqr;
  return plausible.filter((v) => v >= low && v <= high);
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(opts.input)) {
    console.error(`[ERROR] 找不到输入文件: ${opts.input}`);
    process.exit(1);
  }

  const records = loadRawRecords(opts.input);
  const buckets = new Map(); // stationId -> { tiers: { economy: [], ... }, sources: Set, dates: [] }
  let matchedCount = 0;
  let droppedOutliers = 0;
  const globalSources = new Set();

  for (const rec of records) {
    const rent = Number(rec.monthly_rent ?? rec.rent);
    if (!Number.isFinite(rent)) continue;
    if (rent < 1600 || rent > 28000) {
      droppedOutliers++;
      continue;
    }

    const st = matchStation(rec, opts.radiusKm);
    if (!st) continue;
    matchedCount++;

    const tier = classifyTier(rec);
    if (!buckets.has(st.id)) {
      buckets.set(st.id, {
        tiers: { economy: [], standard: [], quality: [], twoBed: [] },
        sources: new Set(),
        latestDate: '',
      });
    }
    const b = buckets.get(st.id);
    b.tiers[tier].push(rent);
    const src = (rec.source || '房源导入').trim();
    b.sources.add(src);
    globalSources.add(src);
    if (rec.listed_date && rec.listed_date > b.latestDate) {
      b.latestDate = rec.listed_date;
    }
  }

  const stationsOut = {};
  let validSamplesTotal = 0;

  for (const [stId, b] of buckets.entries()) {
    const rentOut = {};
    const ranges = {};
    let stSamples = 0;

    for (const tierKey of ['economy', 'standard', 'quality', 'twoBed']) {
      const rawArr = b.tiers[tierKey];
      const cleaned = cleanOutliers(rawArr);
      droppedOutliers += rawArr.length - cleaned.length;
      if (cleaned.length > 0) {
        const med = percentile(cleaned, 0.5);
        rentOut[tierKey] = Math.round(med / 50) * 50;
        ranges[tierKey] = {
          p25: percentile(cleaned, 0.25),
          median: med,
          p75: percentile(cleaned, 0.75),
          n: cleaned.length,
        };
        stSamples += cleaned.length;
      }
    }

    if (stSamples > 0) {
      validSamplesTotal += stSamples;
      stationsOut[stId] = {
        rent: rentOut,
        ranges,
        sampleCount: stSamples,
        sources: [...b.sources],
        latestDate: b.latestDate || new Date().toISOString().slice(0, 10),
      };
    }
  }

  const snapshot = {
    meta: {
      generatedAt: new Date().toISOString(),
      inputFile: path.basename(opts.input),
      totalRawRecords: records.length,
      validSamples: validSamplesTotal,
      droppedOutliers,
      coveredStations: Object.keys(stationsOut).length,
      sources: [...globalSources],
    },
    stations: stationsOut,
  };

  fs.mkdirSync(path.dirname(opts.output), { recursive: true });
  fs.writeFileSync(opts.output, JSON.stringify(snapshot, null, 2), 'utf8');

  console.log(`\n[房源租金清洗完成]`);
  console.log(`  输入文件: ${opts.input}`);
  console.log(`  原始记录: ${records.length} 条 | 有效入库: ${validSamplesTotal} 条 | 剔除异常离群: ${droppedOutliers} 条`);
  console.log(`  覆盖站点: ${Object.keys(stationsOut).length} / ${STATIONS.length} 站`);
  console.log(`  输出快照: ${opts.output}\n`);
}

main();
