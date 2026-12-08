// 主应用控制器：统一状态管理、无障碍交互与纯 SVG 图标渲染（零 Emoji）
import {
  STATIONS,
  LINE_COLORS,
  EIGHT_CBDS,
  CBD_SHORT_NAME,
  PRESET_SCENARIOS,
  QUALITY_TIERS,
} from './metro-data.js';
import {
  DEFAULT_CONFIG,
  evaluateAllStations,
  calculateFairSplit,
  runCompromiseAudit,
  buildEightByEightMatrix,
  applyLiveDatasets,
  getLiveDataSummary,
  getEffectiveCommunities,
  getPublicHousingForStation,
  injectLiveAmapRoute,
} from './engine.js';
import { runAIAdvisor, getLLMConfig, saveLLMConfig } from './ai-agent.js';
import { renderShanghaiMap, renderParetoChart, renderSharePoster } from './map-viz.js';
import { icon } from './icons.js';
import { loadStaticDatasets, geocodeOfficeStatic, saveLocalUgcReport } from './static-fallback.js';

const AMAP_STORAGE_KEY = 'zhonghuan_ai_amap_key_v1';

function getStoredAmapKey() {
  try {
    return localStorage.getItem(AMAP_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

function saveStoredAmapKey(k) {
  localStorage.setItem(AMAP_STORAGE_KEY, (k || '').trim());
}

const state = {
  config: { ...DEFAULT_CONFIG },
  evalResult: null,
  selectedStationId: null,
  fairSplitCompRate: 35,
  lastFairSplit: null,
  lastAuditResult: null,
  posterMode: 'workbench',
  matrixActivePair: ['虹桥火车站', '人民广场'],
  hasBackend: false,
};

const $ = (id) => document.getElementById(id);

function showToast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  setTimeout(() => el.classList.remove('show'), 2200);
}

// 浅底色线路（如 3号线黄、2号线绿、9号线浅蓝、10号线浅紫、16号线青）采用深色字保证 WCAG 对比度
const LIGHT_LINE_SET = new Set(['2', '3', '9', '10', '13', '15', '16', '18']);

function renderLineDots(lines = []) {
  return lines
    .map((ln) => {
      const darkCls = LIGHT_LINE_SET.has(ln) ? 'dark-text' : '';
      return `<span class="line-dot ${darkCls}" style="background:${LINE_COLORS[ln] || '#64748b'}">${ln}</span>`;
    })
    .join('');
}

function ringBadgeText(ring) {
  const map = {
    inner: '<span style="color:#be123c;font-weight:600">内环高溢价区</span>',
    golden: '<span style="color:#b45309;font-weight:600">黄金中环带</span>',
    middle_out: '<span style="color:#0f766e;font-weight:600">中外环性价比带</span>',
    outer: '<span style="color:#64748b;font-weight:600">外环低租金带</span>',
  };
  return map[ring] || '';
}

function formatBoldMarkdown(text) {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
}

function initStaticControls() {
  const sortedStations = [...STATIONS].sort((a, b) => {
    if (a.isCBD !== b.isCBD) return a.isCBD ? -1 : 1;
    return a.name.localeCompare(b.name, 'zh-CN');
  });

  const fillSelect = (selEl, selectedVal) => {
    selEl.innerHTML = sortedStations
      .map(
        (s) =>
          `<option value="${s.id}" ${s.id === selectedVal ? 'selected' : ''}>${s.name}（${s.lines.join('/')}号线）</option>`
      )
      .join('');
  };

  fillSelect($('selectWorkA'), state.config.workA);
  fillSelect($('selectWorkB'), state.config.workB);
  fillSelect($('auditWorkA'), '张江高科');
  fillSelect($('auditWorkB'), '静安寺');
  fillSelect($('auditCurrentStation'), '南浦大桥');

  const fillQuality = (selEl, selectedVal) => {
    selEl.innerHTML = Object.entries(QUALITY_TIERS)
      .map(([k, v]) => `<option value="${k}" ${k === selectedVal ? 'selected' : ''}>${v.label}</option>`)
      .join('');
  };
  fillQuality($('selectQuality'), state.config.quality);
  fillQuality($('matrixQualitySelect'), state.config.quality);

  $('presetGrid').innerHTML = PRESET_SCENARIOS.map(
    (p) => `
    <button type="button" class="preset-btn" data-preset="${p.id}">
      <span>
        <span class="p-title">${p.title}</span>
        <span class="p-sub">${p.subtitle}</span>
      </span>
      ${icon('chevronRight', { size: 15 })}
    </button>`
  ).join('');

  $('presetGrid').addEventListener('click', (e) => {
    const btn = e.target.closest('.preset-btn');
    if (!btn) return;
    const preset = PRESET_SCENARIOS.find((p) => p.id === btn.dataset.preset);
    if (!preset) return;
    $('aiPromptInput').value = preset.prompt;
    state.config = {
      ...DEFAULT_CONFIG,
      workA: preset.workA,
      workB: preset.workB,
    };
    $('auditWorkA').value = preset.workA;
    $('auditWorkB').value = preset.workB;
    $('auditCurrentStation').value = preset.currentStation;
    $('auditCurrentRent').value = preset.currentRent;
    triggerAIParseAndRun(preset.prompt);
  });

  $('aiQuickTags').addEventListener('click', (e) => {
    const chip = e.target.closest('.tag-pill');
    if (!chip) return;
    const inp = $('aiPromptInput');
    const cur = inp.value.trim();
    inp.value = cur ? `${cur}，${chip.dataset.append}` : chip.dataset.append;
    inp.focus();
  });
}

function syncFormFromConfig() {
  const c = state.config;
  $('selectWorkA').value = c.workA;
  $('selectWorkB').value = c.workB;
  $('selectQuality').value = c.quality;
  $('inputBudgetMax').value = c.budgetMax || 0;
  $('rangeDaysA').value = c.daysPerWeekA;
  $('rangeDaysB').value = c.daysPerWeekB;
  $('lblDaysA').textContent = `${c.daysPerWeekA} 天`;
  $('lblDaysB').textContent = `${c.daysPerWeekB} 天`;
  $('rangeHourlyVal').value = c.hourlyValueA;
  $('lblHourlyVal').textContent = `¥${c.hourlyValueA} / 小时`;
  $('rangeMaxCommute').value = c.maxCommuteMin;
  $('lblMaxCommute').textContent = `${c.maxCommuteMin} 分钟`;
  $('selectMaxTransfers').value = String(c.maxTransfers);
  $('chkElevator').checked = !!c.needElevator;
  $('chkAvoidCrowd').checked = !!c.avoidCrowd;
  $('chkLivability').checked = !!c.preferLivability;
}

function recomputeAndRender(keepSelected = false) {
  syncFormFromConfig();
  const res = evaluateAllStations(state.config);
  state.evalResult = res;

  if (!keepSelected || !res.all.some((x) => x.station.id === state.selectedStationId)) {
    state.selectedStationId = res.recommendations.golden.station.id;
  }

  renderRecommendationLedger();
  renderMapAndPareto();
  renderSelectedDetailAndFairSplit();
  renderTopRankTable();
}

function renderRecommendationLedger() {
  const res = state.evalResult;
  const { golden, cheapest, midpoint } = res.recommendations;
  const tax = res.compromiseTax.monthlyTotal;

  const cols = [
    {
      cls: 'golden',
      iconName: 'award',
      label: '黄金中环推荐',
      item: golden,
      deltaCls: 'positive',
      deltaText: `比住中间「${midpoint.station.name}」每月少花 ¥${Math.max(0, midpoint.totalCost - golden.totalCost).toLocaleString()}`,
    },
    {
      cls: 'cheapest',
      iconName: 'wallet',
      label: '极限省钱方案',
      item: cheapest,
      deltaCls: 'positive',
      deltaText: `按年累计可省折中费 ¥${res.compromiseTax.yearlyTotal.toLocaleString()}`,
    },
    {
      cls: 'midpoint',
      iconName: 'alert',
      label: '地理折中对照',
      item: midpoint,
      deltaCls: 'negative',
      deltaText: `为了位置居中，每月多付折中费 ¥${tax.toLocaleString()}`,
    },
  ];

  $('recoGrid').innerHTML = cols
    .map(
      (c) => `
    <div class="ledger-cell ${c.cls} ${state.selectedStationId === c.item.station.id ? 'selected' : ''}" role="button" tabindex="0" data-station="${c.item.station.id}">
      <div class="ledger-label">${icon(c.iconName, { size: 14 })}<span>${c.label}</span></div>
      <div class="ledger-main">
        <span class="ledger-station">${c.item.station.name}</span>
        <span class="ledger-cost">¥${c.item.totalCost.toLocaleString()}<span class="ledger-cost-unit">/月</span></span>
      </div>
      <div class="ledger-lines">
        <span>${renderLineDots(c.item.station.lines)}</span>
        <span class="num">基准月租 ¥${c.item.rent.toLocaleString()}</span>
      </div>
      <div class="ledger-commute">
        <span><span class="person-dot dot-a"></span>A ${c.item.routeA.minutes} 分（${c.item.routeA.transfers} 换）</span>
        <span><span class="person-dot dot-b"></span>B ${c.item.routeB.minutes} 分（${c.item.routeB.transfers} 换）</span>
      </div>
      <div class="ledger-delta ${c.deltaCls}">${c.deltaText}</div>
    </div>`
    )
    .join('');

  $('recoGrid').querySelectorAll('.ledger-cell').forEach((cell) => {
    const activate = () => {
      state.selectedStationId = cell.dataset.station;
      renderRecommendationLedger();
      renderMapAndPareto();
      renderSelectedDetailAndFairSplit();
      renderTopRankTable();
    };
    cell.addEventListener('click', activate);
    cell.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        activate();
      }
    });
  });
}

