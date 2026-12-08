// AI Agent 编排层：支持真实大模型 API（DeepSeek/Qwen/OpenAI 兼容）+ 零门槛本地高精度中文语义解析回退
// 核心职责：1) 自然语言需求结构化提取 2) 确定性计算结果解读 3) 社区避坑 RAG 融合 4) What-If 跳槽抗风险推演
import { STATIONS, QUALITY_TIERS } from './metro-data.js';
import { evaluateAllStations, calculateFairSplit } from './engine.js';

const STORAGE_KEY = 'zhonghuan_ai_llm_config_v1';

// 常见地名别名映射表（覆盖上海高频口语称呼）
const STATION_ALIASES = [
  ['张江高科', ['张江高科', '张江', '张江科学城', '张江药谷']],
  ['静安寺', ['静安寺', '静安']],
  ['人民广场', ['人民广场', '人广', '南京东路']],
  ['陆家嘴', ['陆家嘴', '小陆家嘴', '金融城']],
  ['徐家汇', ['徐家汇', '港汇']],
  ['漕河泾开发区', ['漕河泾开发区', '漕河泾', '田林']],
  ['虹桥火车站', ['虹桥火车站', '虹桥枢纽', '大虹桥', '虹桥机场', '虹桥']],
  ['五角场', ['五角场', '杨浦五角场', '创智天地', '复旦']],
  ['东方体育中心', ['东方体育中心', '前滩', '东体', '太古里']],
  ['世纪大道', ['世纪大道', '竹园', '潍坊']],
  ['南京西路', ['南京西路', '南西', '太古汇']],
  ['上海马戏城', ['上海马戏城', '大宁', '马戏城', '大宁久光']],
  ['上海科技馆', ['上海科技馆', '科技馆', '世纪公园', '花木']],
  ['北新泾', ['北新泾']],
  ['淞虹路', ['淞虹路', '临空', '携程']],
  ['金沙江路', ['金沙江路', '环球港', '华师大']],
  ['同济大学', ['同济大学', '同济', '四平路']],
  ['曲阳路', ['曲阳路', '曲阳']],
  ['赤峰路', ['赤峰路', '上外']],
  ['临平路', ['临平路', '瑞虹', '太阳宫']],
  ['龙阳路', ['龙阳路']],
  ['南浦大桥', ['南浦大桥', '南浦']],
  ['打浦桥', ['打浦桥', '日月光']],
  ['陕西南路', ['陕西南路', '法租界', '淮海路']],
  ['中山公园', ['中山公园']],
  ['芦恒路', ['芦恒路', '浦江镇']],
  ['中春路', ['中春路', '七宝']],
  ['九亭', ['九亭']],
  ['莘庄', ['莘庄']],
  ['真如', ['真如', '环宇城']],
  ['长风公园', ['长风公园', '长风']],
  ['御桥', ['御桥', '康桥']],
  ['云山路', ['云山路', '金桥', '碧云']],
  ['昌邑路', ['昌邑路', '洋泾']],
  ['广兰路', ['广兰路']],
  ['唐镇', ['唐镇']],
  ['南翔', ['南翔']],
];

export function getLLMConfig() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { enabled: false, baseUrl: 'https://api.deepseek.com/v1', apiKey: '', model: 'deepseek-chat' };
    return JSON.parse(raw);
  } catch {
    return { enabled: false, baseUrl: 'https://api.deepseek.com/v1', apiKey: '', model: 'deepseek-chat' };
  }
}

export function saveLLMConfig(cfg) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
}

function findStationsMentioned(text) {
  const hits = [];
  for (const [stationId, aliases] of STATION_ALIASES) {
    for (const alias of aliases) {
      const idx = text.indexOf(alias);
      if (idx !== -1) {
        hits.push({ stationId, idx, len: alias.length });
        break;
      }
    }
  }
  // 同时兜底匹配所有原始站名
  for (const st of STATIONS) {
    if (!hits.some((h) => h.stationId === st.id)) {
      const idx = text.indexOf(st.name);
      if (idx !== -1) hits.push({ stationId: st.id, idx, len: st.name.length });
    }
  }
  hits.sort((a, b) => a.idx - b.idx);
  return hits;
}

function parseChineseNum(str) {
  const map = { '零': 0, '一': 1, '二': 2, '两': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7 };
  if (map[str] !== undefined) return map[str];
  const n = Number(str);
  return Number.isNaN(n) ? null : n;
}

