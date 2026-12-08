// 统一线性 SVG 图标系统（Phosphor / Lucide 建筑制图风格，1.75px 描边，严格零 Emoji）
// 默认作为装饰性图标附带 aria-hidden="true"；纯图标按钮由外层 button 提供 aria-label

const ICON_PATHS = {
  radar: `
    <circle cx="12" cy="12" r="9"/>
    <circle cx="12" cy="12" r="4.5" stroke-dasharray="2.5 2"/>
    <path d="M12 12L17.5 6.5"/>
    <circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/>
  `,
  map: `
    <path d="M3 6.5L9 4l6 2.5L21 4v13.5L15 20l-6-2.5L3 20V6.5z"/>
    <path d="M9 4v13.5M15 6.5V20"/>
  `,
  activity: `
    <path d="M3 12h3.5l2.5-6.5L13 18l2.5-6H21"/>
  `,
  grid: `
    <rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/>
    <rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/>
    <rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/>
    <rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/>
  `,
  sparkles: `
    <path d="M12 3l1.7 5.3L19 10l-5.3 1.7L12 17l-1.7-5.3L5 10l5.3-1.7L12 3z"/>
    <path d="M19 15l.7 2.3L22 18l-2.3.7L19 21l-.7-2.3L16 18l2.3-.7L19 15z"/>
  `,
  sliders: `
    <path d="M4 7h9M17 7h3M4 17h3M11 17h9"/>
    <circle cx="15" cy="7" r="2"/>
    <circle cx="9" cy="17" r="2"/>
  `,
  train: `
    <rect x="5" y="3.5" width="14" height="13.5" rx="3"/>
    <path d="M5 10.5h14M8.5 14h.01M15.5 14h.01M8 17l-2 3.5M16 17l2 3.5M7.5 19.5h9"/>
  `,
  pin: `
    <path d="M12 21s6.5-5.6 6.5-11a6.5 6.5 0 1 0-13 0c0 5.4 6.5 11 6.5 11z"/>
    <circle cx="12" cy="10" r="2.2"/>
  `,
  scale: `
    <path d="M12 4v16M6 20h12M5 8h14"/>
    <path d="M5 8l-2.5 5.5a3 3 0 0 0 5 0L5 8zM19 8l-2.5 5.5a3 3 0 0 0 5 0L19 8z"/>
  `,
  wallet: `
    <path d="M4 7.5A2.5 2.5 0 0 1 6.5 5h11A2.5 2.5 0 0 1 20 7.5v9A2.5 2.5 0 0 1 17.5 19h-11A2.5 2.5 0 0 1 4 16.5v-9z"/>
    <path d="M15 12h5M15 10.5a1.5 1.5 0 0 0 0 3h5"/>
  `,
  alert: `
    <path d="M12 3.5L21 19.5H3L12 3.5z"/>
    <path d="M12 10v4.2M12 17h.01"/>
  `,
  award: `
    <circle cx="12" cy="9" r="5"/>
    <path d="M9.5 13.5L8 21l4-2.2L16 21l-1.5-7.5"/>
  `,
  clock: `
    <circle cx="12" cy="12" r="8.5"/>
    <path d="M12 7.5V12l3 2"/>
  `,
  building: `
    <path d="M4 20h16M6 20V5.5A1.5 1.5 0 0 1 7.5 4h9A1.5 1.5 0 0 1 18 5.5V20"/>
    <path d="M9.5 8h1M13.5 8h1M9.5 12h1M13.5 12h1M10.5 20v-4h3v4"/>
  `,
  check: `
    <path d="M5 12.5l4.5 4.5L19 7.5"/>
  `,
  x: `
    <path d="M6 6l12 12M18 6L6 18"/>
  `,
  info: `
    <circle cx="12" cy="12" r="8.5"/>
    <path d="M12 11v5M12 8h.01"/>
  `,
  image: `
    <rect x="3.5" y="4.5" width="17" height="15" rx="2"/>
    <circle cx="9" cy="9.5" r="1.5"/>
    <path d="M20.5 15.5l-4.8-4.5-6.2 6-2.5-2.2-3.5 3.2"/>
  `,
  download: `
    <path d="M12 4v11m0 0l-4-4m4 4l4-4M4.5 19.5h15"/>
  `,
  copy: `
    <rect x="9" y="9" width="11" height="11" rx="2"/>
    <path d="M6 15H5a1.5 1.5 0 0 1-1.5-1.5v-8A1.5 1.5 0 0 1 5 4h8a1.5 1.5 0 0 1 1.5 1.5V6"/>
  `,
  settings: `
    <circle cx="12" cy="12" r="3"/>
    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.6 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>
  `,
  refresh: `
    <path d="M4.5 12a7.5 7.5 0 0 1 13-5.1L20 9.5M19.5 12a7.5 7.5 0 0 1-13 5.1L4 14.5"/>
    <path d="M20 4.5v5h-5M4 19.5v-5h5"/>
  `,
  chevronDown: `
    <path d="M6 9l6 6 6-6"/>
  `,
  chevronRight: `
    <path d="M9 6l6 6-6 6"/>
  `,
  chart: `
    <path d="M4 19.5h16M5.5 19.5V5"/>
    <circle cx="9.5" cy="14" r="1.5"/>
    <circle cx="13.5" cy="10.5" r="1.5"/>
    <circle cx="18" cy="8" r="1.5"/>
    <path d="M9.5 14l4-3.5L18 8" stroke-dasharray="2 2"/>
  `,
  shield: `
    <path d="M12 3.5l7 3v5.5c0 4.5-3 7.5-7 8.5-4-1-7-4-7-8.5V6.5l7-3z"/>
    <path d="M9.5 12l1.8 1.8 3.7-3.8"/>
  `,
  message: `
    <path d="M4.5 6.5A2.5 2.5 0 0 1 7 4h10a2.5 2.5 0 0 1 2.5 2.5v7A2.5 2.5 0 0 1 17 16H9.5L5 19.5V16a2 2 0 0 1-.5-1.5v-8z"/>
  `,
};

export function icon(name, { size = 16, className = '', strokeWidth = 1.75 } = {}) {
  const body = ICON_PATHS[name] || ICON_PATHS.info;
  return `<svg class="ui-icon ${className}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}