function renderMapAndPareto() {
  const tooltip = $('mapTooltip');
  renderShanghaiMap($('shanghaiMapSvg'), state.evalResult, state.selectedStationId, {
    onSelect: (stId) => {
      state.selectedStationId = stId;
      renderRecommendationLedger();
      renderMapAndPareto();
      renderSelectedDetailAndFairSplit();
      renderTopRankTable();
    },
    onHover: (item, evt) => {
      tooltip.style.display = 'block';
      tooltip.style.left = `${Math.min(window.innerWidth - 250, evt.clientX + 16)}px`;
      tooltip.style.top = `${Math.min(window.innerHeight - 165, evt.clientY + 14)}px`;
      tooltip.innerHTML = `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:5px;">
          <strong style="font-size:13.5px;color:#ffffff;">${item.station.name}</strong>
          <span>${renderLineDots(item.station.lines)}</span>
        </div>
        <div style="color:#94a3b8;font-size:11.5px;margin-bottom:5px;">${item.station.district} · 宜居 ${item.station.livability}/10 · 拥挤 ${item.station.crowd}/10</div>
        <div class="num">综合成本 <strong style="color:#5eead4">¥${item.totalCost.toLocaleString()}/月</strong>（月租 ¥${item.rent.toLocaleString()}）</div>
        <div style="margin-top:3px;">A：${item.routeA.minutes} 分钟（${item.routeA.summary}）</div>
        <div>B：${item.routeB.minutes} 分钟（${item.routeB.summary}）</div>
        ${!item.meetsConstraints ? `<div style="color:#fda4af;margin-top:4px;font-weight:600;">超出条件：${item.violations.join('、')}</div>` : ''}
      `;
    },
    onLeave: () => {
      tooltip.style.display = 'none';
    },
  });

  renderParetoChart($('paretoChartSvg'), state.evalResult, state.selectedStationId, (stId) => {
    state.selectedStationId = stId;
    renderRecommendationLedger();
    renderMapAndPareto();
    renderSelectedDetailAndFairSplit();
    renderTopRankTable();
  });
}