/**
 * 本地高精度中文自然语言解析器（零依赖、毫秒级）
 */
export function parseNaturalLanguageLocal(text, currentConfig) {
  const patches = {};
  const chips = [];
  let futureWorkSwitch = null;

  // 1. 识别“跳槽/换工作”假设推演
  const switchMatch = text.match(/(?:跳槽|换工作|明年去|未来去|可能去)[^，。,.]{0,6}?([\u4e00-\u9fa5]{2,6})/);
  let cleanTextForCurrent = text;
  if (switchMatch) {
    const swHits = findStationsMentioned(switchMatch[0]);
    if (swHits.length > 0) {
      futureWorkSwitch = swHits[0].stationId;
      chips.push({ key: 'futureSwitch', label: `抗跳槽推演：未来去${futureWorkSwitch}`, color: 'purple' });
      cleanTextForCurrent = text.replace(switchMatch[0], '');
    }
  }

  // 2. 识别 A / B 上班站点
  const stationHits = findStationsMentioned(cleanTextForCurrent);
  if (stationHits.length >= 2) {
    patches.workA = stationHits[0].stationId;
    patches.workB = stationHits[1].stationId;
    chips.push({ key: 'workA', label: `A公司：${patches.workA}`, color: 'blue' });
    chips.push({ key: 'workB', label: `B公司：${patches.workB}`, color: 'violet' });
  } else if (stationHits.length === 1) {
    if (/(对象|女友|男友|老婆|老公|她|他|室友)/.test(cleanTextForCurrent) && !/(我在|我上班)/.test(cleanTextForCurrent)) {
      patches.workB = stationHits[0].stationId;
      chips.push({ key: 'workB', label: `B公司：${patches.workB}`, color: 'violet' });
    } else {
      patches.workA = stationHits[0].stationId;
      chips.push({ key: 'workA', label: `A公司：${patches.workA}`, color: 'blue' });
    }
  }

  // 3. 识别预算
  const budgetKMatch = text.match(/(?:预算|房租|月租|不超过|以内|左右|控制在)[^\d]{0,4}(\d+(?:\.\d+)?)\s*[kK千]/);
  const budgetNumMatch = text.match(/(?:预算|房租|月租|不超过|控制在|最多)[^\d]{0,4}(\d{4,5})/);
  const budgetSuffixMatch = text.match(/(\d{4,5})\s*(?:元|块)?\s*(?:以内|以下|左右|预算)/);
  let budgetVal = null;
  if (budgetKMatch) budgetVal = Math.round(parseFloat(budgetKMatch[1]) * 1000);
  else if (budgetNumMatch) budgetVal = parseInt(budgetNumMatch[1], 10);
  else if (budgetSuffixMatch) budgetVal = parseInt(budgetSuffixMatch[1], 10);

  if (budgetVal && budgetVal >= 2000 && budgetVal <= 25000) {
    patches.budgetMax = budgetVal;
    chips.push({ key: 'budgetMax', label: `租金上限 ≤ ¥${budgetVal.toLocaleString()}`, color: 'amber' });
  }

  // 4. 识别 WFH / 居家天数
  const wfhRegex = /(我|对象|她|他|室友)?[^，。,.]{0,8}?(?:居家|在家办公|WFH|wfh|远程)[^\d一二两三四五]{0,3}([一二两三四五\d])\s*天/g;
  let m;
  while ((m = wfhRegex.exec(text)) !== null) {
    const who = m[1] || '我';
    const wfhDays = parseChineseNum(m[2]);
    if (wfhDays !== null && wfhDays >= 1 && wfhDays <= 4) {
      const commuteDays = 5 - wfhDays;
      if (who === '我') {
        patches.daysPerWeekA = commuteDays;
        chips.push({ key: 'daysPerWeekA', label: `A 每周通勤 ${commuteDays} 天 (WFH ${wfhDays}天)`, color: 'teal' });
      } else {
        patches.daysPerWeekB = commuteDays;
        chips.push({ key: 'daysPerWeekB', label: `B 每周通勤 ${commuteDays} 天 (WFH ${wfhDays}天)`, color: 'teal' });
      }
    }
  }

  // 5. 识别房源品质与户型
  if (/(两居|两室|2居|2室|两房|独立书房|合租)/.test(text)) {
    patches.quality = 'twoBed';
    chips.push({ key: 'quality', label: '户型：舒适两居室', color: 'emerald' });
  } else if (/(不要老破小|拒绝老破小|次新|电梯|新一点|品质好|精装电梯)/.test(text)) {
    patches.quality = 'quality';
    patches.needElevator = true;
    chips.push({ key: 'quality', label: '品质：次新电梯房（过滤老破小）', color: 'emerald' });
  } else if (/(越便宜越好|极致省钱|最省|老破小也行|预算紧)/.test(text)) {
    patches.quality = 'economy';
    patches.needElevator = false;
    chips.push({ key: 'quality', label: '档位：经济一居（极致省钱）', color: 'emerald' });
  } else if (/(标准|一居|一室)/.test(text)) {
    patches.quality = 'standard';
    chips.push({ key: 'quality', label: '档位：标准精装一居', color: 'emerald' });
  }

  if (/电梯/.test(text) && !patches.needElevator) {
    patches.needElevator = true;
    chips.push({ key: 'needElevator', label: '偏好电梯房', color: 'emerald' });
  }

  // 6. 识别换乘约束
  if (/(不换乘|不想换乘|0换乘|零换乘|直达|最好直达)/.test(text)) {
    patches.maxTransfers = 0;
    chips.push({ key: 'maxTransfers', label: '硬约束：地铁直达 (0换乘)', color: 'rose' });
  } else if (/(最多换乘1次|换乘不超过1次|少换乘|最多一次换乘)/.test(text)) {
    patches.maxTransfers = 1;
    chips.push({ key: 'maxTransfers', label: '硬约束：最多换乘 1 次', color: 'rose' });
  }

  // 7. 识别通勤时间上限
  const timeMatch = text.match(/(?:通勤|单程|地铁|坐车|不超过|以内|低于)[^\d]{0,4}(\d{2})\s*分钟/);
  if (timeMatch) {
    const mins = parseInt(timeMatch[1], 10);
    if (mins >= 20 && mins <= 90) {
      patches.maxCommuteMin = mins;
      chips.push({ key: 'maxCommuteMin', label: `单程上限 ≤ ${mins} 分钟`, color: 'rose' });
    }
  }

  // 8. 识别早高峰拥挤与生活配套
  if (/(不想挤|怕挤|不挤|早高峰限流|舒服一点|有座)/.test(text)) {
    patches.avoidCrowd = true;
    chips.push({ key: 'avoidCrowd', label: '避开魔鬼早高峰', color: 'teal' });
  }
  if (/(养猫|养狗|宠物|公园|跑步|商业|氛围|咖啡|健身房|生活便利)/.test(text)) {
    patches.preferLivability = true;
    chips.push({ key: 'preferLivability', label: '偏好宜居商圈/公园养宠', color: 'teal' });
  }

  // 9. 识别时间价值取向
  if (/(时间就是金钱|高薪|宁愿多花钱少通勤|不想浪费时间)/.test(text)) {
    patches.hourlyValueA = 80;
    patches.hourlyValueB = 80;
    chips.push({ key: 'hourlyValue', label: '时间权重提升 (¥80/h)', color: 'amber' });
  } else if (/(纯看省钱|只看房租|存钱优先)/.test(text)) {
    patches.hourlyValueA = 15;
    patches.hourlyValueB = 15;
    chips.push({ key: 'hourlyValue', label: '现金省钱优先 (¥15/h)', color: 'amber' });
  }

  return {
    patches,
    chips,
    futureWorkSwitch,
    mode: 'local-nlp',
  };
}

