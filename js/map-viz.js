// 建筑制图感可视化模块：上海地铁环线热力图（浅色图谱版） + 帕累托前沿散点图 + 瑞士编辑风 PNG 报告卡（零 Emoji）
import { METRO_EDGES, LINE_COLORS, QUALITY_TIERS } from './metro-data.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

function el(tag, attrs = {}, text = null) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null) node.setAttribute(k, String(v));
  }
  if (text !== null) node.textContent = text;
  return node;
}

// 综合成本归一化值 t∈[0,1] 映射为：轨道青(#0F766E) → 暖黄铜(#D97706) → 警示绯红(#E11D48)
export function costToHeatColor(t) {
  const c = Math.max(0, Math.min(1, t));
  if (c < 0.48) {
    const k = c / 0.48;
    const r = Math.round(15 + (217 - 15) * k);
    const g = Math.round(118 + (119 - 118) * k);
    const b = Math.round(110 + (6 - 110) * k);
    return `rgb(${r},${g},${b})`;
  }
  const k = (c - 0.48) / 0.52;
  const r = Math.round(217 + (225 - 217) * k);
  const g = Math.round(119 + (29 - 119) * k);
  const b = Math.round(6 + (72 - 6) * k);
  return `rgb(${r},${g},${b})`;
}

/**
 * 渲染浅色建筑图谱版上海地铁环线热力图
 */