function renderSelectedDetailAndFairSplit() {
  const res = state.evalResult;
  const item =
    res.all.find((x) => x.station.id === state.selectedStationId) || res.recommendations.golden;
  const midpoint = res.recommendations.midpoint;
  const st = item.station;

  const rentInfo = item.rentInfo || { sourceLabel: '基准模型估算', isRealData: false, sampleCount: 0, rangeText: '' };
  const communities = getEffectiveCommunities(st);
  const publicHousingList = getPublicHousingForStation(st.id);
  const routeASrc = item.routeA.source?.startsWith('amap') ? '高德早高峰实测' : '拓扑估算';
  const routeBSrc = item.routeB.source?.startsWith('amap') ? '高德早高峰实测' : '拓扑估算';
  const canVerifyLive = Boolean(getStoredAmapKey() || getLiveDataSummary().serverHasAmapKey);

  $('stationDetailPanel').innerHTML = `
    <div class="section-head">
      <div>
        <div class="section-title">
          ${icon('pin', { size: 16, className: 'icon-accent' })}
          <h2 style="font-size:17px;">${st.name}</h2>
          <span style="margin-left:4px;">${renderLineDots(st.lines)}</span>
        </div>
        <div class="meta-muted" style="margin-top:3px;">${st.district} · ${ringBadgeText(st.ring)} · 宜居指数 ${st.livability}/10 · 早高峰拥挤 ${st.crowd}/10</div>
      </div>
      <span class="chip ${item.meetsConstraints ? 'emerald' : 'rose'}">
        ${icon(item.meetsConstraints ? 'check' : 'alert', { size: 12 })}
        <span>${item.meetsConstraints ? '满足条件' : item.violations[0]}</span>
      </span>
    </div>

    <div class="bill-grid">
      <div class="bill-item">
        <div class="b-label" style="display:flex;justify-content:space-between;align-items:center;gap:4px;">
          <span>基准月租金</span>
          <span class="provenance-badge ${rentInfo.isRealData ? 'real' : ''}">${rentInfo.isRealData ? `样本 n=${rentInfo.sampleCount}` : '模型'}</span>
        </div>
        <div class="b-value">¥${item.rent.toLocaleString()}</div>
        ${rentInfo.rangeText ? `<div class="meta-muted" style="font-size:11px;margin-top:2px;">区间 ${rentInfo.rangeText}</div>` : ''}
      </div>
      <div class="bill-item">
        <div class="b-label">双人月地铁费</div>
        <div class="b-value" style="color:var(--person-a)">¥${item.fareMonthTotal.toLocaleString()}</div>
      </div>
      <div class="bill-item">
        <div class="b-label">隐性时间折现</div>
        <div class="b-value" style="color:var(--brass)">¥${item.timeCostTotal.toLocaleString()}</div>
      </div>
    </div>

    <div class="route-row">
      <div>
        <div class="route-who person-a">
          <span class="person-dot dot-a"></span>
          <span>A 前往 ${state.config.workAPlace ? state.config.workAPlace.name : res.workA.name}</span>
          <span class="provenance-badge ${item.routeA.source?.startsWith('amap') ? 'real' : ''}">${routeASrc}</span>
        </div>
        <div class="route-path">${item.routeA.summary} · 换乘 ${item.routeA.transfers} 次 · 票价 ¥${item.routeA.fare}${item.routeA.accessNote ? ` · ${item.routeA.accessNote}` : ''}</div>
      </div>
      <div class="route-mins">${item.routeA.minutes} 分钟</div>
    </div>

    <div class="route-row">
      <div>
        <div class="route-who person-b">
          <span class="person-dot dot-b"></span>
          <span>B 前往 ${state.config.workBPlace ? state.config.workBPlace.name : res.workB.name}</span>
          <span class="provenance-badge ${item.routeB.source?.startsWith('amap') ? 'real' : ''}">${routeBSrc}</span>
        </div>
        <div class="route-path">${item.routeB.summary} · 换乘 ${item.routeB.transfers} 次 · 票价 ¥${item.routeB.fare}${item.routeB.accessNote ? ` · ${item.routeB.accessNote}` : ''}</div>
      </div>
      <div class="route-mins">${item.routeB.minutes} 分钟</div>
    </div>

    <div style="display:flex;justify-content:space-between;align-items:center;margin:8px 0 4px;gap:8px;flex-wrap:wrap;">
      <span class="meta-muted">租金口径：${rentInfo.sourceLabel}</span>
      <button type="button" class="btn btn-subtle btn-sm" id="btnVerifyAmapRoute">
        ${icon('radar', { size: 13 })}
        <span>${canVerifyLive ? '高德实时核验该站早高峰' : '配置高德 Key 实时核验'}</span>
      </button>
    </div>

    <div class="intel-box">
      <div class="intel-title">${icon('building', { size: 14 })}<span>社区口碑与居住提示</span></div>
      <div class="intel-line pro">${icon('check', { size: 14 })}<span>${st.pros}</span></div>
      <div class="intel-line con">${icon('alert', { size: 14 })}<span>${st.cons}</span></div>
      <div class="community-tags">
        <span class="meta-muted" style="align-self:center;margin-right:2px;">常见小区：</span>
        ${communities.map((c) => `<span class="community-tag">${c}</span>`).join('')}
      </div>
      ${
        publicHousingList.length > 0
          ? `<div class="public-housing-list">
              <div class="ph-head">${icon('shield', { size: 13, className: 'icon-accent' })}<span>附近官方公租房 / 保租房参考（真实公开价）</span></div>
              ${publicHousingList
                .slice(0, 2)
                .map(
                  (ph) => `
                <div class="ph-item">
                  <div>
                    <strong>${ph.name}</strong>
                    <span class="meta-muted" style="margin-left:6px;">${ph.address}</span>
                  </div>
                  <span class="ph-price num">¥${ph.minRent.toLocaleString()}–¥${ph.maxRent.toLocaleString()}</span>
                </div>`
                )
                .join('')}
            </div>`
          : ''
      }
    </div>
  `;

  $('btnVerifyAmapRoute').addEventListener('click', () => {
    if (!canVerifyLive) {
      openSettingsModal('amap');
      return;
    }
    verifyStationWithAmapLive(item);
  });

  const fair = calculateFairSplit({
    targetEval: item,
    baselineEval: midpoint,
    compensationRate: state.fairSplitCompRate,
    daysPerWeekA: state.config.daysPerWeekA,
    daysPerWeekB: state.config.daysPerWeekB,
  });
  state.lastFairSplit = fair;

  $('fairSplitPanel').innerHTML = `
    <div class="section-head">
      <div>
        <div class="section-title">
          ${icon('scale', { size: 16, className: 'icon-accent' })}
          <h2>帕累托公平房租分摊</h2>
        </div>
        <div class="meta-muted" style="margin-top:3px;">对比住中间「${midpoint.station.name}」（平摊各出 ¥${fair.baseHalf.toLocaleString()}/月）</div>
      </div>
      <span class="chip ${fair.isDualCashWin ? 'emerald' : 'amber'}">${fair.isDualCashWin ? '双方同时省钱' : '动态时间补偿'}</span>
    </div>

    <div class="field">
      <label for="rangeCompRate" class="label-split">
        <span>通勤差额补偿标准</span>
        <strong class="num text-accent">¥${state.fairSplitCompRate} / 小时</strong>
      </label>
      <input type="range" id="rangeCompRate" min="0" max="100" step="5" value="${state.fairSplitCompRate}" />
    </div>

    <div class="split-bar-track" role="img" aria-label="房租分摊比例：A 占 ${fair.ratioA}%，B 占 ${fair.ratioB}%">
      <div class="split-seg-a" style="width:${fair.ratioA}%">A ${fair.ratioA}%</div>
      <div class="split-seg-b" style="width:${fair.ratioB}%">B ${fair.ratioB}%</div>
    </div>

    <div class="split-person-grid">
      <div class="split-person-card">
        <div class="split-person-name"><span class="person-dot dot-a"></span>A 承担房租（通勤 ${item.routeA.minutes} 分）</div>
        <div class="split-person-pay">¥${fair.payA.toLocaleString()}</div>
        <div class="split-person-delta ${fair.cashSaveA >= 0 ? 'save' : 'extra'}">
          ${fair.cashSaveA >= 0 ? `比住中间省 ¥${fair.cashSaveA.toLocaleString()}/月` : `比住中间多出 ¥${Math.abs(fair.cashSaveA).toLocaleString()}/月`}
        </div>
      </div>
      <div class="split-person-card">
        <div class="split-person-name"><span class="person-dot dot-b"></span>B 承担房租（通勤 ${item.routeB.minutes} 分）</div>
        <div class="split-person-pay">¥${fair.payB.toLocaleString()}</div>
        <div class="split-person-delta ${fair.cashSaveB >= 0 ? 'save' : 'extra'}">
          ${fair.cashSaveB >= 0 ? `比住中间省 ¥${fair.cashSaveB.toLocaleString()}/月` : `比住中间多出 ¥${Math.abs(fair.cashSaveB).toLocaleString()}/月`}
        </div>
      </div>
    </div>

    <div class="talk-box">
      <div class="talk-box-title">${icon('message', { size: 14 })}<span>发给对象的沟通参考</span></div>
      <div>${fair.persuasionText}</div>
    </div>

    <div class="panel-foot-actions">
      <button type="button" class="btn btn-subtle btn-sm" id="btnCopyTalkInline">${icon('copy', { size: 14 })}<span>复制话术</span></button>
      <button type="button" class="btn btn-primary btn-sm" id="btnOpenPosterInline">${icon('image', { size: 14 })}<span>生成报告卡</span></button>
    </div>
  `;

  $('rangeCompRate').addEventListener('input', (e) => {
    state.fairSplitCompRate = Number(e.target.value);
    renderSelectedDetailAndFairSplit();
  });

  $('btnCopyTalkInline').addEventListener('click', () => {
    navigator.clipboard?.writeText(fair.persuasionText);
    showToast('已复制沟通话术');
  });

  $('btnOpenPosterInline').addEventListener('click', () => openPosterModal('workbench'));
}