async function callLLMEndpoint(llmCfg, messages, temperature = 0.2) {
  const isLocal = ['127.0.0.1', 'localhost'].includes(window.location.hostname);
  if (isLocal) {
    try {
      const resp = await fetch('/api/llm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          baseUrl: llmCfg.baseUrl,
          apiKey: llmCfg.apiKey,
          model: llmCfg.model,
          messages,
          temperature,
        }),
      });
      if (resp.ok) {
        const data = await resp.json();
        return data.content || '';
      }
    } catch {
      // 静态模式下尝试直连
    }
  }
  const endpoint = `${llmCfg.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const upstream = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${llmCfg.apiKey}`,
    },
    body: JSON.stringify({ model: llmCfg.model, messages, temperature }),
  });
  if (!upstream.ok) throw new Error(`LLM HTTP ${upstream.status}`);
  const data = await upstream.json();
  return data?.choices?.[0]?.message?.content || '';
}

/**
 * 若用户配置了真实 LLM API，先通过本地代理 `/api/llm`（静态版直连）调用大模型做意图解析与深度分析；否则无缝走本地引擎
 */
export async function runAIAdvisor(userText, currentConfig) {
  const llmCfg = getLLMConfig();
  const localParsed = parseNaturalLanguageLocal(userText, currentConfig);

  let mergedPatches = { ...localParsed.patches };
  let chips = [...localParsed.chips];
  let mode = 'local';
  let llmCustomReply = null;

  // 若开启真实大模型 API，则先让 LLM 做一次更细腻的约束补充 + 文案生成
  if (llmCfg.enabled && llmCfg.apiKey && llmCfg.baseUrl) {
    try {
      const stationNames = STATIONS.map((s) => s.id).join('、');
      const parsePrompt = `你是上海双人租房AI选址系统的意图解析器。请从用户输入中提取结构化约束JSON（只输出纯JSON，不要markdown代码块）。
可选合法站点名仅限：${stationNames}
输出Schema（未提及的字段设为null）：
{
  "workA": string|null,
  "workB": string|null,
  "budgetMax": number|null,
  "quality": "economy"|"standard"|"quality"|"twoBed"|null,
  "daysPerWeekA": number|null,
  "daysPerWeekB": number|null,
  "maxCommuteMin": number|null,
  "maxTransfers": number|null,
  "needElevator": boolean|null,
  "avoidCrowd": boolean|null,
  "preferLivability": boolean|null,
  "futureWorkSwitch": string|null
}
用户输入：${userText}`;

      const rawContent = await callLLMEndpoint(llmCfg, [{ role: 'user', content: parsePrompt }], 0.1);
      if (rawContent) {
        const rawText = rawContent.replace(/```json|```/g, '').trim();
        const jsonObj = JSON.parse(rawText);
        for (const [k, v] of Object.entries(jsonObj)) {
          if (v !== null && v !== undefined && k !== 'futureWorkSwitch') {
            mergedPatches[k] = v;
          }
        }
        if (jsonObj.futureWorkSwitch) localParsed.futureWorkSwitch = jsonObj.futureWorkSwitch;
        mode = 'llm';
      }
    } catch (err) {
      console.warn('LLM 解析回退至本地 NLP 引擎:', err);
    }
  }

  const nextConfig = { ...currentConfig, ...mergedPatches };
  const evalResult = evaluateAllStations(nextConfig);

  // 若包含“抗跳槽推演”，运行第二套假设场景做交集推荐
  let switchAnalysis = null;
  if (localParsed.futureWorkSwitch) {
    const futureEval = evaluateAllStations({
      ...nextConfig,
      workA: localParsed.futureWorkSwitch,
    });
    // 寻找在“现在”与“跳槽后”综合排名之和最优的抗风险站点
    const mapFuture = new Map(futureEval.all.map((x) => [x.station.id, x]));
    const robustList = evalResult.all
      .map((cur) => {
        const fut = mapFuture.get(cur.station.id);
        return {
          station: cur.station,
          cur,
          fut,
          combinedScore: cur.totalCost * 0.55 + (fut ? fut.totalCost : cur.totalCost) * 0.45,
        };
      })
      .sort((a, b) => a.combinedScore - b.combinedScore);
    switchAnalysis = {
      targetCBD: localParsed.futureWorkSwitch,
      bestRobust: robustList[0],
    };
  }

  const golden = evalResult.recommendations.golden;
  const cheapest = evalResult.recommendations.cheapest;
  const midpoint = evalResult.recommendations.midpoint;
  const fairSplit = calculateFairSplit({
    targetEval: golden,
    baselineEval: midpoint,
    compensationRate: Math.round((nextConfig.hourlyValueA + nextConfig.hourlyValueB) / 2),
    daysPerWeekA: nextConfig.daysPerWeekA,
    daysPerWeekB: nextConfig.daysPerWeekB,
  });

  // 如果启用了真实 LLM，基于确定性引擎算出的真实数据生成最终人性化建议（彻底杜绝幻觉！）
  if (mode === 'llm') {
    try {
      const factSummary = {
        workA: nextConfig.workA,
        workB: nextConfig.workB,
        quality: QUALITY_TIERS[nextConfig.quality]?.label,
        goldenRecommendation: {
          station: golden.station.name,
          rent: golden.rent,
          totalCost: golden.totalCost,
          routeA: `${golden.routeA.minutes}分钟(${golden.routeA.summary})`,
          routeB: `${golden.routeB.minutes}分钟(${golden.routeB.summary})`,
          pros: golden.station.pros,
          cons: golden.station.cons,
        },
        midpointTrap: {
          station: midpoint.station.name,
          rent: midpoint.rent,
          totalCost: midpoint.totalCost,
        },
        monthlyCompromiseTax: evalResult.compromiseTax.monthlyTotal,
        fairSplit: {
          payA: fairSplit.payA,
          payB: fairSplit.payB,
          cashSaveA: fairSplit.cashSaveA,
          cashSaveB: fairSplit.cashSaveB,
        },
      };

      const advText = await callLLMEndpoint(
        llmCfg,
        [
          {
            role: 'system',
            content:
              '你是「折中费雷达」AI双人租房调解官。你必须严格依据给定的确定性计算结果（绝不编造数字），用简练、真诚、懂上海、有同理心的口吻，分3点给出：1）为什么不要住中间 2）首选推荐站及避坑提醒 3）怎么跟对象谈房租分摊。总字数控制在220字以内。',
          },
          {
            role: 'user',
            content: `用户原始需求：${userText}\n引擎确定性计算结果：${JSON.stringify(factSummary)}`,
          },
        ],
        0.5
      );
      if (advText) llmCustomReply = advText.trim();
    } catch (err) {
      console.warn('LLM 生成建议失败，使用确定性模板:', err);
    }
  }

  const reply = llmCustomReply || buildGroundedReply({ evalResult, fairSplit, nextConfig, switchAnalysis, chips });

  return {
    mode,
    nextConfig,
    chips,
    evalResult,
    fairSplit,
    switchAnalysis,
    reply,
  };
}