export function renderShanghaiMap(svgEl, evalResult, selectedStationId, callbacks = {}) {
  const W = 840;
  const H = 520;
  svgEl.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svgEl.innerHTML = '';

  const minLng = 121.295;
  const maxLng = 121.675;
  const minLat = 31.095;
  const maxLat = 31.345;
  const padX = 48;
  const padY = 38;

  const project = (lat, lng) => ({
    x: padX + ((lng - minLng) / (maxLng - minLng)) * (W - padX * 2),
    y: H - padY - ((lat - minLat) / (maxLat - minLat)) * (H - padY * 2),
  });

  // 渐变定义：黄金中环柔和光带
  const defs = el('defs');
  const ringGrad = el('radialGradient', { id: 'goldenRingWash', cx: '50%', cy: '50%', r: '50%' });
  ringGrad.appendChild(el('stop', { offset: '0%', 'stop-color': '#e11d48', 'stop-opacity': '0.055' }));
  ringGrad.appendChild(el('stop', { offset: '44%', 'stop-color': '#e11d48', 'stop-opacity': '0.035' }));
  ringGrad.appendChild(el('stop', { offset: '52%', 'stop-color': '#d97706', 'stop-opacity': '0.11' }));
  ringGrad.appendChild(el('stop', { offset: '86%', 'stop-color': '#0f766e', 'stop-opacity': '0.075' }));
  ringGrad.appendChild(el('stop', { offset: '100%', 'stop-color': '#0f766e', 'stop-opacity': '0' }));
  defs.appendChild(ringGrad);
  svgEl.appendChild(defs);

  // 浅色制图底板与细密网格
  svgEl.appendChild(el('rect', { x: 0, y: 0, width: W, height: H, fill: '#fafbfd' }));

  const grid = el('g');
  for (let gx = 48; gx < W; gx += 64) {
    grid.appendChild(el('line', { x1: gx, y1: 0, x2: gx, y2: H, stroke: '#edf1f7', 'stroke-width': 1 }));
  }
  for (let gy = 40; gy < H; gy += 64) {
    grid.appendChild(el('line', { x1: 0, y1: gy, x2: W, y2: gy, stroke: '#edf1f7', 'stroke-width': 1 }));
  }
  svgEl.appendChild(grid);

  // 黄浦江地理水系（清晰区分浦西 / 浦东）
  const riverCoords = [
    [31.345, 121.540],
    [31.300, 121.555],
    [31.265, 121.525],
    [31.242, 121.495],
    [31.212, 121.498],
    [31.185, 121.472],
    [31.150, 121.466],
    [31.105, 121.455],
  ];
  const riverD = riverCoords
    .map((c, i) => {
      const p = project(c[0], c[1]);
      return `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
    })
    .join(' ');

  svgEl.appendChild(
    el('path', {
      d: riverD,
      fill: 'none',
      stroke: '#dbeafe',
      'stroke-width': 20,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
    })
  );
  svgEl.appendChild(
    el('path', {
      d: riverD,
      fill: 'none',
      stroke: '#93c5fd',
      'stroke-width': 1.5,
      'stroke-dasharray': '5 5',
      opacity: '0.7',
    })
  );

  // 浦西 / 浦东微弱底图地理水印
  svgEl.appendChild(el('text', { x: 112, y: 74, fill: '#cbd5e1', 'font-size': 12, 'font-weight': '600', 'letter-spacing': '2px' }, '浦西'));
  svgEl.appendChild(el('text', { x: 676, y: 74, fill: '#cbd5e1', 'font-size': 12, 'font-weight': '600', 'letter-spacing': '2px' }, '浦东'));

  // 内环 / 黄金中环 / 外环 环线结构
  const center = project(31.224, 121.470);
  const ringGroup = el('g');

  ringGroup.appendChild(el('ellipse', { cx: center.x, cy: center.y, rx: 222, ry: 148, fill: 'url(#goldenRingWash)' }));
  ringGroup.appendChild(
    el('ellipse', {
      cx: center.x,
      cy: center.y,
      rx: 332,
      ry: 218,
      fill: 'none',
      stroke: '#cbd5e1',
      'stroke-width': 1.2,
      'stroke-dasharray': '4 6',
    })
  );
  ringGroup.appendChild(
    el('ellipse', {
      cx: center.x,
      cy: center.y,
      rx: 214,
      ry: 142,
      fill: 'none',
      stroke: '#d97706',
      'stroke-width': 1.6,
      'stroke-dasharray': '7 5',
      opacity: '0.78',
    })
  );
  ringGroup.appendChild(
    el('ellipse', {
      cx: center.x,
      cy: center.y,
      rx: 106,
      ry: 72,
      fill: 'none',
      stroke: '#e11d48',
      'stroke-width': 1.3,
      'stroke-dasharray': '5 4',
      opacity: '0.62',
    })
  );

  // 环线说明标注（避开密集站点并加白色描边保可读性）
  const haloStyle = 'paint-order: stroke; stroke: #fafbfd; stroke-width: 3.8px; stroke-linejoin: round;';
  ringGroup.appendChild(
    el('text', { x: center.x, y: center.y - 78, fill: '#be123c', 'font-size': 10.5, 'font-weight': '600', 'text-anchor': 'middle', style: haloStyle }, '内环高溢价区')
  );
  ringGroup.appendChild(
    el('text', { x: center.x - 122, y: center.y - 128, fill: '#b45309', 'font-size': 11, 'font-weight': '700', 'text-anchor': 'middle', style: haloStyle }, '黄金中环性价比带')
  );
  ringGroup.appendChild(
    el('text', { x: center.x - 275, y: center.y - 134, fill: '#94a3b8', 'font-size': 10.5, 'font-weight': '500', 'text-anchor': 'middle', style: haloStyle }, '外环线')
  );
  svgEl.appendChild(ringGroup);

  const evalMap = new Map(evalResult.all.map((e) => [e.station.id, e]));
  const coordMap = new Map();
  for (const item of evalResult.all) {
    coordMap.set(item.station.id, project(item.station.lat, item.station.lng));
  }

  // 地铁网络基础骨架
  const edgesGroup = el('g', { opacity: '0.35' });
  for (const [u, v, line] of METRO_EDGES) {
    const p1 = coordMap.get(u);
    const p2 = coordMap.get(v);
    if (!p1 || !p2) continue;
    edgesGroup.appendChild(
      el('line', {
        x1: p1.x,
        y1: p1.y,
        x2: p2.x,
        y2: p2.y,
        stroke: LINE_COLORS[line] || '#94a3b8',
        'stroke-width': 2,
        'stroke-linecap': 'round',
      })
    );
  }
  svgEl.appendChild(edgesGroup);

  // 高亮当前选中站点分别前往 A / B 公司的真实地铁路径
  const selectedEval = evalMap.get(selectedStationId) || evalResult.recommendations.golden;
  const routeLayer = el('g');

  const drawRoute = (pathStations, color) => {
    if (!pathStations || pathStations.length < 2) return;
    const d = pathStations
      .map((id) => coordMap.get(id))
      .filter(Boolean)
      .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
      .join(' ');
    routeLayer.appendChild(
      el('path', {
        d,
        fill: 'none',
        stroke: color,
        'stroke-width': 6.5,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        opacity: '0.18',
      })
    );
    routeLayer.appendChild(
      el('path', {
        d,
        fill: 'none',
        stroke: color,
        'stroke-width': 2.6,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        'stroke-dasharray': '7 5',
        class: 'animated-route',
      })
    );
  };

  drawRoute(selectedEval.routeA.pathStations, '#0284c7');
  drawRoute(selectedEval.routeB.pathStations, '#7c3aed');
  svgEl.appendChild(routeLayer);

  const costs = evalResult.all.map((e) => e.totalCost);
  const minCost = Math.min(...costs);
  const maxCost = Math.max(...costs);
  const costRange = Math.max(1, maxCost - minCost);

  const midpointId = evalResult.recommendations.midpoint.station.id;
  const goldenId = evalResult.recommendations.golden.station.id;
  const workAId = evalResult.workA.id;
  const workBId = evalResult.workB.id;

  const labelStations = new Set([
    workAId,
    workBId,
    selectedEval.station.id,
    goldenId,
    midpointId,
    evalResult.recommendations.cheapest.station.id,
    '人民广场',
    '陆家嘴',
    '徐家汇',
    '张江高科',
    '虹桥火车站',
    '五角场',
    '北新泾',
    '金沙江路',
    '同济大学',
    '龙阳路',
  ]);

  const nodesGroup = el('g');
  for (const item of evalResult.all) {
    const st = item.station;
    const p = coordMap.get(st.id);
    const t = (item.totalCost - minCost) / costRange;
    const fill = costToHeatColor(t);

    const isSelected = st.id === selectedEval.station.id;
    const isMidpoint = st.id === midpointId;
    const isWorkA = st.id === workAId;
    const isWorkB = st.id === workBId;

    const g = el('g', { style: 'cursor:pointer', tabindex: '0', role: 'button', 'aria-label': `${st.name}，综合月成本 ${item.totalCost} 元` });

    if (isSelected) {
      g.appendChild(
        el('circle', {
          cx: p.x,
          cy: p.y,
          r: 14,
          fill: 'rgba(15, 118, 110, 0.12)',
          stroke: '#0f766e',
          'stroke-width': 2,
        })
      );
    } else if (isMidpoint) {
      g.appendChild(
        el('circle', {
          cx: p.x,
          cy: p.y,
          r: 11.5,
          fill: 'rgba(225, 29, 72, 0.08)',
          stroke: '#be123c',
          'stroke-width': 1.5,
          'stroke-dasharray': '3 2',
        })
      );
    }

    const r = isSelected ? 7.2 : isWorkA || isWorkB ? 6.5 : st.isCBD ? 5.6 : 4.6;
    g.appendChild(
      el('circle', {
        cx: p.x,
        cy: p.y,
        r,
        fill: item.meetsConstraints ? fill : '#cbd5e1',
        stroke: '#ffffff',
        'stroke-width': isSelected || isWorkA || isWorkB ? 2.4 : 1.6,
        opacity: item.meetsConstraints || isSelected || isMidpoint ? '1' : '0.65',
      })
    );

    if (labelStations.has(st.id)) {
      g.appendChild(
        el(
          'text',
          {
            x: p.x,
            y: p.y - r - 6,
            fill: isSelected ? '#0f766e' : isMidpoint ? '#be123c' : '#1e293b',
            'font-size': isSelected || isWorkA || isWorkB ? 11.5 : 10,
            'font-weight': isSelected || isWorkA || isWorkB ? '700' : '600',
            'text-anchor': 'middle',
            style: 'paint-order: stroke; stroke: #fafbfd; stroke-width: 3.6px; stroke-linejoin: round;',
          },
          st.name
        )
      );
    }

    if (isWorkA) {
      const by = p.y + r + 12;
      g.appendChild(el('rect', { x: p.x - 19, y: by - 9, width: 38, height: 15, rx: 4, fill: '#0284c7' }));
      g.appendChild(el('text', { x: p.x, y: by + 1.5, fill: '#ffffff', 'font-size': 9, 'font-weight': '700', 'text-anchor': 'middle' }, 'A 公司'));
    }
    if (isWorkB) {
      const by = p.y + r + (isWorkA ? 29 : 12);
      g.appendChild(el('rect', { x: p.x - 19, y: by - 9, width: 38, height: 15, rx: 4, fill: '#7c3aed' }));
      g.appendChild(el('text', { x: p.x, y: by + 1.5, fill: '#ffffff', 'font-size': 9, 'font-weight': '700', 'text-anchor': 'middle' }, 'B 公司'));
    }

    g.addEventListener('click', () => callbacks.onSelect?.(st.id));
    g.addEventListener('keydown', (evt) => {
      if (evt.key === 'Enter' || evt.key === ' ') {
        evt.preventDefault();
        callbacks.onSelect?.(st.id);
      }
    });
    g.addEventListener('mouseenter', (evt) => callbacks.onHover?.(item, evt));
    g.addEventListener('mouseleave', () => callbacks.onLeave?.());

    nodesGroup.appendChild(g);
  }
  svgEl.appendChild(nodesGroup);
}

/**
 * 渲染浅色图谱版帕累托前沿散点图
 */
export function renderParetoChart(svgEl, evalResult, selectedStationId, onSelect) {
  const W = 540;
  const H = 264;
  svgEl.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svgEl.innerHTML = '';

  const pad = { top: 24, right: 24, bottom: 40, left: 58 };
  const plotW = W - pad.left - pad.right;
  const plotH = H - pad.top - pad.bottom;

  const items = evalResult.all;
  const minX = Math.max(15, Math.min(...items.map((d) => d.totalCommuteMin)) - 6);
  const maxX = Math.max(...items.map((d) => d.totalCommuteMin)) + 6;
  const minY = Math.max(2000, Math.min(...items.map((d) => d.cashCost)) - 400);
  const maxY = Math.max(...items.map((d) => d.cashCost)) + 500;

  const sx = (v) => pad.left + ((v - minX) / (maxX - minX)) * plotW;
  const sy = (v) => pad.top + plotH - ((v - minY) / (maxY - minY)) * plotH;

  // 网格与刻度
  for (let i = 0; i <= 4; i++) {
    const valY = minY + ((maxY - minY) * i) / 4;
    const y = sy(valY);
    svgEl.appendChild(el('line', { x1: pad.left, y1: y, x2: W - pad.right, y2: y, stroke: '#edf1f7', 'stroke-width': 1 }));
    svgEl.appendChild(
      el('text', { x: pad.left - 8, y: y + 3.5, fill: '#64748b', 'font-size': 10.5, 'text-anchor': 'end' }, `¥${Math.round(valY / 100) * 100}`)
    );
  }
  for (let i = 0; i <= 4; i++) {
    const valX = minX + ((maxX - minX) * i) / 4;
    const x = sx(valX);
    svgEl.appendChild(el('line', { x1: x, y1: pad.top, x2: x, y2: pad.top + plotH, stroke: '#edf1f7', 'stroke-width': 1 }));
    svgEl.appendChild(
      el('text', { x, y: H - 20, fill: '#64748b', 'font-size': 10.5, 'text-anchor': 'middle' }, `${Math.round(valX)} 分`)
    );
  }

  // 坐标轴底线
  svgEl.appendChild(el('line', { x1: pad.left, y1: pad.top + plotH, x2: W - pad.right, y2: pad.top + plotH, stroke: '#cbd5e1', 'stroke-width': 1.2 }));
  svgEl.appendChild(el('line', { x1: pad.left, y1: pad.top, x2: pad.left, y2: pad.top + plotH, stroke: '#cbd5e1', 'stroke-width': 1.2 }));

  svgEl.appendChild(el('text', { x: pad.left + plotW / 2, y: H - 4, fill: '#475569', 'font-size': 11, 'font-weight': '600', 'text-anchor': 'middle' }, '两人早高峰单程通勤合计（分钟）'));
  svgEl.appendChild(
    el('text', { x: 14, y: pad.top + plotH / 2, fill: '#475569', 'font-size': 11, 'font-weight': '600', 'text-anchor': 'middle', transform: `rotate(-90 14 ${pad.top + plotH / 2})` }, '月现金支出（元）')
  );

  // 帕累托非支配边界线
  const frontier = evalResult.paretoFrontier;
  if (frontier.length >= 2) {
    const dPath = frontier
      .map((d, i) => `${i === 0 ? 'M' : 'L'} ${sx(d.totalCommuteMin).toFixed(1)} ${sy(d.cashCost).toFixed(1)}`)
      .join(' ');
    svgEl.appendChild(
      el('path', {
        d: dPath,
        fill: 'none',
        stroke: '#0f766e',
        'stroke-width': 2,
        'stroke-dasharray': '5 3',
        opacity: '0.85',
      })
    );
  }

  const midpointId = evalResult.recommendations.midpoint.station.id;
  const selId = selectedStationId || evalResult.recommendations.golden.station.id;

  for (const d of items) {
    const cx = sx(d.totalCommuteMin);
    const cy = sy(d.cashCost);
    const isSel = d.station.id === selId;
    const isMid = d.station.id === midpointId;

    const dot = el('circle', {
      cx,
      cy,
      r: isSel ? 7 : isMid ? 6 : d.isPareto ? 4.8 : 3.5,
      fill: isSel ? '#d97706' : isMid ? '#be123c' : d.isPareto ? '#0f766e' : '#94a3b8',
      stroke: '#ffffff',
      'stroke-width': isSel || isMid ? 2 : 1,
      opacity: isSel || isMid || d.isPareto ? '1' : '0.6',
      style: 'cursor:pointer',
    });
    dot.appendChild(el('title', {}, `${d.station.name} | 现金 ¥${d.cashCost}/月 | 两人合计 ${d.totalCommuteMin} 分钟`));
    dot.addEventListener('click', () => onSelect?.(d.station.id));
    svgEl.appendChild(dot);

    if (isSel || isMid) {
      const anchor = cx < pad.left + 85 ? 'start' : cx > W - pad.right - 85 ? 'end' : 'middle';
      const labelX = anchor === 'start' ? cx + 4 : anchor === 'end' ? cx - 4 : cx;
      svgEl.appendChild(
        el(
          'text',
          {
            x: labelX,
            y: cy - 11,
            fill: isSel ? '#b45309' : '#be123c',
            'font-size': 10.5,
            'font-weight': '700',
            'text-anchor': anchor,
            style: 'paint-order: stroke; stroke: #ffffff; stroke-width: 3px;',
          },
          isMid ? `折中对照：${d.station.name}` : `当前查看：${d.station.name}`
        )
      );
    }
  }
}

/**
 * 瑞士编辑风 3:4 竖版 PNG 分享海报生成器（纯矢量几何绘制，零 Emoji）
 */
export function renderSharePoster(canvas, { mode, evalResult, selectedEval, fairSplit, auditResult }) {
  const W = 720;
  const H = 960;
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  // 纸白底板
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, W, H);

  // 顶部深墨色刊头
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, W, 132);

  // 刊头矢量雷达图标
  ctx.save();
  ctx.strokeStyle = '#5eead4';
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.arc(66, 66, 18, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(66, 66, 9, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(66, 66);
  ctx.lineTo(79, 53);
  ctx.stroke();
  ctx.restore();

  ctx.fillStyle = '#ffffff';
  ctx.font = '700 24px "Plus Jakarta Sans", "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText('折中费雷达', 100, 62);
  ctx.fillStyle = '#94a3b8';
  ctx.font = '500 16px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText('上海双人租房选址与公平分摊报告', 100, 92);

  const drawBox = (x, y, w, h, border = '#e2e8f0', fill = '#ffffff', topAccent = null) => {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 14);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = border;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    if (topAccent) {
      ctx.fillStyle = topAccent;
      ctx.fillRect(x + 1, y + 1, w - 2, 5);
    }
  };

  if (mode === 'audit' && auditResult) {
    ctx.fillStyle = '#0f172a';
    ctx.font = '700 30px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(`${auditResult.fullResult.workA.name}  ×  ${auditResult.fullResult.workB.name}`, 44, 192);

    drawBox(44, 218, W - 88, 224, '#fecdd3', '#fff1f2', '#be123c');
    ctx.fillStyle = '#be123c';
    ctx.font = '700 18px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(`现住「${auditResult.current.station.name}」 · 折中费评级 ${auditResult.grade}`, 72, 264);

    ctx.fillStyle = '#0f172a';
    ctx.font = '800 58px "Plus Jakarta Sans", "PingFang SC", sans-serif';
    ctx.fillText(`每月多花 ¥${auditResult.monthlyWasteTotal.toLocaleString()}`, 72, 344);

    ctx.fillStyle = '#9f1239';
    ctx.font = '600 19px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(`一年折合多支出 ¥${auditResult.yearlyWasteTotal.toLocaleString()}（约 ${auditResult.equivalents.iphones} 台手机 / ${auditResult.equivalents.japanTrips} 次双人游）`, 72, 402);

    drawBox(44, 468, W - 88, 232, '#99f6e4', '#ffffff', '#0f766e');
    ctx.fillStyle = '#0f766e';
    ctx.font = '700 19px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(`黄金中环止损替代站`, 72, 514);

    ctx.fillStyle = '#0f172a';
    ctx.font = '800 42px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(auditResult.golden.station.name, 72, 570);

    ctx.fillStyle = '#475569';
    ctx.font = '500 20px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(`基准月租 ¥${auditResult.golden.rent.toLocaleString()} · 综合成本 ¥${auditResult.golden.totalCost.toLocaleString()}/月`, 72, 616);
    ctx.fillText(`A 通勤 ${auditResult.golden.routeA.minutes} 分钟（${auditResult.golden.routeA.summary}）`, 72, 652);
    ctx.fillText(`B 通勤 ${auditResult.golden.routeB.minutes} 分钟（${auditResult.golden.routeB.summary}）`, 72, 682);

    drawBox(44, 726, W - 88, 152, '#e2e8f0', '#ffffff');
    ctx.fillStyle = '#334155';
    ctx.font = '500 19px "PingFang SC", "Microsoft YaHei", sans-serif';
    wrapText(ctx, `诊断结论：${auditResult.verdictDesc}`, 72, 774, W - 144, 32);
  } else {
    const mid = evalResult.recommendations.midpoint;
    const tax = evalResult.compromiseTax.monthlyTotal;
    const tier = QUALITY_TIERS[evalResult.config.quality]?.short || '标准一居';

    ctx.fillStyle = '#0f172a';
    ctx.font = '700 28px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(`${evalResult.workA.name}  ×  ${evalResult.workB.name}（${tier}）`, 44, 188);

    // 主推荐卡片
    drawBox(44, 214, W - 88, 236, '#fde68a', '#ffffff', '#d97706');
    ctx.fillStyle = '#b45309';
    ctx.font = '700 18px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText('黄金中环推荐站', 72, 258);

    ctx.fillStyle = '#0f172a';
    ctx.font = '800 48px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(selectedEval.station.name, 72, 320);

    ctx.fillStyle = '#0f766e';
    ctx.font = '800 28px "Plus Jakarta Sans", "PingFang SC", sans-serif';
    ctx.fillText(`基准月租 ¥${selectedEval.rent.toLocaleString()}   综合成本 ¥${selectedEval.totalCost.toLocaleString()}/月`, 72, 372);

    ctx.fillStyle = '#475569';
    ctx.font = '500 18px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(`A：${selectedEval.routeA.minutes} 分钟（${selectedEval.routeA.summary}）  |  B：${selectedEval.routeB.minutes} 分钟（${selectedEval.routeB.summary}）`, 72, 416);

    // 折中费警示卡
    drawBox(44, 474, W - 88, 124, '#fecdd3', '#fff1f2', '#be123c');
    ctx.fillStyle = '#be123c';
    ctx.font = '700 20px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(`避开住中间「${mid.station.name}」：每月少花折中费 ¥${tax.toLocaleString()}`, 72, 524);
    ctx.fillStyle = '#881337';
    ctx.font = '500 18px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(`按年累计省下 ¥${(tax * 12).toLocaleString()}，不再为地理居中支付内环溢价`, 72, 566);

    // 帕累托公平分摊卡
    drawBox(44, 622, W - 88, 256, '#99f6e4', '#f0fdfa', '#0f766e');
    ctx.fillStyle = '#0f766e';
    ctx.font = '700 20px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText('帕累托公平房租分摊方案', 72, 668);

    ctx.fillStyle = '#0f172a';
    ctx.font = '800 28px "Plus Jakarta Sans", "PingFang SC", sans-serif';
    ctx.fillText(`A 承担 ¥${fairSplit.payA.toLocaleString()} (${fairSplit.ratioA}%)   /   B 承担 ¥${fairSplit.payB.toLocaleString()} (${fairSplit.ratioB}%)`, 72, 722);

    ctx.fillStyle = '#115e59';
    ctx.font = '500 18px "PingFang SC", "Microsoft YaHei", sans-serif';
    wrapText(ctx, fairSplit.persuasionText, 72, 766, W - 144, 30);
  }

  // 底部图例落款
  ctx.fillStyle = '#64748b';
  ctx.font = '500 15px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText('数据口径：上海地铁早高峰拓扑模型 + 64 站基准月租 · 折中费雷达', 44, H - 32);
}

function wrapText(ctx, text, x, y, maxWidth, lineHeight) {
  let line = '';
  let cy = y;
  for (const ch of text) {
    const testLine = line + ch;
    if (ctx.measureText(testLine).width > maxWidth && line.length > 0) {
      ctx.fillText(line, x, cy);
      line = ch;
      cy += lineHeight;
    } else {
      line = testLine;
    }
  }
  if (line) ctx.fillText(line, x, cy);
}