function renderTopRankTable() {
  const res = state.evalResult;
  $('feasibleCountText').textContent = `满足条件 ${res.feasibleCount} / ${res.all.length} 站`;
  const top8 = res.all.slice(0, 8);
  $('topRankBody').innerHTML = top8
    .map(
      (item, idx) => `
    <tr data-station="${item.station.id}" class="${item.station.id === state.selectedStationId ? 'active-row' : ''}">
      <td><span class="rank-num ${idx === 0 ? 'top1' : ''}">${idx + 1}</span></td>
      <td>
        <div style="font-weight:700;color:var(--ink);">${item.station.name}</div>
        <div style="margin-top:3px;">${renderLineDots(item.station.lines)}</div>
      </td>
      <td class="num-col">¥${item.rent.toLocaleString()}</td>
      <td class="num-col">${item.routeA.minutes} / ${item.routeB.minutes} 分</td>
      <td class="num-col" style="font-weight:700;color:var(--brand);">¥${item.totalCost.toLocaleString()}</td>
    </tr>`
    )
    .join('');

  $('topRankBody').querySelectorAll('tr').forEach((tr) => {
    tr.addEventListener('click', () => {
      state.selectedStationId = tr.dataset.station;
      renderRecommendationLedger();
      renderMapAndPareto();
      renderSelectedDetailAndFairSplit();
      renderTopRankTable();
    });
  });
}

async function triggerAIParseAndRun(rawText) {
  const text = (rawText ?? $('aiPromptInput').value).trim();
  if (!text) {
    showToast('请先输入你俩的上班地点与租房诉求');
    return;
  }

  const btn = $('btnRunAI');
  btn.disabled = true;
  btn.textContent = '推演中...';

  try {
    const aiRes = await runAIAdvisor(text, state.config);
    state.config = aiRes.nextConfig;
    state.fairSplitCompRate = Math.round((state.config.hourlyValueA + state.config.hourlyValueB) / 2);

    $('aiEngineBadge').textContent = aiRes.mode === 'llm' ? '外部大模型' : '本地解析';
    $('parsedChips').innerHTML = aiRes.chips
      .map((c) => `<span class="chip ${c.color || ''}">${c.label}</span>`)
      .join('');
    $('aiReplyBox').innerHTML = formatBoldMarkdown(aiRes.reply);
    recomputeAndRender(false);
  } finally {
    btn.disabled = false;
    btn.textContent = '解析并重算';
  }
}

