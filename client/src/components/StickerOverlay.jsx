import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Clock,
  Copy,
  Layers,
  Palette,
  Plus,
  RotateCw,
  Shapes,
  Trash2,
  X
} from 'lucide-react';

export const STICKER_COLORS = [
  { name: 'Đỏ nổi', hex: '#ef4444' },
  { name: 'Cam', hex: '#f97316' },
  { name: 'Vàng', hex: '#eab308' },
  { name: 'Xanh lá', hex: '#22c55e' },
  { name: 'Ngọc lam', hex: '#06b6d4' },
  { name: 'Xanh dương', hex: '#3b82f6' },
  { name: 'Tím', hex: '#8b5cf6' },
  { name: 'Hồng', hex: '#ec4899' },
  { name: 'Trắng', hex: '#ffffff' },
  { name: 'Đen', hex: '#0f172a' }
];

export const STICKER_CATALOG = [
  // 1. Tứ giác & Hình khoanh vùng
  {
    type: 'rect',
    category: 'shapes',
    label: 'Chữ nhật khoanh',
    defaultW: 24,
    defaultH: 14,
    defaultColor: '#ef4444',
    defaultFill: 0.08,
    defaultStroke: 4,
    defaultText: ''
  },
  {
    type: 'rect_rounded',
    category: 'shapes',
    label: 'Tứ giác bo góc',
    defaultW: 24,
    defaultH: 14,
    defaultColor: '#3b82f6',
    defaultFill: 0.12,
    defaultStroke: 4,
    defaultText: ''
  },
  {
    type: 'rect_dashed',
    category: 'shapes',
    label: 'Khung nét đứt',
    defaultW: 26,
    defaultH: 16,
    defaultColor: '#eab308',
    defaultFill: 0.05,
    defaultStroke: 4,
    defaultText: ''
  },
  {
    type: 'highlight_box',
    category: 'shapes',
    label: 'Khung tô sáng',
    defaultW: 24,
    defaultH: 12,
    defaultColor: '#eab308',
    defaultFill: 0.32,
    defaultStroke: 3,
    defaultText: ''
  },
  {
    type: 'diamond',
    category: 'shapes',
    label: 'Hình thoi',
    defaultW: 16,
    defaultH: 18,
    defaultColor: '#f97316',
    defaultFill: 0.14,
    defaultStroke: 4,
    defaultText: ''
  },
  {
    type: 'trapezoid',
    category: 'shapes',
    label: 'Hình thang nhãn',
    defaultW: 24,
    defaultH: 12,
    defaultColor: '#8b5cf6',
    defaultFill: 0.25,
    defaultStroke: 4,
    defaultText: ''
  },
  {
    type: 'ellipse',
    category: 'shapes',
    label: 'Hình tròn / Elip',
    defaultW: 18,
    defaultH: 18,
    defaultColor: '#ef4444',
    defaultFill: 0.08,
    defaultStroke: 4,
    defaultText: ''
  },
  {
    type: 'blur_box',
    category: 'shapes',
    label: 'Làm mờ Blur',
    defaultW: 22,
    defaultH: 8,
    defaultColor: '#94a3b8',
    defaultFill: 0.14,
    defaultStroke: 1,
    defaultBlur: 14,
    defaultText: ''
  },
  {
    type: 'redact_box',
    category: 'shapes',
    label: 'Khung che đặc',
    defaultW: 22,
    defaultH: 8,
    defaultColor: '#0f172a',
    defaultFill: 0.92,
    defaultStroke: 2,
    defaultText: 'Đã che thông tin'
  },

  // 2. Mũi tên & Con trỏ
  {
    type: 'arrow_right',
    category: 'arrows',
    label: 'Mũi tên phải',
    defaultW: 16,
    defaultH: 9,
    defaultColor: '#ef4444',
    defaultFill: 0.95,
    defaultStroke: 2,
    defaultText: ''
  },
  {
    type: 'arrow_left',
    category: 'arrows',
    label: 'Mũi tên trái',
    defaultW: 16,
    defaultH: 9,
    defaultColor: '#ef4444',
    defaultFill: 0.95,
    defaultStroke: 2,
    defaultText: ''
  },
  {
    type: 'arrow_down',
    category: 'arrows',
    label: 'Mũi tên xuống',
    defaultW: 9,
    defaultH: 18,
    defaultColor: '#f97316',
    defaultFill: 0.95,
    defaultStroke: 2,
    defaultText: ''
  },
  {
    type: 'arrow_up',
    category: 'arrows',
    label: 'Mũi tên lên',
    defaultW: 9,
    defaultH: 18,
    defaultColor: '#22c55e',
    defaultFill: 0.95,
    defaultStroke: 2,
    defaultText: ''
  },
  {
    type: 'arrow_diag',
    category: 'arrows',
    label: 'Mũi tên chéo',
    defaultW: 14,
    defaultH: 16,
    defaultColor: '#ef4444',
    defaultFill: 0.95,
    defaultStroke: 2,
    defaultText: ''
  },
  {
    type: 'focus_ring',
    category: 'arrows',
    label: 'Tâm điểm bấm',
    defaultW: 12,
    defaultH: 20,
    defaultColor: '#ef4444',
    defaultFill: 0.12,
    defaultStroke: 4,
    defaultText: ''
  },
  {
    type: 'cursor_click',
    category: 'arrows',
    label: 'Chuột Click',
    defaultW: 11,
    defaultH: 18,
    defaultColor: '#3b82f6',
    defaultFill: 0.95,
    defaultStroke: 3,
    defaultText: ''
  },
  {
    type: 'hand_tap',
    category: 'arrows',
    label: 'Bàn tay chạm',
    defaultW: 11,
    defaultH: 18,
    defaultColor: '#f97316',
    defaultFill: 0.95,
    defaultStroke: 3,
    defaultText: ''
  },
  {
    type: 'curved_arrow',
    category: 'arrows',
    label: 'Mũi tên cong',
    defaultW: 14,
    defaultH: 20,
    defaultColor: '#ef4444',
    defaultFill: 0.95,
    defaultStroke: 3,
    defaultText: ''
  },
  {
    type: 'swipe_scroll',
    category: 'arrows',
    label: 'Cuộn lên / xuống',
    defaultW: 9,
    defaultH: 18,
    defaultColor: '#06b6d4',
    defaultFill: 0.95,
    defaultStroke: 3,
    defaultText: ''
  },

  // 3. Nhãn bước & Biểu tượng
  {
    type: 'step_badge',
    category: 'badges',
    label: 'Huy hiệu Bước',
    defaultW: 16,
    defaultH: 9,
    defaultColor: '#ef4444',
    defaultFill: 0.95,
    defaultStroke: 3,
    defaultText: 'Bước 1'
  },
  {
    type: 'callout_label',
    category: 'badges',
    label: 'Thẻ chú thích',
    defaultW: 26,
    defaultH: 10,
    defaultColor: '#3b82f6',
    defaultFill: 0.94,
    defaultStroke: 3,
    defaultText: 'Bấm vào đây'
  },
  {
    type: 'speech_bubble',
    category: 'badges',
    label: 'Bong bóng nhắc',
    defaultW: 26,
    defaultH: 14,
    defaultColor: '#8b5cf6',
    defaultFill: 0.94,
    defaultStroke: 3,
    defaultText: 'Lưu ý thao tác'
  },
  {
    type: 'check_badge',
    category: 'badges',
    label: 'Dấu tích ✓',
    defaultW: 9,
    defaultH: 15,
    defaultColor: '#22c55e',
    defaultFill: 0.94,
    defaultStroke: 3,
    defaultText: ''
  },
  {
    type: 'cross_badge',
    category: 'badges',
    label: 'Dấu X ✕',
    defaultW: 9,
    defaultH: 15,
    defaultColor: '#ef4444',
    defaultFill: 0.94,
    defaultStroke: 3,
    defaultText: ''
  },
  {
    type: 'warning_badge',
    category: 'badges',
    label: 'Cảnh báo !',
    defaultW: 10,
    defaultH: 16,
    defaultColor: '#eab308',
    defaultFill: 0.95,
    defaultStroke: 3,
    defaultText: '!'
  },
  {
    type: 'tip_badge',
    category: 'badges',
    label: 'Mẹo hay',
    defaultW: 18,
    defaultH: 9,
    defaultColor: '#06b6d4',
    defaultFill: 0.95,
    defaultStroke: 3,
    defaultText: 'Mẹo hay'
  },
  {
    type: 'star_badge',
    category: 'badges',
    label: 'Ngôi sao nổi bật',
    defaultW: 10,
    defaultH: 17,
    defaultColor: '#eab308',
    defaultFill: 0.96,
    defaultStroke: 3,
    defaultText: ''
  },
  {
    type: 'magnifier_badge',
    category: 'badges',
    label: 'Kính lúp 🔍',
    defaultW: 12,
    defaultH: 20,
    defaultColor: '#4f46e5',
    defaultFill: 0.95,
    defaultStroke: 3,
    defaultText: ''
  },
  {
    type: 'bulb_badge',
    category: 'badges',
    label: 'Bóng đèn Ý tưởng',
    defaultW: 11,
    defaultH: 19,
    defaultColor: '#eab308',
    defaultFill: 0.95,
    defaultStroke: 3,
    defaultText: ''
  },
  {
    type: 'keycap_badge',
    category: 'badges',
    label: 'Phím tắt / Nút',
    defaultW: 15,
    defaultH: 10,
    defaultColor: '#3b82f6',
    defaultFill: 0.95,
    defaultStroke: 3,
    defaultText: 'Enter'
  }
];