function buildGroundedReply({ evalResult, fairSplit, nextConfig, switchAnalysis, chips }) {
  const { golden, cheapest, midpoint } = evalResult.recommendations;
  const tax = evalResult.compromiseTax.monthlyTotal;
  const tierName = QUALITY_TIERS[nextConfig.quality]?.short || '标准一居';

  const lines = [];

  if (evalResult.feasibleCount === 0) {
    lines.push(`[约束提示] 当前条件较严（暂未找到同时满足所有硬约束的站点），已按综合最优为你放宽筛选：`);
  } else {
    lines.push(`[推演摘要] 已按「${nextConfig.workA} × ${nextConfig.workB} · ${tierName}」扫描全上海 ${evalResult.all.length} 个核心地铁站（满足条件 ${evalResult.feasibleCount} 个）：`);
  }

  lines.push(
    `1. **避开「折中陷阱」**：直觉住中间「${midpoint.station.name}」，月租约 ¥${midpoint.rent.toLocaleString()}，两人综合成本 ¥${midpoint.totalCost.toLocaleString()}，每月白交约 **¥${tax.toLocaleString()} 折中费**（一年多花 ¥${(tax * 12).toLocaleString()}）。`
  );

  lines.push(
    `2. **首选推荐「${golden.station.name}」**（${golden.station.lines.join('/')}号线）：月租约 ¥${golden.rent.toLocaleString()}，A 通勤 ${golden.routeA.minutes} 分钟（${golden.routeA.summary}），B 通勤 ${golden.routeB.minutes} 分钟（${golden.routeB.summary}）。\n   · 口碑亮点：${golden.station.pros}\n   · 避坑提醒：${golden.station.cons}`
  );

  if (cheapest.station.id !== golden.station.id) {
    lines.push(
      `3. **极限省钱备选「${cheapest.station.name}」**：综合月成本低至 ¥${cheapest.totalCost.toLocaleString()}（月租 ¥${cheapest.rent.toLocaleString()}），预算优先可重点看这里。`
    );
  }

  lines.push(
    `4. **双赢分摊话术**：${fairSplit.persuasionText}`
  );

  if (switchAnalysis) {
    const rb = switchAnalysis.bestRobust;
    lines.push(
      `[抗跳槽推演] 若未来跳槽至${switchAnalysis.targetCBD}，最稳妥的跨期选址是「**${rb.station.name}**」，当前通勤 ${rb.cur.routeA.minutes}/${rb.cur.routeB.minutes} 分钟，跳槽后依然只需 ${rb.fut.routeA.minutes}/${rb.fut.routeB.minutes} 分钟，无需二次搬家。`
    );
  }

  return lines.join('\n\n');
}