// ==================== 视图 2：折中费体检 ====================
async function runAndRenderAudit(fromUserClick = false) {
  const workA = $('auditWorkA').value;
  const workB = $('auditWorkB').value;
  const currentStationId = $('auditCurrentStation').value;
  const currentRent = Number($('auditCurrentRent').value) || 0;

  // 若用户勾选了匿名贡献真实租金，提交至后端 UGC 校准库（静态托管环境自动持久化至本地浏览器）
  if (fromUserClick && $('chkSubmitUgcRent')?.checked && currentRent >= 1600) {
    try {
      let data = null;
      if (state.hasBackend) {
        const resp = await fetch('/api/rent/submit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            stationId: currentStationId,
            quality: state.config.quality,
            monthlyRent: currentRent,
          }),
        });
        data = await resp.json();
      } else {
        data = saveLocalUgcReport({
          stationId: currentStationId,
          quality: state.config.quality,
          monthlyRent: currentRent,
        });
      }
      if (data?.ok) {
        await loadLiveDatasetsFromServer();
        showToast(`已匿名收录该站租金校准（累计 ${data.totalReports} 条 UGC 样本）`);
      }
    } catch {
      // 忽略网络异常，不影响正常体检
    }
  }

  const audit = runCompromiseAudit({
    workA,
    workB,
    currentStationId,
    currentRent,
    config: state.config,
  });
  state.lastAuditResult = audit;

  const fair = calculateFairSplit({
    targetEval: audit.golden,
    baselineEval: audit.current,
    customBaselineRent: audit.current.actualRent,
    compensationRate: state.config.hourlyValueA,
  });

  const isLowWaste = audit.monthlyWasteTotal < 600;

  $('auditResultContainer').innerHTML = `
    <div class="audit-result-grid">
      <div class="surface">
        <div class="section-head">
          <div class="section-title">
            ${icon('activity', { size: 16 })}
            <h2>折中费诊断结果</h2>
          </div>
          <span class="grade-pill ${isLowWaste ? 'good' : ''}">评级 ${audit.grade} · ${audit.verdictTitle}</span>
        </div>
        <div class="meta-muted">现住「${audit.current.station.name}」（实付月租 ¥${audit.current.actualRent.toLocaleString()}，综合成本 ¥${audit.current.actualTotalCost.toLocaleString()}/月）</div>
        <div class="waste-figure" style="${isLowWaste ? 'color:var(--brand)' : ''}">¥${audit.monthlyWasteTotal.toLocaleString()}<span>/ 月折中费</span></div>
        <p style="font-size:13.5px;color:var(--ink-secondary);margin-bottom:16px;">${audit.verdictDesc}</p>

        <div class="bill-grid">
          <div class="bill-item">
            <div class="b-label">一年多支出</div>
            <div class="b-value" style="color:var(--crimson)">¥${audit.yearlyWasteTotal.toLocaleString()}</div>
          </div>
          <div class="bill-item">
            <div class="b-label">折合旗舰手机</div>
            <div class="b-value">${audit.equivalents.iphones} 台</div>
          </div>
          <div class="bill-item">
            <div class="b-label">折合出境双人游</div>
            <div class="b-value">${audit.equivalents.japanTrips} 次</div>
          </div>
        </div>
      </div>

      <div class="surface">
        <div class="section-head">
          <div class="section-title">
            ${icon('shield', { size: 16, className: 'icon-accent' })}
            <h2>换房止损建议</h2>
          </div>
          <button type="button" class="btn btn-subtle btn-sm" id="btnJumpFromAudit">在地图中查看</button>
        </div>

        <div class="route-row" style="background:var(--brand-soft);border-color:var(--brand-border);">
          <div>
            <div style="display:flex;align-items:center;gap:8px;">
              <strong style="font-size:18px;color:var(--ink);">${audit.golden.station.name}</strong>
              <span>${renderLineDots(audit.golden.station.lines)}</span>
            </div>
            <div class="route-path" style="color:var(--brand);margin-top:4px;">基准月租 ¥${audit.golden.rent.toLocaleString()} · 综合成本 ¥${audit.golden.totalCost.toLocaleString()}/月</div>
          </div>
          <div style="text-align:right;font-size:12.5px;color:var(--ink-secondary);">
            <div><span class="person-dot dot-a"></span>A ${audit.golden.routeA.minutes} 分</div>
            <div style="margin-top:2px;"><span class="person-dot dot-b"></span>B ${audit.golden.routeB.minutes} 分</div>
          </div>
        </div>

        <div class="talk-box">
          <div class="talk-box-title">${icon('scale', { size: 14 })}<span>换房后的双赢分摊建议</span></div>
          <div style="margin-bottom:4px;"><strong>A 承担 ¥${fair.payA.toLocaleString()}/月，B 承担 ¥${fair.payB.toLocaleString()}/月</strong></div>
          <div>${fair.persuasionText}</div>
        </div>
      </div>
    </div>
  `;

  $('btnJumpFromAudit').addEventListener('click', () => {
    state.config.workA = workA;
    state.config.workB = workB;
    state.selectedStationId = audit.golden.station.id;
    switchTab('workbench');
    recomputeAndRender(true);
  });
}

// ==================== 视图 3：8×8 动态矩阵 ====================
function renderEightByEightMatrix() {
  const quality = $('matrixQualitySelect').value;
  const matrix = buildEightByEightMatrix({
    ...state.config,
    quality,
  });

  const taxes = matrix.flat().map((c) => c.compromiseTax).sort((a, b) => a - b);
  const medianTax = taxes[Math.floor(taxes.length / 2)] || 0;
  $('matrixSummaryTag').textContent = `当前口径中位数折中费：¥${medianTax.toLocaleString()} / 月`;

  const headHtml = `
    <thead>
      <tr>
        <th>A / B</th>
        ${EIGHT_CBDS.map((cbd) => `<th>${CBD_SHORT_NAME[cbd]}</th>`).join('')}
      </tr>
    </thead>
  `;

  const bodyHtml = `
    <tbody>
      ${matrix
        .map(
          (row, rIdx) => `
        <tr>
          <th class="row-head">${CBD_SHORT_NAME[EIGHT_CBDS[rIdx]]}</th>
          ${row
            .map((cell) => {
              const isAct =
                state.matrixActivePair[0] === cell.workA &&
                state.matrixActivePair[1] === cell.workB;
              return `
              <td class="matrix-cell ${isAct ? 'active-cell' : ''}" tabindex="0" role="button" data-a="${cell.workA}" data-b="${cell.workB}" data-best="${cell.bestStation.id}">
                <span class="mc-name">${cell.bestStation.name}</span>
                <span class="mc-cost">¥${cell.totalCost.toLocaleString()}</span>
                <span class="mc-alt">备选 ${cell.altStation ? cell.altStation.name : '-'}</span>
              </td>`;
            })
            .join('')}
        </tr>`
        )
        .join('')}
    </tbody>
  `;

  const table = $('matrixTable');
  table.innerHTML = headHtml + bodyHtml;

  const updateHighlightBar = (a, b) => {
    const cell = matrix.flat().find((c) => c.workA === a && c.workB === b);
    if (!cell) return;
    $('matrixHighlightBar').innerHTML = `
      <div>
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
          <strong style="font-size:18px;color:var(--ink);">${cell.bestStation.name}</strong>
          <span>${renderLineDots(cell.bestStation.lines)}</span>
          <span style="font-size:13.5px;color:var(--ink-secondary);">${CBD_SHORT_NAME[a]} × ${CBD_SHORT_NAME[b]} 综合成本 <strong class="num" style="color:var(--brand);font-size:17px;">¥${cell.totalCost.toLocaleString()}/月</strong></span>
        </div>
        <div class="meta-muted" style="margin-top:4px;">基准月租 ¥${cell.rent.toLocaleString()} · 早高峰 A ${cell.timeA} 分钟 / B ${cell.timeB} 分钟 · 比住中间每月少花 ¥${cell.compromiseTax.toLocaleString()}</div>
      </div>
      <button type="button" class="btn btn-primary btn-sm" id="btnMatrixJump">在工作台深度分析</button>
    `;
    $('btnMatrixJump').addEventListener('click', () => {
      state.config.workA = a;
      state.config.workB = b;
      state.config.quality = quality;
      state.selectedStationId = cell.bestStation.id;
      switchTab('workbench');
      recomputeAndRender(true);
    });
  };

  updateHighlightBar(state.matrixActivePair[0], state.matrixActivePair[1]);

  table.querySelectorAll('.matrix-cell').forEach((td) => {
    const selectCell = () => {
      state.matrixActivePair = [td.dataset.a, td.dataset.b];
      table.querySelectorAll('.matrix-cell').forEach((x) => x.classList.remove('active-cell'));
      td.classList.add('active-cell');
      updateHighlightBar(td.dataset.a, td.dataset.b);
    };
    td.addEventListener('click', selectCell);
    td.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        selectCell();
      }
    });
  });
}