function hexToRgbaCss(hex, alpha) {
  const clean = String(hex || '#ef4444').replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  if (full.length !== 6) return `rgba(239,68,68,${alpha})`;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

export function safeUuid() {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    globalThis.crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0'));
    return `${hex.slice(0, 4).join('')}-${hex.slice(4, 6).join('')}-${hex.slice(6, 8).join('')}-${hex.slice(8, 10).join('')}-${hex.slice(10, 16).join('')}`;
  }
  return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function createStickerFromTemplate(tpl, { startSec = 0, endSec = 4, xPct, yPct } = {}) {
  const safeW = tpl.defaultW;
  const safeH = tpl.defaultH;
  const x = xPct !== undefined ? Math.max(0, Math.min(100 - safeW, xPct - safeW / 2)) : (100 - safeW) / 2;
  const y = yPct !== undefined ? Math.max(0, Math.min(100 - safeH, yPct - safeH / 2)) : (100 - safeH) / 2;

  return {
    id: safeUuid(),
    type: tpl.type,
    startSec: Number(Math.max(0, startSec).toFixed(2)),
    endSec: Number(Math.max(startSec + 0.5, endSec).toFixed(2)),
    xPct: Number(x.toFixed(2)),
    yPct: Number(y.toFixed(2)),
    wPct: safeW,
    hPct: safeH,
    color: tpl.defaultColor,
    textColor: '#ffffff',
    fontSize: 14,
    strokeWidth: tpl.defaultStroke,
    fillOpacity: tpl.defaultFill,
    blurAmount: tpl.defaultBlur ?? 14,
    borderRadius: 10,
    rotation: 0,
    text: tpl.defaultText
  };
}

function getStickerTextInsetClass(type) {
  if (type === 'speech_bubble') return 'inset-x-0 top-[3%] bottom-[23%]';
  if (type === 'warning_badge') return 'inset-x-0 top-[24%] bottom-[6%]';
  if (type === 'keycap_badge') return 'inset-x-0 top-[4%] bottom-[18%]';
  return 'inset-0';
}

export function StickerSvgGraphic({ sticker, isIconPreview = false, hideText = false }) {
  const color = sticker.color || '#ef4444';
  const textColor = sticker.textColor || '#ffffff';
  const rawStroke = Number(sticker.strokeWidth ?? 4);
  const strokeW = isIconPreview ? Math.min(5, Math.max(1.5, rawStroke)) : Math.max(0, rawStroke);
  const fillAlpha = Math.max(0, Math.min(1, Number(sticker.fillOpacity ?? 0.12)));
  const fill = fillAlpha > 0 ? hexToRgbaCss(color, fillAlpha) : 'none';
  const label = String(sticker.text ?? '');
  const type = sticker.type;
  const isDarkColor = String(color).toLowerCase() === '#0f172a' || String(color).toLowerCase() === '#000000';
  const contrastOutline =
    fillAlpha <= 0.1 ? color : isDarkColor ? 'rgba(255,255,255,0.85)' : 'rgba(15,23,42,0.85)';
  const badgeOutline = fillAlpha <= 0.1 ? color : 'rgba(255,255,255,0.92)';
  const activeStroke = (c) => (strokeW > 0 ? c : 'none');

  const renderShape = () => {
    switch (type) {
      case 'rect':
        return (
          <rect
            x="4"
            y="4"
            width="92"
            height="92"
            fill={fill}
            stroke={activeStroke(color)}
            strokeWidth={strokeW}
            vectorEffect="non-scaling-stroke"
          />
        );
      case 'rect_rounded':
        return (
          <rect
            x="4"
            y="4"
            width="92"
            height="92"
            rx="14"
            ry="14"
            fill={fill}
            stroke={activeStroke(color)}
            strokeWidth={strokeW}
            vectorEffect="non-scaling-stroke"
          />
        );
      case 'rect_dashed':
        return (
          <rect
            x="4"
            y="4"
            width="92"
            height="92"
            fill={fill}
            stroke={activeStroke(color)}
            strokeWidth={strokeW}
            strokeDasharray="10 6"
            vectorEffect="non-scaling-stroke"
          />
        );
      case 'highlight_box':
        return (
          <rect
            x="4"
            y="4"
            width="92"
            height="92"
            rx="12"
            ry="12"
            fill={fill}
            stroke={activeStroke(color)}
            strokeWidth={strokeW}
            vectorEffect="non-scaling-stroke"
          />
        );
      case 'diamond':
        return (
          <polygon
            points="50,4 96,50 50,96 4,50"
            fill={fill}
            stroke={activeStroke(color)}
            strokeWidth={strokeW}
            vectorEffect="non-scaling-stroke"
          />
        );
      case 'trapezoid':
        return (
          <polygon
            points="18,4 82,4 96,96 4,96"
            fill={fill}
            stroke={activeStroke(color)}
            strokeWidth={strokeW}
            vectorEffect="non-scaling-stroke"
          />
        );
      case 'ellipse':
        return (
          <ellipse
            cx="50"
            cy="50"
            rx="46"
            ry="46"
            fill={fill}
            stroke={activeStroke(color)}
            strokeWidth={strokeW}
            vectorEffect="non-scaling-stroke"
          />
        );
      case 'blur_box':
        if (isIconPreview) {
          return (
            <>
              <rect
                x="4"
                y="12"
                width="92"
                height="76"
                rx="14"
                ry="14"
                fill="rgba(148,163,184,0.28)"
                stroke={color}
                strokeWidth="3"
                strokeDasharray="7 5"
              />
              {/* Checker/mosaic blur hint inside icon preview */}
              <rect x="16" y="26" width="16" height="16" rx="3" fill="#e2e8f0" opacity="0.55" />
              <rect x="36" y="26" width="16" height="16" rx="3" fill="#94a3b8" opacity="0.7" />
              <rect x="56" y="26" width="16" height="16" rx="3" fill="#e2e8f0" opacity="0.45" />
              <rect x="24" y="48" width="16" height="16" rx="3" fill="#94a3b8" opacity="0.6" />
              <rect x="44" y="48" width="16" height="16" rx="3" fill="#e2e8f0" opacity="0.55" />
              <rect x="64" y="48" width="16" height="16" rx="3" fill="#94a3b8" opacity="0.45" />
            </>
          );
        }
        return (
          <rect
            x="2"
            y="2"
            width="96"
            height="96"
            rx="8"
            ry="8"
            fill="none"
            stroke={activeStroke(color)}
            strokeWidth={strokeW}
            vectorEffect="non-scaling-stroke"
          />
        );
      case 'redact_box':
        return (
          <rect
            x="2"
            y="2"
            width="96"
            height="96"
            rx="8"
            ry="8"
            fill={fill}
            stroke={activeStroke(badgeOutline)}
            strokeWidth={strokeW}
            vectorEffect="non-scaling-stroke"
          />
        );
      case 'arrow_right':
        return (
          <polygon
            points="4,36 62,36 62,14 96,50 62,86 62,64 4,64"
            fill={fill}
            stroke={activeStroke(contrastOutline)}
            strokeWidth={strokeW}
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        );
      case 'arrow_left':
        return (
          <polygon
            points="96,36 38,36 38,14 4,50 38,86 38,64 96,64"
            fill={fill}
            stroke={activeStroke(contrastOutline)}
            strokeWidth={strokeW}
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        );
      case 'arrow_down':
        return (
          <polygon
            points="36,4 64,4 64,62 86,62 50,96 14,62 36,62"
            fill={fill}
            stroke={activeStroke(contrastOutline)}
            strokeWidth={strokeW}
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        );
      case 'arrow_up':
        return (
          <polygon
            points="36,96 64,96 64,38 86,38 50,4 14,38 36,38"
            fill={fill}
            stroke={activeStroke(contrastOutline)}
            strokeWidth={strokeW}
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        );
      case 'arrow_diag':
        return (
          <polygon
            points="16,6 76,66 90,52 94,94 52,90 66,76 6,16"
            fill={fill}
            stroke={activeStroke(contrastOutline)}
            strokeWidth={strokeW}
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        );
      case 'focus_ring':
        return (
          <>
            <circle
              cx="50"
              cy="50"
              r="44"
              fill={fill}
              stroke={activeStroke(color)}
              strokeWidth={strokeW}
              vectorEffect="non-scaling-stroke"
            />
            <circle
              cx="50"
              cy="50"
              r="24"
              fill="none"
              stroke={activeStroke(color)}
              strokeWidth={Math.max(1, strokeW * 0.7)}
              vectorEffect="non-scaling-stroke"
            />
            <circle cx="50" cy="50" r="7" fill={color} />
          </>
        );
      case 'cursor_click':
        return (
          <g transform="translate(34, 34)">
            <circle
              cx="0"
              cy="0"
              r="18"
              fill="none"
              stroke={activeStroke(color)}
              strokeWidth={Math.max(1.5, strokeW * 0.95)}
              vectorEffect="non-scaling-stroke"
              className="vv-click-ripple-1"
            />
            <circle
              cx="0"
              cy="0"
              r="18"
              fill="none"
              stroke={activeStroke(color)}
              strokeWidth={Math.max(1, strokeW * 0.7)}
              vectorEffect="non-scaling-stroke"
              className="vv-click-ripple-2"
            />
            <g className="vv-cursor-press">
              <polygon
                points="0,0 12,54 25,39 47,61 57,51 35,29 51,16"
                fill={fill}
                stroke={activeStroke(badgeOutline)}
                strokeWidth={strokeW}
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            </g>
          </g>
        );
      case 'hand_tap':
        return (
          <>
            {/* Figma-designed tap wave arcs above tilted index fingertip */}
            <path
              d="M 27.3,16.4 C 32.8,7.0 46.1,4.7 54.7,12.5"
              fill="none"
              stroke={activeStroke(color)}
              strokeWidth={Math.max(1.5, strokeW * 1.15)}
              strokeLinecap="round"
              opacity="0.82"
              vectorEffect="non-scaling-stroke"
            />
            <path
              d="M 33.6,21.9 C 36.7,16.4 44.5,14.8 49.2,19.5"
              fill="none"
              stroke={activeStroke(color)}
              strokeWidth={Math.max(1.5, strokeW * 1.15)}
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
            {/* Figma-designed natural human tapping hand silhouette */}
            <path
              d="M 50.78,89.84 C 47.66,85.94 41.41,82.03 36.72,77.34 L 22.66,62.5 C 19.53,59.38 20.31,55.47 23.44,53.91 C 26.56,52.34 29.69,53.91 32.03,56.25 L 38.28,62.5 L 35.16,34.38 C 34.38,30.47 36.72,27.34 39.84,27.34 C 43.75,26.56 46.09,29.69 46.88,33.59 L 50,50.78 L 50.78,48.44 C 51.56,44.53 54.69,42.97 57.81,43.75 C 61.72,43.75 64.06,46.88 64.06,50.78 C 65.63,47.66 67.97,46.88 71.09,47.66 C 74.22,48.44 75.78,50.78 75.78,53.91 C 78.91,51.56 82.03,53.91 82.81,57.81 L 84.38,65.63 C 85.16,71.88 82.03,77.34 78.91,81.25 L 79.69,87.5 C 70.31,91.41 60.16,92.97 50.78,89.84 Z"
              fill={fill}
              stroke={activeStroke(contrastOutline)}
              strokeWidth={strokeW}
              strokeLinejoin="round"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
            {strokeW > 0 && (
              <path
                d="M 50,50.78 L 52.34,60.16 M 64.06,50.78 L 65.63,59.38 M 75.78,53.91 L 76.56,60.94"
                fill="none"
                stroke={contrastOutline}
                strokeWidth={Math.max(1.2, strokeW * 0.85)}
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
            )}
          </>
        );
      case 'curved_arrow':
        return (
          <g transform="scale(0.78125)">
            <path
              d="M18 19C61 14 91 40 98 77L113 67L110 111L71 94L84 86C77 57 53 35 19 33L18 19Z"
              fill={fill}
              stroke={activeStroke(contrastOutline)}
              strokeWidth={strokeW}
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          </g>
        );
      case 'swipe_scroll':
        return (
          <g transform="scale(0.78125)">
            <path
              d="M64 10L80 26H70V34H58V26H48L64 10Z"
              fill={fill}
              stroke={activeStroke(contrastOutline)}
              strokeWidth={strokeW}
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
            <path
              d="M80 59C80 50.1634 72.8366 43 64 43C55.1634 43 48 50.1634 48 59V69C48 77.8366 55.1634 85 64 85C72.8366 85 80 77.8366 80 69V59Z"
              fill={fill}
              stroke={activeStroke(contrastOutline)}
              strokeWidth={strokeW}
              vectorEffect="non-scaling-stroke"
            />
            <path
              d="M58 94H70V102H80L64 118L48 102H58V94Z"
              fill={fill}
              stroke={activeStroke(contrastOutline)}
              strokeWidth={strokeW}
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          </g>
        );
      case 'step_badge':
      case 'callout_label':
      case 'tip_badge':
        return (
          <rect
            x="3"
            y="3"
            width="94"
            height="94"
            rx={type === 'step_badge' ? '44' : '16'}
            ry={type === 'step_badge' ? '44' : '16'}
            fill={fill}
            stroke={activeStroke(badgeOutline)}
            strokeWidth={strokeW}
            vectorEffect="non-scaling-stroke"
          />
        );
      case 'speech_bubble':
        return (
          <path
            d="M 16,3 H 84 Q 97,3 97,16 V 64 Q 97,77 84,77 H 42 L 15,96 L 24,77 H 16 Q 3,77 3,64 V 16 Q 3,3 16,3 Z"
            fill={fill}
            stroke={activeStroke(badgeOutline)}
            strokeWidth={strokeW}
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        );
      case 'check_badge':
        return (
          <>
            <circle
              cx="50"
              cy="50"
              r="46"
              fill={fill}
              stroke={activeStroke(badgeOutline)}
              strokeWidth={strokeW}
              vectorEffect="non-scaling-stroke"
            />
            <polyline points="26,52 43,69 75,32" fill="none" stroke={textColor} strokeWidth="9" strokeLinecap="round" strokeLinejoin="round" />
          </>
        );
      case 'cross_badge':
        return (
          <>
            <circle
              cx="50"
              cy="50"
              r="46"
              fill={fill}
              stroke={activeStroke(badgeOutline)}
              strokeWidth={strokeW}
              vectorEffect="non-scaling-stroke"
            />
            <line x1="30" y1="30" x2="70" y2="70" stroke={textColor} strokeWidth="9" strokeLinecap="round" />
            <line x1="70" y1="30" x2="30" y2="70" stroke={textColor} strokeWidth="9" strokeLinecap="round" />
          </>
        );
      case 'warning_badge':
        return (
          <polygon
            points="50,4 96,94 4,94"
            fill={fill}
            stroke={activeStroke(badgeOutline)}
            strokeWidth={strokeW}
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        );
      case 'star_badge':
        return (
          <polygon
            points="50,4 62,36 96,36 69,57 79,92 50,71 21,92 31,57 4,36 38,36"
            fill={fill}
            stroke={activeStroke(badgeOutline)}
            strokeWidth={strokeW}
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        );
      case 'magnifier_badge':
        return (
          <g transform="scale(0.78125)">
            <path
              d="M77 65L112 100C116 104 116 108 112 112C108 116 104 116 100 112L65 77L77 65Z"
              fill={fill}
              stroke={activeStroke(contrastOutline)}
              strokeWidth={strokeW}
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
            <path
              d="M49 84C68.33 84 84 68.33 84 49C84 29.67 68.33 14 49 14C29.67 14 14 29.67 14 49C14 68.33 29.67 84 49 84Z"
              fill={fill}
              stroke={activeStroke(contrastOutline)}
              strokeWidth={strokeW}
              vectorEffect="non-scaling-stroke"
            />
            <circle
              cx="49"
              cy="49"
              r="24"
              fill="rgba(224,231,255,0.88)"
              stroke={activeStroke(contrastOutline)}
              strokeWidth={Math.max(1, strokeW * 0.8)}
              vectorEffect="non-scaling-stroke"
            />
            <path
              d="M34 45C35 38 40 33 47 33"
              fill="none"
              stroke="#ffffff"
              strokeWidth={Math.max(2, strokeW * 1.25)}
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          </g>
        );
      case 'bulb_badge':
        return (
          <g transform="scale(0.78125)">
            <path
              d="M64 10V20M30 21L37 28M98 21L91 28"
              fill="none"
              stroke={activeStroke(color)}
              strokeWidth={Math.max(2, strokeW * 1.15)}
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
            <path
              d="M52 91V86C52 77 36 72 36 55C36 39.5 48.5 30 64 30C79.5 30 92 39.5 92 55C92 72 76 77 76 86V91H52Z"
              fill={fill}
              stroke={activeStroke(contrastOutline)}
              strokeWidth={strokeW}
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
            <path
              d="M64 89V67M64 67L55 58M64 67L73 58"
              fill="none"
              stroke={contrastOutline}
              strokeWidth={Math.max(1.5, strokeW * 0.9)}
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
            <path
              d="M52 91H76V106C76 111 71 115 64 115C57 115 52 111 52 106V91Z"
              fill="#d9e0e5"
              stroke={activeStroke(contrastOutline)}
              strokeWidth={strokeW}
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
            <path
              d="M53 100H75"
              fill="none"
              stroke={contrastOutline}
              strokeWidth={Math.max(1.5, strokeW * 0.85)}
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          </g>
        );
      case 'keycap_badge':
        return (
          <>
            <rect
              x="3"
              y="10"
              width="94"
              height="87"
              rx="16"
              ry="16"
              fill={isDarkColor ? 'rgba(0,0,0,0.9)' : 'rgba(15,23,42,0.55)'}
              stroke={activeStroke(contrastOutline)}
              strokeWidth={strokeW}
              vectorEffect="non-scaling-stroke"
            />
            <rect
              x="3"
              y="3"
              width="94"
              height="79"
              rx="15"
              ry="15"
              fill={fill}
              stroke={activeStroke(badgeOutline)}
              strokeWidth={strokeW}
              vectorEffect="non-scaling-stroke"
            />
          </>
        );
      default:
        return (
          <rect
            x="4"
            y="4"
            width="92"
            height="92"
            fill={fill}
            stroke={activeStroke(color)}
            strokeWidth={strokeW}
            vectorEffect="non-scaling-stroke"
          />
        );
    }
  };

  const blurPx = Math.max(2, Math.min(40, Number(sticker.blurAmount ?? 14)));
  const radiusPx = Math.max(0, Math.min(48, Number(sticker.borderRadius ?? 8)));

  return (
    <div className="relative w-full h-full select-none">
      {!isIconPreview && type === 'blur_box' && (
        <div
          style={{
            backdropFilter: `blur(${blurPx}px)`,
            WebkitBackdropFilter: `blur(${blurPx}px)`,
            backgroundColor: fillAlpha > 0 ? hexToRgbaCss(color, fillAlpha) : 'transparent',
            borderRadius: `${radiusPx}px`
          }}
          className="absolute inset-0 pointer-events-none"
        />
      )}
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="relative w-full h-full overflow-visible">
        {renderShape()}
      </svg>
      {!isIconPreview && !hideText && label.trim() !== '' && (
        <div
          style={{ color: textColor }}
          className={`absolute ${getStickerTextInsetClass(type)} flex items-center justify-center px-2 text-center font-bold leading-tight pointer-events-none`}
        >
          <span
            style={{ fontSize: `${Math.max(8, Math.min(64, Number(sticker.fontSize || 14)))}px` }}
            className="drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)] break-words whitespace-pre-wrap"
          >
            {label}
          </span>
        </div>
      )}
    </div>
  );
}

const RESIZE_HANDLES = [
  { dir: 'nw', cls: '-top-1.5 -left-1.5 cursor-nwse-resize' },
  { dir: 'n', cls: '-top-1.5 left-1/2 -translate-x-1/2 cursor-ns-resize' },
  { dir: 'ne', cls: '-top-1.5 -right-1.5 cursor-nesw-resize' },
  { dir: 'e', cls: 'top-1/2 -right-1.5 -translate-y-1/2 cursor-ew-resize' },
  { dir: 'se', cls: '-bottom-1.5 -right-1.5 cursor-nwse-resize' },
  { dir: 's', cls: '-bottom-1.5 left-1/2 -translate-x-1/2 cursor-ns-resize' },
  { dir: 'sw', cls: '-bottom-1.5 -left-1.5 cursor-nesw-resize' },
  { dir: 'w', cls: 'top-1/2 -left-1.5 -translate-y-1/2 cursor-ew-resize' }
];

/**
 * Interactive video canvas overlay supporting HTML5 Drag-Drop insertion,
 * smooth drag-to-move, and 8-direction resize handles directly over the video frame.
 */
export function VideoStickerCanvas({
  stickers,
  activeTimeSec,
  selectedStickerId,
  onSelectSticker,
  onUpdateSticker,
  onDropNewSticker,
  disabled = false,
  readOnly = false
}) {
  const overlayRef = useRef(null);
  const [dragOp, setDragOp] = useState(null);
  const [editingStickerId, setEditingStickerId] = useState(null);
  const [isDropTarget, setIsDropTarget] = useState(false);
  const [isCatalogDragging, setIsCatalogDragging] = useState(false);

  useEffect(() => {
    if (editingStickerId && editingStickerId !== selectedStickerId) {
      setEditingStickerId(null);
    }
  }, [selectedStickerId, editingStickerId]);

  useEffect(() => {
    const onWindowDragStart = (e) => {
      if (e.dataTransfer?.types?.includes('application/x-vietvoice-sticker')) {
        setIsCatalogDragging(true);
      }
    };
    const onWindowDragEnd = () => {
      setIsCatalogDragging(false);
      setIsDropTarget(false);
    };
    window.addEventListener('dragstart', onWindowDragStart);
    window.addEventListener('dragend', onWindowDragEnd);
    window.addEventListener('drop', onWindowDragEnd);
    return () => {
      window.removeEventListener('dragstart', onWindowDragStart);
      window.removeEventListener('dragend', onWindowDragEnd);
      window.removeEventListener('drop', onWindowDragEnd);
    };
  }, []);

  const visibleStickers = useMemo(() => {
    return (stickers || []).filter((s) => {
      if (s.id === editingStickerId) return true;
      return activeTimeSec >= Number(s.startSec || 0) && activeTimeSec <= Number(s.endSec || 0);
    });
  }, [stickers, activeTimeSec, editingStickerId]);

  useEffect(() => {
    if (!dragOp) return;

    function handlePointerMove(e) {
      const rect = overlayRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0 || rect.height <= 0) return;
      const dxPct = ((e.clientX - dragOp.startX) / rect.width) * 100;
      const dyPct = ((e.clientY - dragOp.startY) / rect.height) * 100;
      const orig = dragOp.orig;

      if (dragOp.mode === 'move') {
        const nextX = Math.max(0, Math.min(100 - orig.wPct, orig.xPct + dxPct));
        const nextY = Math.max(0, Math.min(100 - orig.hPct, orig.yPct + dyPct));
        onUpdateSticker(orig.id, {
          xPct: Number(nextX.toFixed(2)),
          yPct: Number(nextY.toFixed(2))
        });
        return;
      }

      // 8-direction resize
      const dir = dragOp.dir;
      let x = orig.xPct;
      let y = orig.yPct;
      let w = orig.wPct;
      let h = orig.hPct;
      const minSize = 3;

      if (dir.includes('e')) {
        w = Math.max(minSize, Math.min(100 - x, orig.wPct + dxPct));
      }
      if (dir.includes('s')) {
        h = Math.max(minSize, Math.min(100 - y, orig.hPct + dyPct));
      }
      if (dir.includes('w')) {
        const maxLeft = orig.xPct + orig.wPct - minSize;
        x = Math.max(0, Math.min(maxLeft, orig.xPct + dxPct));
        w = orig.xPct + orig.wPct - x;
      }
      if (dir.includes('n')) {
        const maxTop = orig.yPct + orig.hPct - minSize;
        y = Math.max(0, Math.min(maxTop, orig.yPct + dyPct));
        h = orig.yPct + orig.hPct - y;
      }

      onUpdateSticker(orig.id, {
        xPct: Number(x.toFixed(2)),
        yPct: Number(y.toFixed(2)),
        wPct: Number(w.toFixed(2)),
        hPct: Number(h.toFixed(2))
      });
    }

    function handlePointerUp() {
      setDragOp(null);
    }

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, [dragOp, onUpdateSticker]);

  if (disabled) return null;

  return (
    <div
      ref={overlayRef}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('application/x-vietvoice-sticker')) {
          e.preventDefault();
          setIsDropTarget(true);
        }
      }}
      onDragLeave={() => setIsDropTarget(false)}
      onDrop={(e) => {
        setIsDropTarget(false);
        const rawType = e.dataTransfer.getData('application/x-vietvoice-sticker');
        if (!rawType) return;
        e.preventDefault();
        const rect = overlayRef.current?.getBoundingClientRect();
        if (!rect) return;
        const xPct = Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100));
        const yPct = Math.max(0, Math.min(100, ((e.clientY - rect.top) / rect.height) * 100));
        onDropNewSticker(rawType, { xPct, yPct });
      }}
      className={`absolute inset-0 z-10 ${
        isCatalogDragging ? 'pointer-events-auto' : 'pointer-events-none'
      } ${
        isDropTarget ? 'ring-2 ring-inset ring-indigo-400 bg-indigo-500/15' : ''
      }`}
    >
      {visibleStickers.map((stk) => {
        const isSel = !readOnly && stk.id === selectedStickerId;
        const isEditing = !readOnly && stk.id === editingStickerId;

        return (
          <div
            key={stk.id}
            onPointerDown={(e) => {
              if (readOnly || isEditing) return;
              e.stopPropagation();
              onSelectSticker(stk.id);
              setDragOp({
                mode: 'move',
                startX: e.clientX,
                startY: e.clientY,
                orig: { ...stk }
              });
            }}
            onDoubleClick={(e) => {
              if (readOnly) return;
              e.stopPropagation();
              setDragOp(null);
              onSelectSticker(stk.id);
              setEditingStickerId(stk.id);
            }}
            title={readOnly || isEditing ? undefined : 'Kéo để di chuyển • Bấm đúp để sửa chữ trực tiếp'}
            style={{
              left: `${stk.xPct}%`,
              top: `${stk.yPct}%`,
              width: `${stk.wPct}%`,
              height: `${stk.hPct}%`,
              transform: stk.rotation ? `rotate(${stk.rotation}deg)` : undefined
            }}
            className={`absolute ${
              readOnly ? 'pointer-events-none' : `pointer-events-auto ${isEditing ? 'cursor-text' : 'cursor-move'}`
            } ${
              isSel ? 'ring-1 ring-white/90 shadow-[0_0_0_1px_rgba(99,102,241,0.9)] z-20' : 'z-10'
            }`}
          >
            <StickerSvgGraphic sticker={stk} hideText={isEditing} />

            {isEditing && (
              <div className={`absolute ${getStickerTextInsetClass(stk.type)} flex items-center justify-center px-2`}>
                <textarea
                  autoFocus
                  rows={Math.max(1, String(stk.text ?? '').split('\n').length)}
                  value={stk.text ?? ''}
                  onFocus={(e) => e.target.select()}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => e.stopPropagation()}
                  onDoubleClick={(e) => e.stopPropagation()}
                  onChange={(e) => onUpdateSticker(stk.id, { text: e.target.value })}
                  onBlur={() => setEditingStickerId(null)}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === 'Escape' || (e.key === 'Enter' && !e.shiftKey)) {
                      e.preventDefault();
                      setEditingStickerId(null);
                    }
                  }}
                  style={{
                    color: stk.textColor || '#ffffff',
                    fontSize: `${Math.max(8, Math.min(64, Number(stk.fontSize || 14)))}px`
                  }}
                  className="w-full max-h-full bg-transparent text-center font-bold leading-tight resize-none outline-none drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]"
                />
              </div>
            )}

            {isSel &&
              RESIZE_HANDLES.map((h) => (
                <div
                  key={h.dir}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    setDragOp({
                      mode: 'resize',
                      dir: h.dir,
                      startX: e.clientX,
                      startY: e.clientY,
                      orig: { ...stk }
                    });
                  }}
                  className={`absolute w-3 h-3 rounded-sm bg-white border-2 border-indigo-600 shadow ${h.cls}`}
                />
              ))}
          </div>
        );
      })}
    </div>
  );
}