function switchTab(tabName) {
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    const isAct = btn.dataset.tab === tabName;
    btn.classList.toggle('active', isAct);
    btn.setAttribute('aria-selected', String(isAct));
  });
  document.querySelectorAll('.tab-panel').forEach((sec) => {
    sec.classList.toggle('active', sec.id === `tab-${tabName}`);
  });
  if (tabName === 'audit') runAndRenderAudit();
  if (tabName === 'matrix') renderEightByEightMatrix();
}

function openPosterModal(mode = 'workbench') {
  state.posterMode = mode;
  if (mode === 'audit' && !state.lastAuditResult) runAndRenderAudit();

  const selEval =
    state.evalResult.all.find((x) => x.station.id === state.selectedStationId) ||
    state.evalResult.recommendations.golden;

  renderSharePoster($('posterCanvas'), {
    mode,
    evalResult: state.evalResult,
    selectedEval: selEval,
    fairSplit: state.lastFairSplit,
    auditResult: state.lastAuditResult,
  });
  $('posterModal').classList.add('open');
}

function renderActivePlaces() {
  const bar = $('activePlacesBar');
  if (!bar) return;
  const rows = [];
  if (state.config.workAPlace) {
    const p = state.config.workAPlace;
    rows.push(`
      <div class="place-chip">
        <span><span class="person-dot dot-a"></span><strong>A：${p.name}</strong> · ${p.stationName}站${p.accessMode}${p.accessMinutes}分</span>
        <button type="button" data-clear-place="A" aria-label="清除 A 精准地址">${icon('x', { size: 12 })}</button>
      </div>
    `);
  }
  if (state.config.workBPlace) {
    const p = state.config.workBPlace;
    rows.push(`
      <div class="place-chip">
        <span><span class="person-dot dot-b"></span><strong>B：${p.name}</strong> · ${p.stationName}站${p.accessMode}${p.accessMinutes}分</span>
        <button type="button" data-clear-place="B" aria-label="清除 B 精准地址">${icon('x', { size: 12 })}</button>
      </div>
    `);
  }
  bar.innerHTML = rows.join('');
  bar.querySelectorAll('[data-clear-place]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.dataset.clearPlace === 'A') state.config.workAPlace = null;
      else state.config.workBPlace = null;
      renderActivePlaces();
      recomputeAndRender(true);
    });
  });
}

async function resolveOfficeAddress(targetPerson) {
  const query = $('officeAddressInput').value.trim();
  if (!query) {
    showToast('请先输入写字楼、园区或公司名称');
    return;
  }
  const btnId = targetPerson === 'A' ? 'btnSetOfficeA' : 'btnSetOfficeB';
  const btn = $(btnId);
  const oldLabel = btn.textContent;
  btn.disabled = true;
  btn.textContent = '解析中';

  try {
    let geoData = null;
    if (state.hasBackend) {
      const resp = await fetch('/api/amap/geocode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, apiKey: getStoredAmapKey() }),
      });
      const res = await resp.json();
      if (!res.ok) {
        showToast(res.message || '地址解析失败');
        return;
      }
      geoData = res.data;
    } else {
      geoData = await geocodeOfficeStatic(query, getStoredAmapKey());
    }
    const { name, source, nearest } = geoData;
    const placeObj = {
      name,
      stationId: nearest.stationId,
      stationName: nearest.stationName,
      accessMinutes: nearest.accessMinutes,
      accessMode: nearest.accessMode,
      source,
    };
    if (targetPerson === 'A') {
      state.config.workA = nearest.stationId;
      state.config.workAPlace = placeObj;
    } else {
      state.config.workB = nearest.stationId;
      state.config.workBPlace = placeObj;
    }
    $('officeAddressInput').value = '';
    renderActivePlaces();
    recomputeAndRender(false);
    const srcText = source === 'amap' ? '高德精准解析' : '地标库定位';
    showToast(`${srcText}：${name} → ${nearest.stationName}站（${nearest.accessMode} ${nearest.accessMinutes} 分钟）`);
  } catch (err) {
    showToast(`解析异常：${err.message}`);
  } finally {
    btn.disabled = false;
    btn.textContent = oldLabel;
  }
}

async function verifyStationWithAmapLive(item) {
  const apiKey = getStoredAmapKey();
  if (!state.hasBackend && !apiKey) {
    showToast('当前为在线静态版，已预加载 504 组高德早高峰实测；填入个人高德 Key 可实时核验任意站点');
    openSettingsModal('amap');
    return;
  }
  const btn = $('btnVerifyAmapRoute');
  if (btn) {
    btn.disabled = true;
    btn.textContent = '正在向高德请求早高峰实测...';
  }
  const st = item.station;
  const workA = state.evalResult.workA;
  const workB = state.evalResult.workB;

  const queryOne = async (fromSt, toSt) => {
    if (state.hasBackend) {
      const r = await fetch('/api/amap/transit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          origin: `${fromSt.lng},${fromSt.lat}`,
          destination: `${toSt.lng},${toSt.lat}`,
          apiKey,
        }),
      });
      const d = await r.json();
      if (d.ok) injectLiveAmapRoute(fromSt.id, toSt.id, d.data);
      else throw new Error(d.message);
      return;
    }
    // 静态托管模式：用用户自备高德 Web Key 直连
    const params = new URLSearchParams({
      key: apiKey,
      origin: `${fromSt.lng},${fromSt.lat}`,
      destination: `${toSt.lng},${toSt.lat}`,
      city: '021',
      cityd: '021',
      strategy: '0',
      time: '08:30',
      extensions: 'base',
    });
    const r = await fetch(`https://restapi.amap.com/v3/direction/transit/integrated?${params.toString()}`);
    const data = await r.json();
    if (data.status !== '1') throw new Error(`高德接口错误：${data.info}`);
    const best = [...(data?.route?.transits || [])].sort((a, b) => Number(a.duration) - Number(b.duration))[0];
    if (!best) throw new Error('未规划出可用路线');
    const lines = [];
    for (const seg of best.segments || []) {
      for (const bl of seg?.bus?.buslines || []) {
        const m = String(bl?.name || '').match(/地铁(\d+)号线|(\d+)号线/);
        const ln = m ? m[1] || m[2] : null;
        if (ln && lines[lines.length - 1] !== ln) lines.push(ln);
      }
    }
    injectLiveAmapRoute(fromSt.id, toSt.id, {
      minutes: Math.max(8, Math.round(Number(best.duration) / 60)),
      walkingMeters: Number(best.walking_distance) || 0,
      fare: Math.round(Number(best.cost) || 4),
      linesUsed: lines,
      transfers: Math.max(0, lines.length - 1),
      summary: lines.length === 0 ? '高德公交直达' : lines.length === 1 ? `${lines[0]}号线直达` : lines.map((l) => `${l}号线`).join(' → '),
      source: 'amap-live',
    });
  };

  try {
    const tasks = [];
    if (st.id !== workA.id) tasks.push(queryOne(st, workA));
    if (st.id !== workB.id) tasks.push(queryOne(st, workB));
    await Promise.all(tasks);
    recomputeAndRender(true);
    showToast(`已完成「${st.name}」高德早高峰实测核验`);
  } catch (err) {
    showToast(err.message || '高德核验失败，请检查 Key 配置');
    renderSelectedDetailAndFairSplit();
  }
}

async function loadLiveDatasetsFromServer() {
  // 优先尝试本地 Node 服务接口；若在 GitHub Pages 等纯静态托管环境下，自动无缝加载 ./data/*.json 预计算全量数据
  const isLocalHost = ['127.0.0.1', 'localhost'].includes(window.location.hostname);
  if (isLocalHost) {
    try {
      const resp = await fetch('/api/datasets');
      const ct = resp.headers.get('content-type') || '';
      if (resp.ok && ct.includes('application/json')) {
        const data = await resp.json();
        state.hasBackend = true;
        applyLiveDatasets(data);
        updateLLMStatusBadge();
        return;
      }
    } catch {
      // 回退静态 JSON 模式
    }
  }

  state.hasBackend = false;
  const staticData = await loadStaticDatasets();
  applyLiveDatasets(staticData);
  updateLLMStatusBadge();
}

function renderLiveDataStatusInModal() {
  const s = getLiveDataSummary();
  const hasKey = Boolean(getStoredAmapKey() || s.serverHasAmapKey);
  $('liveDataStatusGrid').innerHTML = `
    <div class="data-stat-box">
      <div class="ds-label">高德实测路径</div>
      <div class="ds-val">${s.amapRouteCount} 条</div>
      <div class="ds-sub">${hasKey ? '高德 Key 已就绪' : '待配置 Web Key'}</div>
    </div>
    <div class="data-stat-box">
      <div class="ds-label">房源清洗样本</div>
      <div class="ds-val">${s.rentSampleCount} 条</div>
      <div class="ds-sub">覆盖 ${s.rentCoveredStations} 个地铁站</div>
    </div>
    <div class="data-stat-box">
      <div class="ds-label">UGC 众包校准</div>
      <div class="ds-val">${s.ugcCount} 条</div>
      <div class="ds-sub">实时加权融合</div>
    </div>
  `;
}

function openSettingsModal(defaultTab = 'amap') {
  renderLiveDataStatusInModal();
  $('amapApiKey').value = getStoredAmapKey();
  $('amapTestFeedback').textContent = '';
  $('amapTestFeedback').className = 'feedback-line';

  const cfg = getLLMConfig();
  $('llmEnabledChk').checked = !!cfg.enabled;
  $('llmBaseUrl').value = cfg.baseUrl || 'https://api.deepseek.com/v1';
  $('llmModel').value = cfg.model || 'deepseek-chat';
  $('llmApiKey').value = cfg.apiKey || '';

  document.querySelectorAll('.modal-tab').forEach((b) => {
    b.classList.toggle('active', b.dataset.modalTab === defaultTab);
  });
  document.querySelectorAll('.modal-tab-pane').forEach((p) => {
    p.classList.toggle('active', p.id === `modal-pane-${defaultTab}`);
  });
  $('llmModal').classList.add('open');
}

function updateLLMStatusBadge() {
  const cfg = getLLMConfig();
  const live = getLiveDataSummary();
  const hasAmap = Boolean(getStoredAmapKey() || live.serverHasAmapKey || live.amapRouteCount > 0);
  const hasRealRent = live.rentSampleCount > 0 || live.ugcCount > 0;
  const llmActive = Boolean(cfg.enabled && cfg.apiKey);

  if (hasAmap && hasRealRent) {
    $('llmStatusText').textContent = '高德 + 实测房源';
  } else if (hasRealRent) {
    $('llmStatusText').textContent = `实测房源 (${live.rentSampleCount + live.ugcCount}条)`;
  } else if (llmActive) {
    $('llmStatusText').textContent = `已接入 ${cfg.model || 'LLM'}`;
  } else {
    $('llmStatusText').textContent = '数据与引擎';
  }
  $('llmStatusDot').classList.toggle('external', hasAmap || llmActive);
}