/**
 * Left Sidebar Panel: Sticker Palette (drag or click to add), Selected Sticker Customizer,
 * and Applied Stickers List.
 */
export function StickerSidebarPanel({
  stickers,
  selectedStickerId,
  activeSegment,
  playheadSec,
  videoDurationSec,
  canInsertSticker = true,
  onAddSticker,
  onSelectSticker,
  onUpdateSticker,
  onDuplicateSticker,
  onDeleteSticker,
  onSeekToSec
}) {
  const [category, setCategory] = useState('all');
  const panelTopRef = useRef(null);

  const filteredCatalog = useMemo(() => {
    if (category === 'all') return STICKER_CATALOG;
    return STICKER_CATALOG.filter((item) => item.category === category);
  }, [category]);

  const selectedSticker = useMemo(
    () => (stickers || []).find((s) => s.id === selectedStickerId) || null,
    [stickers, selectedStickerId]
  );

  useEffect(() => {
    if (selectedStickerId && panelTopRef.current) {
      const scrollParent = panelTopRef.current.closest('[data-sticker-scroll="1"]');
      if (scrollParent) {
        scrollParent.scrollTo({ top: 0, behavior: 'smooth' });
      }
    }
  }, [selectedStickerId]);

  return (
    <div ref={panelTopRef} className="flex flex-col gap-3">
      {/* 1. Sticker Catalog */}
      <div className="order-2 bg-slate-900 border border-slate-800 rounded-2xl p-3.5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-white flex items-center gap-1.5">
            <Shapes className="w-4 h-4 text-indigo-400" />
            Bộ Sticker & Hình Khoanh
          </h3>
          <span className="text-[10px] text-slate-400">
            {canInsertSticker ? 'Kéo vào video hoặc bấm' : 'Cần có script trước'}
          </span>
        </div>

        {!canInsertSticker && (
          <div className="bg-amber-500/10 border border-amber-500/30 text-amber-300 text-[11px] rounded-lg px-2.5 py-1.5 leading-snug">
            Vui lòng dán kịch bản và bấm <strong>Phân tích</strong> (hoặc <strong>+ Thêm đoạn tại đây</strong>) trước khi chèn sticker.
          </div>
        )}

        <div className="flex flex-wrap gap-1">
          {[
            { id: 'all', label: 'Tất cả' },
            { id: 'shapes', label: 'Tứ giác & Khoanh' },
            { id: 'arrows', label: 'Mũi tên' },
            { id: 'badges', label: 'Nhãn & Icon' }
          ].map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setCategory(c.id)}
              className={`px-2 py-1 rounded-md text-[11px] font-medium transition ${
                category === c.id
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-950 text-slate-400 hover:text-white border border-slate-800'
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-3 gap-1.5 max-h-[290px] overflow-y-auto pr-1">
          {filteredCatalog.map((tpl) => {
            const previewSticker = {
              type: tpl.type,
              color: tpl.defaultColor,
              textColor: '#ffffff',
              fillOpacity: tpl.defaultFill,
              strokeWidth: 4,
              text: ''
            };
            return (
              <button
                key={tpl.type}
                type="button"
                disabled={!canInsertSticker}
                draggable={canInsertSticker}
                onDragStart={(e) => {
                  if (!canInsertSticker) {
                    e.preventDefault();
                    return;
                  }
                  e.dataTransfer.setData('application/x-vietvoice-sticker', tpl.type);
                  e.dataTransfer.effectAllowed = 'copy';
                }}
                onClick={() => canInsertSticker && onAddSticker(tpl.type)}
                title={
                  canInsertSticker
                    ? `Kéo thả vào video hoặc bấm để chèn "${tpl.label}"`
                    : 'Cần có kịch bản phân đoạn trước khi chèn sticker'
                }
                className={`group bg-slate-950/90 border border-slate-800 rounded-xl p-2 flex flex-col items-center gap-1.5 transition ${
                  canInsertSticker
                    ? 'hover:bg-slate-800 hover:border-indigo-500/60 cursor-grab active:cursor-grabbing'
                    : 'opacity-40 cursor-not-allowed'
                }`}
              >
                <div className="w-9 h-7 flex items-center justify-center">
                  <StickerSvgGraphic sticker={previewSticker} isIconPreview />
                </div>
                <span className="text-[10px] text-slate-300 group-hover:text-white text-center leading-tight line-clamp-2">
                  {tpl.label}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 2. Selected Sticker Style & Timing Inspector (Always pinned above catalog when active so video stays in view) */}
      {selectedSticker && (
        <div className="order-1 bg-slate-900 border border-indigo-500/40 rounded-2xl p-3.5 space-y-3 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-indigo-300 flex items-center gap-1.5">
              <Palette className="w-3.5 h-3.5" />
              Tùy chỉnh Sticker đang chọn
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => onDuplicateSticker(selectedSticker)}
                title="Nhân bản sticker"
                className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300"
              >
                <Copy className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onDeleteSticker(selectedSticker.id)}
                title="Xóa sticker"
                className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-500/20 text-slate-400 hover:text-rose-300"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onSelectSticker(null)}
                title="Đóng bảng tùy chỉnh"
                className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Color Palette + Custom Picker */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>Màu sắc chính</span>
              <span className="font-mono text-slate-300">{selectedSticker.color}</span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {STICKER_COLORS.map((c) => (
                <button
                  key={c.hex}
                  type="button"
                  title={c.name}
                  onClick={() => onUpdateSticker(selectedSticker.id, { color: c.hex })}
                  style={{ backgroundColor: c.hex }}
                  className={`w-5 h-5 rounded-full border transition ${
                    selectedSticker.color?.toLowerCase() === c.hex
                      ? 'border-white scale-110 ring-2 ring-indigo-500'
                      : 'border-slate-700'
                  }`}
                />
              ))}
              <label
                title="Chọn màu tùy ý"
                className="w-5 h-5 rounded-full border border-dashed border-slate-500 flex items-center justify-center cursor-pointer overflow-hidden bg-slate-950 text-[10px] text-slate-300"
              >
                +
                <input
                  type="color"
                  value={selectedSticker.color || '#ef4444'}
                  onChange={(e) => onUpdateSticker(selectedSticker.id, { color: e.target.value })}
                  className="sr-only"
                />
              </label>
            </div>
          </div>

          {/* Label / Text Input + Text Color */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>Chữ trên hình / nhãn (tùy chọn)</span>
              <div className="flex items-center gap-1">
                {['#ffffff', '#0f172a', '#fde047'].map((tc) => (
                  <button
                    key={tc}
                    type="button"
                    onClick={() => onUpdateSticker(selectedSticker.id, { textColor: tc })}
                    style={{ backgroundColor: tc }}
                    title="Đổi màu chữ"
                    className={`w-3.5 h-3.5 rounded border ${
                      selectedSticker.textColor === tc ? 'border-indigo-400 scale-110' : 'border-slate-600'
                    }`}
                  />
                ))}
              </div>
            </div>
            <textarea
              rows={2}
              value={selectedSticker.text ?? ''}
              onChange={(e) => onUpdateSticker(selectedSticker.id, { text: e.target.value })}
              placeholder="Nhập chữ (hoặc bấm đúp trực tiếp lên hình trên video)..."
              className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-indigo-500 resize-none"
            />
            <div className="pt-0.5 text-[11px]">
              <div className="flex justify-between text-slate-400 mb-0.5">
                <span>Cỡ chữ sticker</span>
                <span className="font-mono text-indigo-300">{selectedSticker.fontSize ?? 14}px</span>
              </div>
              <input
                type="range"
                min="8"
                max="48"
                step="1"
                value={selectedSticker.fontSize ?? 14}
                onChange={(e) =>
                  onUpdateSticker(selectedSticker.id, { fontSize: Number(e.target.value) })
                }
                className="w-full accent-indigo-500"
              />
            </div>
          </div>

          {/* Blur Intensity (only for blur_box) */}
          {selectedSticker.type === 'blur_box' && (
            <div className="text-[11px]">
              <div className="flex justify-between text-slate-400 mb-0.5">
                <span>Mức độ làm mờ (Blur)</span>
                <span className="font-mono text-sky-300">{selectedSticker.blurAmount ?? 14}px</span>
              </div>
              <input
                type="range"
                min="2"
                max="36"
                step="1"
                value={selectedSticker.blurAmount ?? 14}
                onChange={(e) =>
                  onUpdateSticker(selectedSticker.id, { blurAmount: Number(e.target.value) })
                }
                className="w-full accent-sky-500"
              />
            </div>
          )}

          {/* Stroke Width, Fill Opacity & Rotation */}
          <div className="grid grid-cols-2 gap-2.5 text-[11px]">
            <div>
              <div className="flex justify-between text-slate-400 mb-0.5">
                <span>Độ dày viền</span>
                <span className="font-mono text-indigo-300">{selectedSticker.strokeWidth ?? 4}px</span>
              </div>
              <input
                type="range"
                min="0"
                max="14"
                step="1"
                value={selectedSticker.strokeWidth ?? 4}
                onChange={(e) =>
                  onUpdateSticker(selectedSticker.id, { strokeWidth: Number(e.target.value) })
                }
                className="w-full accent-indigo-500"
              />
            </div>

            <div>
              <div className="flex justify-between text-slate-400 mb-0.5">
                <span>Độ mờ nền</span>
                <span className="font-mono text-indigo-300">
                  {Math.round(Number(selectedSticker.fillOpacity ?? 0.12) * 100)}%
                </span>
              </div>
              <input
                type="range"
                min="0"
                max="1"
                step="0.05"
                value={selectedSticker.fillOpacity ?? 0.12}
                onChange={(e) =>
                  onUpdateSticker(selectedSticker.id, { fillOpacity: Number(e.target.value) })
                }
                className="w-full accent-indigo-500"
              />
            </div>
          </div>

          {/* Width / Height / Rotation fine tuning */}
          <div className="grid grid-cols-3 gap-2 text-[11px]">
            <div>
              <label className="block text-slate-400 mb-0.5">Rộng (%)</label>
              <input
                type="number"
                min="2"
                max="100"
                step="1"
                value={Math.round(selectedSticker.wPct)}
                onChange={(e) =>
                  onUpdateSticker(selectedSticker.id, { wPct: Number(e.target.value) })
                }
                className="w-full bg-slate-950 border border-slate-800 rounded px-2 py-1 text-white font-mono"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-0.5">Cao (%)</label>
              <input
                type="number"
                min="2"
                max="100"
                step="1"
                value={Math.round(selectedSticker.hPct)}
                onChange={(e) =>
                  onUpdateSticker(selectedSticker.id, { hPct: Number(e.target.value) })
                }
                className="w-full bg-slate-950 border border-slate-800 rounded px-2 py-1 text-white font-mono"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-0.5 flex items-center gap-1">
                <RotateCw className="w-3 h-3" /> Xoay (°)
              </label>
              <input
                type="number"
                min="-180"
                max="180"
                step="5"
                value={Math.round(selectedSticker.rotation || 0)}
                onChange={(e) =>
                  onUpdateSticker(selectedSticker.id, { rotation: Number(e.target.value) })
                }
                className="w-full bg-slate-950 border border-slate-800 rounded px-2 py-1 text-white font-mono"
              />
            </div>
          </div>

          {/* Timing Start / End */}
          <div className="border-t border-slate-800 pt-2.5 space-y-2">
            <div className="grid grid-cols-2 gap-2 text-[11px]">
              <div>
                <label className="block text-slate-400 mb-0.5">Hiện từ (giây)</label>
                <input
                  type="number"
                  min="0"
                  step="0.1"
                  value={selectedSticker.startSec}
                  onChange={(e) =>
                    onUpdateSticker(selectedSticker.id, {
                      startSec: Math.max(0, Number(e.target.value))
                    })
                  }
                  className="w-full bg-slate-950 border border-slate-800 rounded px-2 py-1 text-white font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-0.5">Ẩn lúc (giây)</label>
                <input
                  type="number"
                  min="0.2"
                  step="0.1"
                  value={selectedSticker.endSec}
                  onChange={(e) =>
                    onUpdateSticker(selectedSticker.id, {
                      endSec: Math.max(selectedSticker.startSec + 0.2, Number(e.target.value))
                    })
                  }
                  className="w-full bg-slate-950 border border-slate-800 rounded px-2 py-1 text-white font-mono"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {activeSegment && (
                <button
                  type="button"
                  onClick={() =>
                    onUpdateSticker(selectedSticker.id, {
                      startSec: Number((activeSegment.effectiveStartSec ?? activeSegment.startSec).toFixed(2)),
                      endSec: Number((activeSegment.effectiveEndSec ?? activeSegment.endSec).toFixed(2))
                    })
                  }
                  className="flex-1 bg-indigo-600/20 hover:bg-indigo-600/30 border border-indigo-500/30 text-indigo-300 text-[11px] py-1 px-2 rounded-md transition"
                >
                  Khớp đoạn #{activeSegment.index}
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  onUpdateSticker(selectedSticker.id, {
                    startSec: Number(playheadSec.toFixed(2)),
                    endSec: Number(
                      Math.min(videoDurationSec || playheadSec + 3.5, playheadSec + 3.5).toFixed(2)
                    )
                  })
                }
                className="flex-1 bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] py-1 px-2 rounded-md transition"
              >
                Tại đây (+3.5s)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 3. Placed Stickers List */}
      <div className="order-3 bg-slate-900 border border-slate-800 rounded-2xl p-3.5 space-y-2">
        <div className="flex items-center justify-between text-xs font-semibold text-white">
          <span className="flex items-center gap-1.5">
            <Layers className="w-3.5 h-3.5 text-indigo-400" />
            Sticker đã chèn ({(stickers || []).length})
          </span>
        </div>

        {(stickers || []).length === 0 ? (
          <p className="text-[11px] text-slate-500 py-2">
            Chưa có sticker nào. Hãy kéo hình tứ giác hoặc mũi tên ở trên thả thẳng lên video.
          </p>
        ) : (
          <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
            {stickers.map((stk, idx) => {
              const tpl = STICKER_CATALOG.find((t) => t.type === stk.type);
              const isSel = stk.id === selectedStickerId;
              return (
                <div
                  key={stk.id}
                  onClick={() => {
                    onSelectSticker(stk.id);
                    onSeekToSec(stk.startSec);
                  }}
                  className={`cursor-pointer rounded-lg border px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px] transition ${
                    isSel
                      ? 'bg-indigo-950/50 border-indigo-400'
                      : 'bg-slate-950/75 border-slate-800 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      style={{ backgroundColor: stk.color }}
                      className="w-2.5 h-2.5 rounded-full shrink-0 border border-white/40"
                    />
                    <span className="text-slate-200 truncate font-medium">
                      #{idx + 1} {stk.text || tpl?.label || stk.type}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0 text-slate-400 font-mono">
                    <Clock className="w-3 h-3" />
                    <span>
                      {stk.startSec.toFixed(1)}s–{stk.endSec.toFixed(1)}s
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