function bindEvents() {
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  $('btnRunAI').addEventListener('click', () => triggerAIParseAndRun());
  $('aiPromptInput').addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') triggerAIParseAndRun();
  });

  const bindVal = (id, key, transform = (v) => v, keepSel = false) => {
    $(id).addEventListener('input', (e) => {
      state.config[key] = transform(e.target.type === 'checkbox' ? e.target.checked : e.target.value);
      if (key === 'hourlyValueA') {
        state.config.hourlyValueB = state.config.hourlyValueA;
        state.fairSplitCompRate = state.config.hourlyValueA;
      }
      recomputeAndRender(keepSel);
    });
  };

  bindVal('selectWorkA', 'workA');
  bindVal('selectWorkB', 'workB');
  $('selectWorkA').addEventListener('change', () => {
    state.config.workAPlace = null;
    renderActivePlaces();
  });
  $('selectWorkB').addEventListener('change', () => {
    state.config.workBPlace = null;
    renderActivePlaces();
  });
  $('btnSetOfficeA').addEventListener('click', () => resolveOfficeAddress('A'));
  $('btnSetOfficeB').addEventListener('click', () => resolveOfficeAddress('B'));
  $('officeAddressInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') resolveOfficeAddress('A');
  });
  bindVal('selectQuality', 'quality', (v) => v, true);
  bindVal('inputBudgetMax', 'budgetMax', (v) => Number(v) || 0, true);
  bindVal('rangeDaysA', 'daysPerWeekA', Number, true);
  bindVal('rangeDaysB', 'daysPerWeekB', Number, true);
  bindVal('rangeHourlyVal', 'hourlyValueA', Number, true);
  bindVal('rangeMaxCommute', 'maxCommuteMin', Number, true);
  bindVal('selectMaxTransfers', 'maxTransfers', Number, true);
  bindVal('chkElevator', 'needElevator', Boolean, true);
  bindVal('chkAvoidCrowd', 'avoidCrowd', Boolean, true);
  bindVal('chkLivability', 'preferLivability', Boolean, true);

  $('btnResetConfig').addEventListener('click', () => {
    state.config = { ...DEFAULT_CONFIG };
    state.fairSplitCompRate = DEFAULT_CONFIG.hourlyValueA;
    $('parsedChips').innerHTML = '';
    renderActivePlaces();
    recomputeAndRender(false);
    showToast('已恢复默认设置');
  });

  $('btnRunAudit').addEventListener('click', () => runAndRenderAudit(true));
  $('btnAuditPoster').addEventListener('click', () => openPosterModal('audit'));
  $('matrixQualitySelect').addEventListener('change', renderEightByEightMatrix);

  $('btnOpenPoster').addEventListener('click', () => openPosterModal('workbench'));
  const closePoster = () => $('posterModal').classList.remove('open');
  $('btnClosePoster').addEventListener('click', closePoster);
  $('posterModal').addEventListener('click', (e) => {
    if (e.target === $('posterModal')) closePoster();
  });
  $('btnDownloadPoster').addEventListener('click', () => {
    const link = document.createElement('a');
    link.download = `折中费雷达_${state.config.workA}_${state.config.workB}.png`;
    link.href = $('posterCanvas').toDataURL('image/png');
    link.click();
    showToast('报告卡 PNG 已下载');
  });
  $('btnCopyPersuasion').addEventListener('click', () => {
    const txt = state.lastFairSplit?.persuasionText || '';
    navigator.clipboard?.writeText(txt);
    showToast('已复制沟通话术');
  });

  $('btnOpenLLM').addEventListener('click', () => openSettingsModal('amap'));
  document.querySelectorAll('.modal-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.modalTab;
      document.querySelectorAll('.modal-tab').forEach((b) => b.classList.toggle('active', b === btn));
      document.querySelectorAll('.modal-tab-pane').forEach((p) => {
        p.classList.toggle('active', p.id === `modal-pane-${target}`);
      });
    });
  });

  $('btnTestAmap').addEventListener('click', async () => {
    const fb = $('amapTestFeedback');
    fb.className = 'feedback-line';
    fb.textContent = '正在向高德 Web 服务发送测试请求...';
    const inputKey = $('amapApiKey').value.trim();
    try {
      if (state.hasBackend) {
        const resp = await fetch('/api/amap/test', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ apiKey: inputKey }),
        });
        const data = await resp.json();
        fb.className = `feedback-line ${data.ok ? 'ok' : 'err'}`;
        fb.textContent = data.message;
      } else {
        if (!inputKey) {
          fb.className = 'feedback-line err';
          fb.textContent = '在线静态版请先在此填入你的高德「Web服务」Key 后再测试';
          return;
        }
        const r = await fetch(`https://restapi.amap.com/v3/geocode/geo?${new URLSearchParams({ key: inputKey, address: '上海人民广场', city: '上海' })}`);
        const d = await r.json();
        fb.className = `feedback-line ${d.status === '1' ? 'ok' : 'err'}`;
        fb.textContent = d.status === '1' ? '高德 Web 服务直连测试通过' : `高德返回错误 [${d.infocode}] ${d.info}`;
      }
    } catch (err) {
      fb.className = 'feedback-line err';
      fb.textContent = `请求失败：${err.message}`;
    }
  });

  $('btnSaveAmap').addEventListener('click', () => {
    saveStoredAmapKey($('amapApiKey').value.trim());
    updateLLMStatusBadge();
    renderLiveDataStatusInModal();
    renderSelectedDetailAndFairSplit();
    closeLLM();
    showToast('高德 API 配置已保存');
  });

  const closeLLM = () => $('llmModal').classList.remove('open');
  $('btnCloseLLM').addEventListener('click', closeLLM);
  $('btnCancelLLM').addEventListener('click', closeLLM);
  $('llmModal').addEventListener('click', (e) => {
    if (e.target === $('llmModal')) closeLLM();
  });
  $('btnSaveLLM').addEventListener('click', () => {
    saveLLMConfig({
      enabled: $('llmEnabledChk').checked,
      baseUrl: $('llmBaseUrl').value.trim(),
      model: $('llmModel').value.trim(),
      apiKey: $('llmApiKey').value.trim(),
    });
    updateLLMStatusBadge();
    closeLLM();
    showToast('引擎设置已保存');
  });

  // Escape 关闭弹窗（键盘无障碍）
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closePoster();
      closeLLM();
    }
  });
}

async function bootstrap() {
  initStaticControls();
  bindEvents();
  await loadLiveDatasetsFromServer();
  updateLLMStatusBadge();

  const firstPreset = PRESET_SCENARIOS[0];
  $('aiPromptInput').value = firstPreset.prompt;
  triggerAIParseAndRun(firstPreset.prompt);
}

bootstrap();
