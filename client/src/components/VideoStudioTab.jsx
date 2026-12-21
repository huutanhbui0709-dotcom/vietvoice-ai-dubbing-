import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Captions,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clapperboard,
  Clock,
  Crosshair,
  Download,
  FileAudio,
  FileText,
  Film,
  FolderArchive,
  Layers,
  Loader2,
  Maximize2,
  Mic,
  Minimize2,
  Music,
  Pause,
  Play,
  Plus,
  Redo2,
  RefreshCw,
  RotateCcw,
  Scissors,
  Share2,
  Sliders,
  Snowflake,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
  Users,
  Volume2,
  Wand2,
  ZoomIn,
  ZoomOut
} from 'lucide-react';
import { CLIENT_TAB_ID, api, getStoredMemberName, getWorkspaceId, withAuthCode } from '../api';
import {
  STICKER_CATALOG,
  StickerSidebarPanel,
  VideoStickerCanvas,
  createStickerFromTemplate,
  safeUuid
} from './StickerOverlay';
import {
  computeTimelineScheduleClient,
  createSegmentAudioEngine
} from '../utils/segmentAudioEngine';

const ACTIVE_VIDEO_PROJECT_KEY = 'vietvoice_active_video_project_v1';
const VIDEO_SCRIPT_DRAFT_KEY = 'vietvoice_video_script_draft_v1';
const VIDEO_LAYOUT_KEY = 'vietvoice_video_layout_v1';

const DEFAULT_LAYOUT = {
  showLeft: true,
  showRight: true,
  showTools: true,
  leftWidth: 300,
  rightWidth: 380,
  dockHeight: 265,
  segListHeight: 540
};

function loadStoredLayout() {
  try {
    const parsed = JSON.parse(localStorage.getItem(VIDEO_LAYOUT_KEY) || '{}');
    return { ...DEFAULT_LAYOUT, ...parsed };
  } catch {
    return { ...DEFAULT_LAYOUT };
  }
}

const SAMPLE_SRT_PLACEHOLDER = `1
00:00:00,000 --> 00:00:03,000
Hướng dẫn sử dụng 5S Fieldvision. Đầu tiên, hãy đăng nhập tài khoản cửa hàng.

2
00:00:03,200 --> 00:00:07,500
Màn hình chính hiển thị đơn mới nhận bên trái và đơn đang xử lý bên phải.`;

function fmtTime(sec, withTenths = true) {
  const s = Math.max(0, Number(sec || 0));
  const m = Math.floor(s / 60);
  const rem = s - m * 60;
  return withTenths
    ? `${String(m).padStart(2, '0')}:${rem.toFixed(1).padStart(4, '0')}`
    : `${String(m).padStart(2, '0')}:${String(Math.floor(rem)).padStart(2, '0')}`;
}

function parseFlexibleTimeInput(str, fallback = 0) {
  const raw = String(str ?? '')
    .trim()
    .replace(/,/g, '.');
  if (!raw) return fallback;
  if (raw.includes(':')) {
    const parts = raw.split(':').map(Number);
    if (parts.some((n) => !Number.isFinite(n))) return fallback;
    if (parts.length === 3) return Number((parts[0] * 3600 + parts[1] * 60 + parts[2]).toFixed(2));
    if (parts.length === 2) return Number((parts[0] * 60 + parts[1]).toFixed(2));
  }
  const num = Number.parseFloat(raw);
  return Number.isFinite(num) ? Math.max(0, Number(num.toFixed(2))) : fallback;
}

function formatBytes(bytes) {
  if (!bytes) return '';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const SUBTITLE_TEXT_SWATCHES = ['#ffffff', '#fde047', '#67e8f9', '#86efac', '#f9a8d4', '#0f172a'];
const SUBTITLE_BG_SWATCHES = ['#000000', '#0f172a', '#1e1b4b', '#4c1d95', '#7f1d1d', '#ffffff'];

const SUBTITLE_STYLE_PRESETS = [
  {
    id: 'classic_dark',
    label: 'Nền đen chuẩn',
    patch: {
      subtitleTextColor: '#ffffff',
      subtitleBgColor: '#000000',
      subtitleBgOpacity: 0.75,
      subtitleOutlineColor: '#000000',
      subtitleOutlineWidth: 0,
      subtitleBold: true
    }
  },
  {
    id: 'yellow_clear',
    label: 'Vàng viền đen (Không nền)',
    patch: {
      subtitleTextColor: '#fde047',
      subtitleBgColor: '#000000',
      subtitleBgOpacity: 0,
      subtitleOutlineColor: '#000000',
      subtitleOutlineWidth: 3,
      subtitleBold: true
    }
  },
  {
    id: 'white_clear',
    label: 'Trắng viền đen (Không nền)',
    patch: {
      subtitleTextColor: '#ffffff',
      subtitleBgColor: '#000000',
      subtitleBgOpacity: 0,
      subtitleOutlineColor: '#000000',
      subtitleOutlineWidth: 3,
      subtitleBold: true
    }
  },
  {
    id: 'light_box',
    label: 'Hộp trắng chữ đen',
    patch: {
      subtitleTextColor: '#0f172a',
      subtitleBgColor: '#ffffff',
      subtitleBgOpacity: 0.92,
      subtitleOutlineColor: '#ffffff',
      subtitleOutlineWidth: 0,
      subtitleBold: true
    }
  },
  {
    id: 'indigo_box',
    label: 'Xanh Navy hiện đại',
    patch: {
      subtitleTextColor: '#ffffff',
      subtitleBgColor: '#1e1b4b',
      subtitleBgOpacity: 0.85,
      subtitleOutlineColor: '#000000',
      subtitleOutlineWidth: 0,
      subtitleBold: true
    }
  }
];

function hexToRgbaCss(hex, alpha = 1) {
  const clean = String(hex || '#000000').trim().replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return `rgba(0,0,0,${alpha})`;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${Math.max(0, Math.min(1, Number(alpha)))})`;
}

function resolveSubFontSize1080(cfg = {}) {
  const explicit = Number(cfg.subtitleFontSize);
  if (Number.isFinite(explicit) && explicit >= 18) return explicit;
  return cfg.subtitleSize === 'large' ? 54 : cfg.subtitleSize === 'small' ? 34 : 42;
}

function buildTextOutlineShadow(color = '#000000', width = 0) {
  const w = Number(width || 0);
  if (w <= 0) return 'none';
  const px = Math.max(1, Number((w * 0.75).toFixed(1)));
  return [
    `-${px}px -${px}px 0 ${color}`,
    `${px}px -${px}px 0 ${color}`,
    `-${px}px ${px}px 0 ${color}`,
    `${px}px ${px}px 0 ${color}`,
    `0 -${px}px 0 ${color}`,
    `0 ${px}px 0 ${color}`,
    `-${px}px 0 0 ${color}`,
    `${px}px 0 0 ${color}`,
    '0 2px 4px rgba(0,0,0,0.45)'
  ].join(', ');
}

function normalizeFreezesClient(freezeEffects, baseDur = Infinity) {
  const sorted = (freezeEffects || [])
    .filter((f) => f && Number(f.durationSec ?? (Number(f.endSec || 0) - Number(f.startSec || 0))) > 0.1)
    .map((f) => {
      const rawSrc = Number(f.sourceSec ?? f.startSec ?? 0);
      const sourceSec = Math.max(0, Number.isFinite(baseDur) ? Math.min(baseDur, rawSrc) : rawSrc);
      const rawDur =
        f.durationSec !== undefined
          ? Number(f.durationSec)
          : Math.max(0.5, Number(f.endSec || 0) - Number(f.startSec || 0));
      const durationSec = Math.max(0.3, Math.min(120, rawDur));
      return {
        ...f,
        sourceSec: Number(sourceSec.toFixed(2)),
        durationSec: Number(durationSec.toFixed(2))
      };
    })
    .sort((a, b) => a.sourceSec - b.sourceSec);

  let acc = 0;
  return sorted.map((f) => {
    const startSec = Number((f.sourceSec + acc).toFixed(2));
    const endSec = Number((startSec + f.durationSec).toFixed(2));
    acc += f.durationSec;
    return { ...f, startSec, endSec };
  });
}

function mapTimelineToSourceClient(timelineSec, normalizedFreezes) {
  const t = Math.max(0, Number(timelineSec || 0));
  let acc = 0;
  for (const fr of normalizedFreezes) {
    if (t < fr.startSec) {
      return { isFrozen: false, sourceSec: Math.max(0, t - acc), freeze: null, accBefore: acc };
    }
    if (t >= fr.startSec && t < fr.endSec) {
      return { isFrozen: true, sourceSec: fr.sourceSec, freeze: fr, accBefore: acc };
    }
    acc += fr.durationSec;
  }
  return { isFrozen: false, sourceSec: Math.max(0, t - acc), freeze: null, accBefore: acc };
}

function computeLiveZoomTransform(zoomEffects, timeSec) {
  const list = zoomEffects || [];
  let totalDz = 0;
  let fxWeighted = 0;
  let fyWeighted = 0;
  const t = Number(timeSec || 0);

  for (const z of list) {
    if (!z) continue;
    const t0 = Number(z.startSec || 0);
    const t1 = Math.max(t0 + 0.3, Number(z.endSec || t0 + 3));
    if (t < t0 || t > t1) continue;
    const ease = Math.max(0.05, Math.min((t1 - t0) * 0.48, Number(z.easeSec ?? 0.45)));
    const w = Math.max(0, Math.min(1, (t - t0) / ease, (t1 - t) / ease));
    const amp = Math.max(0.05, Math.min(3.0, Number(z.zoomScale ?? 1.6) - 1));
    const dz = amp * w;
    totalDz += dz;
    fxWeighted += dz * Math.max(0, Math.min(100, Number(z.focusX ?? 50)));
    fyWeighted += dz * Math.max(0, Math.min(100, Number(z.focusY ?? 50)));
  }

  if (totalDz <= 0.001) return { scale: 1, fx: 50, fy: 50 };
  return {
    scale: Math.min(4, 1 + totalDz),
    fx: fxWeighted / totalDz,
    fy: fyWeighted / totalDz
  };
}

export default function VideoStudioTab({ bootstrap, isActive = true }) {
  const [projectsList, setProjectsList] = useState([]);
  const [project, setProject] = useState(null);
  const [rawScript, setRawScript] = useState(
    () => localStorage.getItem(VIDEO_SCRIPT_DRAFT_KEY) || ''
  );
  const [showScriptBox, setShowScriptBox] = useState(true);
  const [editorToolTab, setEditorToolTab] = useState('timeline'); // 'timeline' | 'voice' | 'trim' | 'freeze' | 'zoom' | 'audio' | 'subtitles'

  const [uploadingVideo, setUploadingVideo] = useState(false);
  const [replacingVideo, setReplacingVideo] = useState(false);
  const [replaceNotice, setReplaceNotice] = useState(null); // { tone: 'ok' | 'warn', text: string }
  const [uploadingBgm, setUploadingBgm] = useState(false);
  const [parsingMode, setParsingMode] = useState(''); // '' | 'ai' | 'heuristic'
  const [parseInfo, setParseInfo] = useState(null);
  const [savingEdits, setSavingEdits] = useState(false);
  const [syncingAudio, setSyncingAudio] = useState(false);
  const [regeneratingSegId, setRegeneratingSegId] = useState(null);
  const [playingSegId, setPlayingSegId] = useState(null);
  const [exportingCapCut, setExportingCapCut] = useState(false);

  const [previewMode, setPreviewMode] = useState('sync'); // 'sync' | 'final'
  const [previewSpeed, setPreviewSpeed] = useState(1); // preview-only playbackRate; never affects exported MP4
  const [previewZoom, setPreviewZoom] = useState(1); // 1 = fit viewport, up to 3.5x for easy sticker/detail editing
  const [isViewportFullscreen, setIsViewportFullscreen] = useState(false);
  const [isVideoPlaying, setIsVideoPlaying] = useState(false);
  const [playheadSec, setPlayheadSec] = useState(0);
  const [smoothTimeSec, setSmoothTimeSec] = useState(0);
  const [timelineZoom, setTimelineZoom] = useState(1);
  const [collapseStickerLanes, setCollapseStickerLanes] = useState(false);
  const [selectedSegId, setSelectedSegId] = useState(null);
  const [selectedStickerId, setSelectedStickerId] = useState(null);
  const [selectedZoomId, setSelectedZoomId] = useState(null);
  const [pickingZoomId, setPickingZoomId] = useState(null);
  const [autoFollowList, setAutoFollowList] = useState(true);
  const [forceUploadStep, setForceUploadStep] = useState(false);
  const [undoStack, setUndoStack] = useState([]);
  const [redoStack, setRedoStack] = useState([]);
  const [errorMsg, setErrorMsg] = useState('');
  const [layout, setLayout] = useState(loadStoredLayout);
  const [resizingAxis, setResizingAxis] = useState('');
  const [timelineDrag, setTimelineDrag] = useState(null); // { kind, id, label, startSec, endSec }

  useEffect(() => {
    try {
      localStorage.setItem(VIDEO_LAYOUT_KEY, JSON.stringify(layout));
    } catch {}
  }, [layout]);

  function startLayoutDrag(kind, e) {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startY = e.clientY;
    const startVal =
      kind === 'left'
        ? layout.leftWidth
        : kind === 'right'
          ? layout.rightWidth
          : kind === 'dock'
            ? Number(layout.dockHeight || DEFAULT_LAYOUT.dockHeight)
            : layout.segListHeight;
    const isHoriz = kind === 'left' || kind === 'right';
    setResizingAxis(kind);
    const prevCursor = document.body.style.cursor;
    const prevSelect = document.body.style.userSelect;
    document.body.style.cursor = isHoriz ? 'col-resize' : 'row-resize';
    document.body.style.userSelect = 'none';

    const onMove = (ev) => {
      if (kind === 'left') {
        const next = Math.max(220, Math.min(540, Math.round(startVal + (ev.clientX - startX))));
        setLayout((prev) => ({ ...prev, leftWidth: next }));
      } else if (kind === 'right') {
        const next = Math.max(260, Math.min(720, Math.round(startVal - (ev.clientX - startX))));
        setLayout((prev) => ({ ...prev, rightWidth: next }));
      } else if (kind === 'dock') {
        // Splitter sits above the Bottom Dock: dragging UP increases dockHeight
        const next = Math.max(170, Math.min(520, Math.round(startVal - (ev.clientY - startY))));
        setLayout((prev) => ({ ...prev, dockHeight: next }));
      } else if (kind === 'seglist') {
        const next = Math.max(220, Math.min(1100, Math.round(startVal + (ev.clientY - startY))));
        setLayout((prev) => ({ ...prev, segListHeight: next }));
      }
    };

    const onUp = () => {
      setResizingAxis('');
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevSelect;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  const lastUndoTagRef = useRef({ key: '', time: 0 });

  const viewportRef = useRef(null);
  const stageScrollRef = useRef(null);
  const videoRef = useRef(null);
  const playheadRef = useRef(0);
  const audioEngineRef = useRef(null);
  const bgmAudioRef = useRef(null);
  const isVideoPlayingRef = useRef(false);
  const previewModeRef = useRef('sync');
  const previewSpeedRef = useRef(1);
  const segPreviewAudioRef = useRef(null);
  const videoInputRef = useRef(null);
  const replaceVideoInputRef = useRef(null);
  const scriptFileInputRef = useRef(null);
  const bgmInputRef = useRef(null);
  const segmentListRef = useRef(null);
  const segmentCardRefs = useRef(new Map());
  const timelineScrollRef = useRef(null);
  const timelineGridRef = useRef(null);
  const pendingTimelineScrollRef = useRef(null);
  const suppressTimelineClickRef = useRef(false);
  const rawScriptFocusedRef = useRef(false);
  const editingSegIdRef = useRef(null);
  const sseRef = useRef(null);
  const saveTimerRef = useRef(null);
  const saveSeqRef = useRef(0);
  const pendingPatchRef = useRef({});
  const mediaVersionRef = useRef(Date.now());
  const projectRef = useRef(null);
  const projectIdRef = useRef('');
  const prevProjectStatusRef = useRef('');
  const syncingAudioTimerRef = useRef(null);
  projectRef.current = project;
  isVideoPlayingRef.current = isVideoPlaying;
  previewModeRef.current = previewMode;
  previewSpeedRef.current = previewSpeed;

  function getSegmentAudioUrl(projectId, seg) {
    const segVer = encodeURIComponent(
      seg.audioKey ||
        `${seg.modelId || 'v'}_${Number(seg.rawDurationSec || 0).toFixed(2)}_${(seg.spokenText || '').length}`
    );
    return withAuthCode(`/api/video-projects/${projectId}/segments/${seg.id}/audio?v=${segVer}`);
  }

  function getAudioEngine() {
    if (!audioEngineRef.current) {
      audioEngineRef.current = createSegmentAudioEngine({
        buildUrl: (projectId, seg) => getSegmentAudioUrl(projectId, seg),
        getLiveState: () => {
          const curProj = projectRef.current;
          return {
            projectId: curProj?.id || '',
            playheadSec: playheadRef.current,
            isPlaying: isVideoPlayingRef.current && previewModeRef.current === 'sync',
            segments: curProj?.segments || [],
            volume: Math.max(0, Math.min(1, Number(curProj?.editorConfig?.voiceVolume ?? 1))),
            previewSpeed: previewSpeedRef.current || 1
          };
        }
      });
    }
    return audioEngineRef.current;
  }

  function syncBgmAudioAt(timeSec, playingOverride = null) {
    const bgm = bgmAudioRef.current;
    const curProj = projectRef.current;
    if (!bgm) return;
    const playing =
      playingOverride !== null
        ? Boolean(playingOverride) && previewModeRef.current === 'sync'
        : isVideoPlayingRef.current && previewModeRef.current === 'sync';
    const vol = Math.max(0, Math.min(1, Number(curProj?.editorConfig?.bgmVolume ?? 0.15)));
    if (!curProj?.hasBgm || previewModeRef.current !== 'sync' || !playing || vol <= 0.001) {
      if (!bgm.paused) bgm.pause();
      return;
    }
    bgm.volume = vol;
    bgm.preservesPitch = true;
    const rate = Math.max(0.25, Math.min(4.0, Number(previewSpeedRef.current || 1)));
    if (Math.abs(bgm.playbackRate - rate) > 0.01) {
      bgm.playbackRate = rate;
    }
    if (bgm.readyState >= 1 && Number.isFinite(bgm.duration) && bgm.duration > 0.1) {
      const targetT = ((Number(timeSec || 0) % bgm.duration) + bgm.duration) % bgm.duration;
      const rawDiff = Math.abs(bgm.currentTime - targetT);
      const circularDiff = Math.min(rawDiff, Math.abs(bgm.duration - rawDiff));
      if (circularDiff > 0.25) {
        try {
          bgm.currentTime = targetT;
        } catch {}
      }
      if (bgm.paused) {
        bgm.play().catch(() => {});
      }
    }
  }

  function syncLiveAudioAt(timeSec, playingOverride = null) {
    const curProj = projectRef.current;
    const playing =
      playingOverride !== null
        ? Boolean(playingOverride) && previewModeRef.current === 'sync'
        : isVideoPlayingRef.current && previewModeRef.current === 'sync';
    if (!curProj?.id || previewModeRef.current !== 'sync') {
      audioEngineRef.current?.pauseAll();
      bgmAudioRef.current?.pause();
      return;
    }
    getAudioEngine().sync({
      projectId: curProj.id,
      playheadSec: Number(timeSec || 0),
      isPlaying: playing,
      segments: curProj.segments || [],
      volume: Math.max(0, Math.min(1, Number(curProj.editorConfig?.voiceVolume ?? 1))),
      previewSpeed: previewSpeedRef.current || 1
    });
    syncBgmAudioAt(timeSec, playing);
  }

  useEffect(() => {
    return () => {
      audioEngineRef.current?.dispose();
      audioEngineRef.current = null;
    };
  }, []);

  function mergeServerProject(prev, incoming) {
    if (!incoming) return prev;
    if (!prev || prev.id !== incoming.id) {
      return {
        ...incoming,
        stickers: Array.isArray(incoming.stickers) ? incoming.stickers : []
      };
    }
    const prevMap = new Map((prev.stickers || []).map((s) => [s.id, s]));
    const nextStickers = Array.isArray(incoming.stickers)
      ? incoming.stickers.map((s) => {
          const old = prevMap.get(s.id);
          if (!old) return s;
          return {
            ...s,
            fontSize: s.fontSize !== undefined ? s.fontSize : old.fontSize,
            blurAmount: s.blurAmount !== undefined ? s.blurAmount : old.blurAmount
          };
        })
      : Array.isArray(prev.stickers)
        ? prev.stickers
        : [];

    // Protect actively focused segment textarea from being overwritten by SSE progress ticks while user is typing
    let nextSegments = incoming.segments;
    const focusedSegId = editingSegIdRef.current;
    if (focusedSegId && Array.isArray(incoming.segments) && Array.isArray(prev.segments)) {
      const localFocused = prev.segments.find((s) => s.id === focusedSegId);
      if (localFocused) {
        nextSegments = incoming.segments.map((s) =>
          s.id === focusedSegId
            ? {
                ...s,
                spokenText: localFocused.spokenText,
                subtitleText: localFocused.subtitleText
              }
            : s
        );
      }
    }

    return {
      ...incoming,
      segments: nextSegments,
      stickers: nextStickers
    };
  }

  const refreshProjectsList = useCallback(async () => {
    try {
      const res = await api.listVideoProjects();
      const list = res.projects || [];
      setProjectsList(list);
      return list;
    } catch {
      return [];
    }
  }, []);

  const attachSse = useCallback(
    (projectId, { skipInitial = true } = {}) => {
      sseRef.current?.close();
      if (!projectId) return;
      const qs = `clientId=${encodeURIComponent(CLIENT_TAB_ID)}${skipInitial ? '&skipInitial=1' : ''}`;
      const es = new EventSource(withAuthCode(`/api/video-projects/${projectId}/stream?${qs}`));
      sseRef.current = es;

      es.onmessage = (evt) => {
        try {
          const updated = JSON.parse(evt.data);
          if (updated?._deleted) {
            es.close();
            setProject((prev) => (prev?.id === updated.id ? null : prev));
            refreshProjectsList();
            setErrorMsg('Dự án này vừa bị chủ sở hữu xóa.');
            return;
          }

          const myWid = getWorkspaceId();
          if (
            !updated.isShared &&
            !updated.canManage &&
            updated.workspaceId &&
            updated.workspaceId !== myWid
          ) {
            es.close();
            setProject((prev) => (prev?.id === updated.id ? null : prev));
            refreshProjectsList();
            setErrorMsg('Chủ sở hữu vừa tắt chia sẻ dự án này.');
            return;
          }

          if (updated._sourceClientId && updated._sourceClientId === CLIENT_TAB_ID) {
            return;
          }

          const prevStatus = prevProjectStatusRef.current;
          prevProjectStatusRef.current = updated.status || '';
          const sourceVideoChanged = Boolean(
            projectRef.current &&
              projectRef.current.id === updated.id &&
              updated.sourceVideoVersion !== projectRef.current.sourceVideoVersion
          );

          if (updated.masterVoiceVersion) {
            clearTimeout(syncingAudioTimerRef.current);
            setSyncingAudio(false);
          }

          setProject((prev) => {
            const merged = mergeServerProject(prev, updated);
            const pending = pendingPatchRef.current;
            const nextState =
              pending && Object.keys(pending).length > 0 ? { ...merged, ...pending } : merged;
            if (
              prev &&
              (updated.updatedAt !== prev.updatedAt ||
                updated.status === 'ready' ||
                updated.status === 'completed' ||
                sourceVideoChanged) &&
              (updated.hasMasterVoiceMp3 ||
                updated.hasOutputMp4 ||
                updated.bgmName !== prev.bgmName ||
                sourceVideoChanged)
            ) {
              mediaVersionRef.current = Date.now();
            }
            return nextState;
          });

          if (sourceVideoChanged) {
            mediaVersionRef.current = Date.now();
            setPreviewMode('sync');
          }

          if (
            typeof updated.rawScript === 'string' &&
            !rawScriptFocusedRef.current &&
            !('rawScript' in (pendingPatchRef.current || {}))
          ) {
            setRawScript(updated.rawScript);
          }

          if (
            prevStatus === 'rendering' &&
            updated.status === 'completed' &&
            updated.hasOutputMp4
          ) {
            mediaVersionRef.current = Date.now();
            setPreviewMode('final');
          } else if (prevStatus === 'synthesizing' && updated.status === 'ready') {
            mediaVersionRef.current = Date.now();
            setPreviewMode('sync');
          }
        } catch {}
      };
    },
    [refreshProjectsList]
  );

  const wasActiveRef = useRef(isActive);

  useEffect(() => {
    projectIdRef.current = project?.id || '';
    prevProjectStatusRef.current = project?.status || '';
    const returningToTab = isActive && !wasActiveRef.current;
    wasActiveRef.current = isActive;

    if (isActive && project?.id) {
      attachSse(project.id, { skipInitial: !returningToTab });
    } else {
      sseRef.current?.close();
      sseRef.current = null;
    }
    return () => {
      sseRef.current?.close();
      sseRef.current = null;
    };
  }, [project?.id, isActive, attachSse]);

  useEffect(() => {
    if (!isActive) return;
    const listEs = new EventSource(withAuthCode('/api/video-projects/events'));
    listEs.onmessage = async (evt) => {
      try {
        const payload = JSON.parse(evt.data);
        if (payload?.type !== 'list') return;
        const list = await refreshProjectsList();
        const activeId = projectIdRef.current;
        if (activeId && !list.some((p) => p.id === activeId)) {
          setProject(null);
          setErrorMsg('Dự án đang mở không còn được chia sẻ hoặc đã bị xóa.');
        }
      } catch {}
    };
    return () => listEs.close();
  }, [isActive, refreshProjectsList]);

  // Initial load & restore last active project in parallel when storedId exists
  useEffect(() => {
    let cancelled = false;
    async function init() {
      const storedId = localStorage.getItem(ACTIVE_VIDEO_PROJECT_KEY);
      const [list, prefetched] = await Promise.all([
        refreshProjectsList(),
        storedId ? api.getVideoProject(storedId).catch(() => null) : Promise.resolve(null)
      ]);
      if (cancelled) return;

      let loadedProject = null;
      if (prefetched?.project && list.some((p) => p.id === prefetched.project.id)) {
        loadedProject = prefetched.project;
      } else {
        const fallbackId = list[0]?.id || null;
        if (fallbackId) {
          try {
            const res = await api.getVideoProject(fallbackId);
            loadedProject = res?.project || null;
          } catch {}
        }
      }

      if (cancelled || !loadedProject) return;
      setProject(loadedProject);
      if (loadedProject.rawScript) {
        setRawScript(loadedProject.rawScript);
        if ((loadedProject.segments || []).length > 0) setShowScriptBox(false);
      }
      if (loadedProject.hasOutputMp4 && loadedProject.status === 'completed') {
        setPreviewMode('final');
      }
    }
    init();
    return () => {
      cancelled = true;
    };
  }, [refreshProjectsList]);

  useEffect(() => {
    try {
      localStorage.setItem(VIDEO_SCRIPT_DRAFT_KEY, rawScript);
    } catch {}
  }, [rawScript]);

  const config = project?.editorConfig || {};
  const normalizedFreezes = useMemo(
    () => normalizeFreezesClient(config.freezeEffects, project?.videoDurationSec || Infinity),
    [config.freezeEffects, project?.videoDurationSec]
  );
  const totalFreezeSec = useMemo(
    () => normalizedFreezes.reduce((sum, f) => sum + f.durationSec, 0),
    [normalizedFreezes]
  );

  useEffect(() => {
    const vid = videoRef.current;
    if (!vid) return;
    if (previewMode === 'sync') {
      vid.volume = Math.max(0, Math.min(1, Number(config.originalVolume ?? 0)));
      vid.muted = Number(config.originalVolume ?? 0) <= 0.005;
      audioEngineRef.current?.updateVolumeAndSpeed({
        volume: Math.max(0, Math.min(1, Number(config.voiceVolume ?? 1))),
        previewSpeed,
        segments: project?.segments || []
      });
      syncBgmAudioAt(playheadRef.current, isVideoPlayingRef.current);
    } else {
      vid.muted = false;
      vid.volume = 1;
      audioEngineRef.current?.pauseAll();
      bgmAudioRef.current?.pause();
    }
  }, [
    previewMode,
    previewSpeed,
    config.originalVolume,
    config.voiceVolume,
    config.bgmVolume,
    project?.id,
    project?.hasBgm,
    project?.bgmVersion,
    project?.segments
  ]);

  useEffect(() => {
    const vid = videoRef.current;
    if (vid) {
      vid.playbackRate = previewSpeed;
      vid.preservesPitch = true;
    }
    audioEngineRef.current?.updateVolumeAndSpeed({
      volume: Math.max(0, Math.min(1, Number(config.voiceVolume ?? 1))),
      previewSpeed,
      segments: project?.segments || []
    });
  }, [previewSpeed, previewMode, project?.id, config.voiceVolume, project?.segments]);

  // 0ms live audio sync: whenever segments/positions/project/playback state change,
  // immediately cut off moved clips and trigger/prefetch clips at their live timestamps.
  useEffect(() => {
    if (!project?.id || previewMode !== 'sync') {
      audioEngineRef.current?.pauseAll();
      return;
    }
    getAudioEngine().sync({
      projectId: project.id,
      playheadSec: playheadRef.current,
      isPlaying: isVideoPlaying,
      segments: project.segments || [],
      volume: Math.max(0, Math.min(1, Number(config.voiceVolume ?? 1))),
      previewSpeed
    });
  }, [project?.id, project?.segments, previewMode, isVideoPlaying, config.voiceVolume, previewSpeed]);

  function startTimelinePlayback() {
    const vid = videoRef.current;
    if (!vid) return;
    if (segPreviewAudioRef.current && !segPreviewAudioRef.current.paused) {
      segPreviewAudioRef.current.pause();
      setPlayingSegId(null);
    }
    vid.playbackRate = previewSpeed;
    isVideoPlayingRef.current = true;
    setIsVideoPlaying(true);

    if (previewMode === 'final') {
      audioEngineRef.current?.pauseAll();
      bgmAudioRef.current?.pause();
      vid.play().catch(() => {});
      return;
    }

    const curT = playheadRef.current;
    const mapped = mapTimelineToSourceClient(curT, normalizedFreezes);
    if (!mapped.isFrozen) {
      if (Math.abs(vid.currentTime - mapped.sourceSec) > 0.12) {
        vid.currentTime = mapped.sourceSec;
      }
      vid.play().catch(() => {});
    } else {
      vid.pause();
      if (Math.abs(vid.currentTime - mapped.sourceSec) > 0.08) {
        vid.currentTime = mapped.sourceSec;
      }
    }

    syncLiveAudioAt(curT, true);
  }

  function handleVideoPlay() {
    if (videoRef.current) videoRef.current.playbackRate = previewSpeed;
    isVideoPlayingRef.current = true;
    setIsVideoPlaying(true);
    if (previewMode !== 'sync') {
      audioEngineRef.current?.pauseAll();
      bgmAudioRef.current?.pause();
      return;
    }
    syncLiveAudioAt(playheadRef.current, true);
  }

  function handleVideoPause() {
    // Do not pause the master timeline if <video> was paused intentionally for a Freeze frame
    if (previewMode === 'sync') {
      const mapped = mapTimelineToSourceClient(playheadRef.current, normalizedFreezes);
      if (mapped.isFrozen) return;
    }
    isVideoPlayingRef.current = false;
    setIsVideoPlaying(false);
    audioEngineRef.current?.pauseAll();
    bgmAudioRef.current?.pause();
  }

  function togglePlayPause() {
    if (isVideoPlaying) {
      isVideoPlayingRef.current = false;
      setIsVideoPlaying(false);
      videoRef.current?.pause();
      audioEngineRef.current?.pauseAll();
      bgmAudioRef.current?.pause();
    } else {
      startTimelinePlayback();
    }
  }

  function handleVideoSeeked() {
    const vid = videoRef.current;
    if (!vid) return;
    if (previewMode === 'final') {
      playheadRef.current = vid.currentTime;
      setPlayheadSec(vid.currentTime);
      setSmoothTimeSec(vid.currentTime);
    }
  }

  function handleVideoTimeUpdate() {
    const vid = videoRef.current;
    if (!vid) return;
    if (previewMode === 'final') {
      playheadRef.current = vid.currentTime;
      setPlayheadSec(vid.currentTime);
      if (!isVideoPlaying) setSmoothTimeSec(vid.currentTime);
      return;
    }
    const mapped = mapTimelineToSourceClient(playheadRef.current, normalizedFreezes);
    if (mapped.isFrozen) return;
    const nextT = vid.currentTime + mapped.accBefore;
    playheadRef.current = nextT;
    setPlayheadSec(nextT);
    if (!isVideoPlaying) setSmoothTimeSec(nextT);
  }

  function seekToSec(sec) {
    const maxDur =
      previewMode === 'final'
        ? videoRef.current?.duration || (project?.videoDurationSec || 99999) + totalFreezeSec
        : (project?.videoDurationSec || 99999) + totalFreezeSec;
    const safe = Math.max(0, Math.min(Number(sec || 0), maxDur));
    playheadRef.current = safe;
    setPlayheadSec(safe);
    setSmoothTimeSec(safe);

    if (previewMode === 'final') {
      audioEngineRef.current?.pauseAll();
      if (videoRef.current) videoRef.current.currentTime = safe;
      return;
    }

    const mapped = mapTimelineToSourceClient(safe, normalizedFreezes);
    if (videoRef.current) {
      if (mapped.isFrozen) {
        videoRef.current.pause();
      } else if (isVideoPlaying && videoRef.current.paused) {
        videoRef.current.play().catch(() => {});
      }
      videoRef.current.currentTime = mapped.sourceSec;
    }
    syncLiveAudioAt(safe, isVideoPlayingRef.current);
  }

  const scrollSegmentIntoList = useCallback((segId) => {
    const container = segmentListRef.current;
    const card = segmentCardRefs.current.get(segId);
    if (!container || !card) return;
    const containerRect = container.getBoundingClientRect();
    const cardRect = card.getBoundingClientRect();
    const relativeTop = cardRect.top - containerRect.top + container.scrollTop;
    const targetTop = Math.max(
      0,
      relativeTop - container.clientHeight / 2 + card.offsetHeight / 2
    );
    container.scrollTo({ top: targetTop, behavior: 'smooth' });
  }, []);

  const scrollTimelineToSec = useCallback(
    (sec) => {
      const container = timelineScrollRef.current;
      const totalDur = Math.max(1, Number(project?.videoDurationSec || 1) + totalFreezeSec);
      if (!container || container.scrollWidth <= container.clientWidth) return;
      const headerW = 116;
      const trackSpan = Math.max(1, container.scrollWidth - headerW);
      const ratio = Math.max(0, Math.min(1, Number(sec || 0) / totalDur));
      const targetLeft = Math.max(0, headerW + ratio * trackSpan - container.clientWidth / 2);
      container.scrollTo({ left: targetLeft, behavior: 'smooth' });
    },
    [project?.videoDurationSec, totalFreezeSec]
  );

  function selectAndFocusSegment(seg, { seek = true, scrollList = true, scrollTimeline = false } = {}) {
    if (!seg) return;
    setSelectedSegId(seg.id);
    if (seek && previewMode === 'final') {
      setPreviewMode('sync');
    }
    const targetTime = seg.hasAudio ? seg.effectiveStartSec : seg.startSec;
    if (seek) seekToSec(targetTime);
    if (scrollList) {
      requestAnimationFrame(() => scrollSegmentIntoList(seg.id));
    }
    if (scrollTimeline) {
      requestAnimationFrame(() => scrollTimelineToSec(targetTime));
    }
  }

  async function selectProjectById(id) {
    if (!id) return;
    setErrorMsg('');
    try {
      const res = await api.getVideoProject(id);
      setProject(res.project);
      localStorage.setItem(ACTIVE_VIDEO_PROJECT_KEY, id);
      setRawScript(res.project.rawScript || '');
      setShowScriptBox((res.project.segments || []).length === 0);
      setForceUploadStep(false);
      setUndoStack([]);
      setRedoStack([]);
      setPreviewMode(res.project.hasOutputMp4 && res.project.status === 'completed' ? 'final' : 'sync');
      mediaVersionRef.current = Date.now();
    } catch (err) {
      setErrorMsg(err.message);
    }
  }

  async function handleUploadVideo(file) {
    if (!file) return;
    setErrorMsg('');
    setUploadingVideo(true);
    try {
      const res = await api.uploadVideoProject(file, {
        createdBy: getStoredMemberName()
      });
      setProject(res.project);
      localStorage.setItem(ACTIVE_VIDEO_PROJECT_KEY, res.project.id);
      setPreviewMode('sync');
      setShowScriptBox(true);
      setForceUploadStep(false);
      setUndoStack([]);
      setRedoStack([]);
      mediaVersionRef.current = Date.now();
      await refreshProjectsList();
    } catch (err) {
      setErrorMsg(err.message);
    } finally {
      setUploadingVideo(false);
    }
  }

  async function handleReplaceVideo(file) {
    const current = projectRef.current || project;
    if (!file || !current) return;
    setErrorMsg('');
    setReplaceNotice(null);
    setReplacingVideo(true);
    try {
      videoRef.current?.pause();
      audioEngineRef.current?.pauseAll();
      bgmAudioRef.current?.pause();
      const res = await api.replaceSourceVideo(current.id, file);
      const updated = res.project;
      const oldDur = Number(res.previousDurationSec ?? current.videoDurationSec ?? 0);
      const newDur = Number(updated.videoDurationSec || 0);
      const durDiff = Math.abs(newDur - oldDur);

      setProject((prev) => {
        if (!prev || prev.id !== updated.id) return updated;
        return {
          ...prev,
          hasSourceVideo: updated.hasSourceVideo,
          sourceVideoVersion: updated.sourceVideoVersion,
          sourceVideoName: updated.sourceVideoName,
          videoDurationSec: updated.videoDurationSec,
          videoWidth: updated.videoWidth,
          videoHeight: updated.videoHeight,
          videoFps: updated.videoFps,
          hasAudio: updated.hasAudio,
          hasOutputMp4: updated.hasOutputMp4,
          outputMp4Version: updated.outputMp4Version,
          outputSizeBytes: updated.outputSizeBytes,
          status: updated.status,
          stageMessage: updated.stageMessage,
          updatedAt: updated.updatedAt,
          editorConfig: {
            ...prev.editorConfig,
            trimStartSec: updated.editorConfig?.trimStartSec ?? prev.editorConfig?.trimStartSec,
            trimEndSec: updated.editorConfig?.trimEndSec ?? prev.editorConfig?.trimEndSec
          }
        };
      });

      mediaVersionRef.current = Date.now();
      setPreviewMode('sync');
      await refreshProjectsList();

      if (durDiff > 0.5) {
        setReplaceNotice({
          tone: 'warn',
          text: `Đã thay video gốc "${updated.sourceVideoName}", nhưng độ dài lệch ${durDiff.toFixed(1)}s (${fmtTime(oldDur)} → ${fmtTime(newDur)}). Hãy kiểm tra lại các mốc thời gian và xuất lại MP4.`
        });
      } else {
        setReplaceNotice({
          tone: 'ok',
          text: `Đã thay video gốc "${updated.sourceVideoName}". Kịch bản, giọng đọc, sticker & hiệu ứng được giữ nguyên — hãy xuất lại MP4 khi sẵn sàng.`
        });
      }
    } catch (err) {
      setErrorMsg(err.message);
    } finally {
      setReplacingVideo(false);
    }
  }

  async function handleImportScriptFile(file) {
    if (!file) return;
    setErrorMsg('');
    try {
      const res = await api.uploadTextFile(file);
      // Note: for .srt files we want raw timestamps intact! Read directly in browser if text/srt
      const ext = file.name.toLowerCase();
      if (ext.endsWith('.srt') || ext.endsWith('.vtt') || ext.endsWith('.txt') || ext.endsWith('.md')) {
        const rawText = await file.text();
        setRawScript(rawText);
      } else {
        setRawScript(res.text || '');
      }
    } catch (err) {
      setErrorMsg(err.message);
    }
  }

  function recordUndoSnapshot(label, coalesceKey = '') {
    if (!project) return;
    const now = Date.now();
    if (
      coalesceKey &&
      lastUndoTagRef.current.key === coalesceKey &&
      now - lastUndoTagRef.current.time < 1500
    ) {
      lastUndoTagRef.current.time = now;
      return;
    }
    lastUndoTagRef.current = { key: coalesceKey, time: now };

    const snap = {
      label,
      segments: JSON.parse(JSON.stringify(project.segments || [])),
      stickers: JSON.parse(JSON.stringify(project.stickers || [])),
      editorConfig: JSON.parse(JSON.stringify(project.editorConfig || {})),
      rawScript
    };
    setUndoStack((prev) => [...prev.slice(-24), snap]);
    setRedoStack([]);
  }

  const handleUndo = useCallback(() => {
    if (!project || undoStack.length === 0) return;
    const prevSnap = undoStack[undoStack.length - 1];
    const currentSnap = {
      label: prevSnap.label,
      segments: JSON.parse(JSON.stringify(project.segments || [])),
      stickers: JSON.parse(JSON.stringify(project.stickers || [])),
      editorConfig: JSON.parse(JSON.stringify(project.editorConfig || {})),
      rawScript
    };
    setUndoStack((s) => s.slice(0, -1));
    setRedoStack((r) => [...r.slice(-24), currentSnap]);
    setRawScript(prevSnap.rawScript);
    setProject((p) => ({
      ...p,
      segments: prevSnap.segments,
      stickers: prevSnap.stickers || [],
      editorConfig: prevSnap.editorConfig
    }));
    lastUndoTagRef.current = { key: '', time: 0 };
    scheduleSaveProject(
      {
        rawScript: prevSnap.rawScript,
        segments: prevSnap.segments,
        stickers: prevSnap.stickers || [],
        editorConfig: prevSnap.editorConfig
      },
      { immediate: true }
    );
  }, [project, rawScript, undoStack]);

  const handleRedo = useCallback(() => {
    if (!project || redoStack.length === 0) return;
    const nextSnap = redoStack[redoStack.length - 1];
    const currentSnap = {
      label: nextSnap.label,
      segments: JSON.parse(JSON.stringify(project.segments || [])),
      stickers: JSON.parse(JSON.stringify(project.stickers || [])),
      editorConfig: JSON.parse(JSON.stringify(project.editorConfig || {})),
      rawScript
    };
    setRedoStack((r) => r.slice(0, -1));
    setUndoStack((s) => [...s.slice(-24), currentSnap]);
    setRawScript(nextSnap.rawScript);
    setProject((p) => ({
      ...p,
      segments: nextSnap.segments,
      stickers: nextSnap.stickers || [],
      editorConfig: nextSnap.editorConfig
    }));
    lastUndoTagRef.current = { key: '', time: 0 };
    scheduleSaveProject(
      {
        rawScript: nextSnap.rawScript,
        segments: nextSnap.segments,
        stickers: nextSnap.stickers || [],
        editorConfig: nextSnap.editorConfig
      },
      { immediate: true }
    );
  }, [project, rawScript, redoStack]);

  async function handleParseScript(mode) {
    if (!project) {
      setErrorMsg('Vui lòng tải video lên trước khi phân tích kịch bản.');
      return;
    }
    if (!rawScript.trim()) {
      setErrorMsg('Vui lòng dán nội dung kịch bản vào ô bên dưới.');
      return;
    }
    setErrorMsg('');
    recordUndoSnapshot('Phân tích kịch bản');
    setParsingMode(mode);
    try {
      const res = await api.parseVideoScript(project.id, { rawScript, mode });
      setProject(res.project);
      setParseInfo(res.parseInfo);
      if ((res.project.segments || []).length > 0) {
        setShowScriptBox(false);
      }
    } catch (err) {
      setErrorMsg(err.message);
    } finally {
      setParsingMode('');
    }
  }

  function scheduleSaveProject(patch, { immediate = false } = {}) {
    const activeProject = projectRef.current || project;
    if (!activeProject) return;
    const projectId = activeProject.id;
    pendingPatchRef.current = { ...pendingPatchRef.current, ...patch };
    clearTimeout(saveTimerRef.current);
    const seq = ++saveSeqRef.current;
    setSavingEdits(true);

    const runSave = async () => {
      const payload = pendingPatchRef.current;
      pendingPatchRef.current = {};
      if (!payload || Object.keys(payload).length === 0) {
        if (seq === saveSeqRef.current) setSavingEdits(false);
        return;
      }
      try {
        const res = await api.updateVideoProject(projectId, payload);
        if (res?.syncingAudio) {
          setSyncingAudio(true);
          clearTimeout(syncingAudioTimerRef.current);
          syncingAudioTimerRef.current = setTimeout(() => setSyncingAudio(false), 12000);
        }
        if (seq !== saveSeqRef.current) return;
        if (payload.stickers && !Array.isArray(res?.project?.stickers)) {
          setErrorMsg(
            'Server backend đang chạy bản cũ chưa hỗ trợ lưu & xuất Sticker. Hãy tắt server cũ (Ctrl+C) và chạy lại Chay_VietVoice_Studio.bat, rồi bấm F5.'
          );
        } else if (
          Array.isArray(payload.stickers) &&
          payload.stickers.some((s) => s.type === 'blur_box' && s.blurAmount !== undefined) &&
          Array.isArray(res?.project?.stickers) &&
          res.project.stickers.some((s) => s.type === 'blur_box' && s.blurAmount === undefined)
        ) {
          setErrorMsg(
            'Server đang chạy phiên bản cũ nên chưa lưu được mức độ làm mờ Blur mới. Hãy đóng cửa sổ server cũ và mở lại Chay_VietVoice_Studio.bat.'
          );
        }
        setProject((prev) => mergeServerProject(prev, res.project));
        if (
          payload.segments &&
          !('rawScript' in payload) &&
          !rawScriptFocusedRef.current &&
          typeof res?.project?.rawScript === 'string'
        ) {
          setRawScript(res.project.rawScript);
        }
      } catch (err) {
        if (seq === saveSeqRef.current) setErrorMsg(err.message);
      } finally {
        if (seq === saveSeqRef.current) setSavingEdits(false);
      }
    };

    if (immediate) {
      runSave();
    } else {
      saveTimerRef.current = setTimeout(runSave, 250);
    }
  }

  // Flush any pending debounced edits cleanly on page reload/close so nothing reverts
  useEffect(() => {
    const onBeforeUnload = () => {
      const pid = projectIdRef.current;
      const payload = pendingPatchRef.current;
      if (!pid || !payload || Object.keys(payload).length === 0) return;
      clearTimeout(saveTimerRef.current);
      pendingPatchRef.current = {};
      api.updateVideoProject(pid, payload, { keepalive: true }).catch(() => {});
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      clearTimeout(syncingAudioTimerRef.current);
    };
  }, []);

  function updateConfigField(field, value) {
    if (!project) return;
    recordUndoSnapshot(`Chỉnh ${field}`, `cfg:${field}`);
    const nextConfig = { ...project.editorConfig, [field]: value };
    const affectsSchedule =
      field === 'fitMode' || field === 'maxAutoSpeed' || field === 'freezeEffects';
    setProject((prev) => {
      if (!prev) return prev;
      const nextSegs = affectsSchedule
        ? computeTimelineScheduleClient(
            prev.segments || [],
            nextConfig,
            Number(prev.videoDurationSec || 0) + totalFreezeSec
          )
        : prev.segments;
      return { ...prev, editorConfig: nextConfig, segments: nextSegs };
    });
    scheduleSaveProject({ editorConfig: nextConfig });
  }

  function updateConfigPatch(patch, label = 'Chỉnh cấu hình') {
    if (!project) return;
    recordUndoSnapshot(label);
    const nextConfig = { ...project.editorConfig, ...patch };
    setProject((prev) => ({ ...prev, editorConfig: nextConfig }));
    scheduleSaveProject({ editorConfig: nextConfig });
  }

  function shiftTimelineItems(items, fromSec, deltaSec) {
    return (items || []).map((item) => {
      const s = Number(item.startSec || 0);
      const e = Number(item.endSec || s + 1);
      if (s >= fromSec - 0.05) {
        return {
          ...item,
          startSec: Number(Math.max(0, s + deltaSec).toFixed(2)),
          endSec: Number(Math.max(0.2, e + deltaSec).toFixed(2))
        };
      }
      return item;
    });
  }

  function handleAddFreezeEffect(insertDurSec = 3.0) {
    if (!project) return;
    const durationSec = Math.max(0.5, Math.min(60, Number(insertDurSec || 3.0)));
    const mapped = mapTimelineToSourceClient(playheadSec, normalizedFreezes);
    const sourceSec = Number(mapped.sourceSec.toFixed(2));
    const insertTimelineSec = Number(playheadSec.toFixed(2));

    recordUndoSnapshot(`Đóng băng +${durationSec}s`);

    const newFreeze = {
      id: safeUuid(),
      sourceSec,
      durationSec,
      label: 'Đóng băng hướng dẫn'
    };

    const nextFreezes = [...(config.freezeEffects || []), newFreeze].sort(
      (a, b) => Number(a.sourceSec ?? a.startSec ?? 0) - Number(b.sourceSec ?? b.startSec ?? 0)
    );

    const newGuideSeg = {
      id: safeUuid(),
      startSec: insertTimelineSec,
      endSec: Number((insertTimelineSec + durationSec).toFixed(2)),
      subtitleText: 'Nhập lời bình hướng dẫn cho phần đóng băng...',
      spokenText: 'Nhập lời bình hướng dẫn cho phần đóng băng...'
    };

    const shiftedSegments = shiftTimelineItems(project.segments, insertTimelineSec, durationSec);
    const nextConfig = { ...config, freezeEffects: nextFreezes, zoomEffects: shiftTimelineItems(config.zoomEffects, insertTimelineSec, durationSec) };
    const nextSegments = computeTimelineScheduleClient(
      [...shiftedSegments, newGuideSeg].sort((a, b) => a.startSec - b.startSec),
      nextConfig,
      Number(project.videoDurationSec || 0) + totalFreezeSec + durationSec
    );

    const nextStickers = shiftTimelineItems(project.stickers, insertTimelineSec, durationSec);

    setProject((prev) => ({
      ...prev,
      segments: nextSegments,
      stickers: nextStickers,
      editorConfig: nextConfig
    }));
    setSelectedSegId(newGuideSeg.id);
    setEditorToolTab('freeze');
    setLayout((prev) => (prev.showTools ? prev : { ...prev, showTools: true }));
    if (previewMode === 'final') setPreviewMode('sync');
    requestAnimationFrame(() => scrollSegmentIntoList(newGuideSeg.id));

    scheduleSaveProject(
      {
        segments: nextSegments,
        stickers: nextStickers,
        editorConfig: nextConfig
      },
      { immediate: true }
    );
  }

  function handleUpdateFreezeDuration(freezeId, nextDurationRaw) {
    if (!project) return;
    const oldFr = normalizedFreezes.find((f) => f.id === freezeId);
    if (!oldFr) return;
    const nextDuration = Math.max(0.5, Math.min(120, Number(nextDurationRaw || 0.5)));
    const delta = Number((nextDuration - oldFr.durationSec).toFixed(2));
    if (Math.abs(delta) < 0.01) return;

    recordUndoSnapshot('Đổi thời lượng đóng băng', `frz:${freezeId}`);

    const nextFreezes = (config.freezeEffects || []).map((f) =>
      f.id === freezeId
        ? { ...f, sourceSec: oldFr.sourceSec, durationSec: Number(nextDuration.toFixed(2)) }
        : f
    );

    const nextSegments = (project.segments || []).map((seg) => {
      const s = Number(seg.startSec || 0);
      const e = Number(seg.endSec || s + 1);
      // Stretch any segment sitting inside this freeze window, and shift downstream segments
      if (s >= oldFr.startSec - 0.1 && e <= oldFr.endSec + 0.15) {
        return { ...seg, endSec: Number(Math.max(s + 0.3, e + delta).toFixed(2)) };
      }
      if (s >= oldFr.endSec - 0.1) {
        return {
          ...seg,
          startSec: Number(Math.max(0, s + delta).toFixed(2)),
          endSec: Number(Math.max(0.2, e + delta).toFixed(2))
        };
      }
      return seg;
    });

    const nextStickers = shiftTimelineItems(project.stickers, oldFr.endSec - 0.05, delta);
    const nextZooms = shiftTimelineItems(config.zoomEffects, oldFr.endSec - 0.05, delta);
    const nextConfig = { ...config, freezeEffects: nextFreezes, zoomEffects: nextZooms };
    const scheduledNextSegments = computeTimelineScheduleClient(
      nextSegments,
      nextConfig,
      Number(project.videoDurationSec || 0) + totalFreezeSec + delta
    );

    setProject((prev) => ({
      ...prev,
      segments: scheduledNextSegments,
      stickers: nextStickers,
      editorConfig: nextConfig
    }));
    scheduleSaveProject({
      segments: scheduledNextSegments,
      stickers: nextStickers,
      editorConfig: nextConfig
    });
  }

  function handleDeleteFreezeEffect(freezeId) {
    if (!project) return;
    const oldFr = normalizedFreezes.find((f) => f.id === freezeId);
    if (!oldFr) return;
    recordUndoSnapshot('Xóa đoạn đóng băng');

    const nextFreezes = (config.freezeEffects || []).filter((f) => f.id !== freezeId);
    const delta = -oldFr.durationSec;

    // Remove auto-created freeze guide segment inside [startSec..endSec] if empty/unchanged placeholder,
    // and shift all downstream segments/stickers/zooms back cleanly
    const nextSegments = (project.segments || [])
      .filter((seg) => {
        const insideFreeze =
          seg.startSec >= oldFr.startSec - 0.15 && seg.endSec <= oldFr.endSec + 0.15;
        const isDefaultPlaceholder = String(seg.subtitleText || '').includes(
          'hướng dẫn cho phần đóng băng'
        );
        return !(insideFreeze && isDefaultPlaceholder);
      })
      .map((seg) => {
        if (seg.startSec >= oldFr.endSec - 0.1) {
          return {
            ...seg,
            startSec: Number(Math.max(0, seg.startSec + delta).toFixed(2)),
            endSec: Number(Math.max(0.2, seg.endSec + delta).toFixed(2))
          };
        }
        return seg;
      })
      .map((s, idx) => ({ ...s, index: idx + 1 }));

    const nextStickers = shiftTimelineItems(project.stickers, oldFr.endSec - 0.05, delta);
    const nextZooms = shiftTimelineItems(config.zoomEffects, oldFr.endSec - 0.05, delta);
    const nextConfig = { ...config, freezeEffects: nextFreezes, zoomEffects: nextZooms };
    const scheduledNextSegments = computeTimelineScheduleClient(
      nextSegments,
      nextConfig,
      Number(project.videoDurationSec || 0) + totalFreezeSec + delta
    );

    setProject((prev) => ({
      ...prev,
      segments: scheduledNextSegments,
      stickers: nextStickers,
      editorConfig: nextConfig
    }));
    scheduleSaveProject(
      {
        segments: scheduledNextSegments,
        stickers: nextStickers,
        editorConfig: nextConfig
      },
      { immediate: true }
    );
  }

  function handleUpdateEffectList(field, id, patch) {
    const list = (config[field] || []).map((item) => (item.id === id ? { ...item, ...patch } : item));
    updateConfigField(field, list);
  }

  function handleDeleteEffect(field, id) {
    if (field === 'freezeEffects') {
      handleDeleteFreezeEffect(id);
      return;
    }
    const list = (config[field] || []).filter((item) => item.id !== id);
    if (selectedZoomId === id) setSelectedZoomId(null);
    if (pickingZoomId === id) setPickingZoomId(null);
    updateConfigPatch({ [field]: list }, 'Xóa Zoom');
  }

  function handleAddZoomEffect(useActiveSegment = false) {
    if (!project) return;
    const durMax = project.videoDurationSec || 9999;
    const start =
      useActiveSegment && activeSegmentAtPlayhead
        ? Number((activeSegmentAtPlayhead.effectiveStartSec ?? activeSegmentAtPlayhead.startSec).toFixed(2))
        : Number(playheadSec.toFixed(2));
    const end =
      useActiveSegment && activeSegmentAtPlayhead
        ? Number((activeSegmentAtPlayhead.effectiveEndSec ?? activeSegmentAtPlayhead.endSec).toFixed(2))
        : Number(Math.min(durMax, start + 4.0).toFixed(2));
    const nextItem = {
      id: safeUuid(),
      startSec: start,
      endSec: Math.max(start + 0.8, end),
      zoomScale: 1.6,
      focusX: 50,
      focusY: 50,
      easeSec: 0.45,
      label: useActiveSegment && activeSegmentAtPlayhead ? `Đoạn #${activeSegmentAtPlayhead.index}` : 'Zoom'
    };
    const nextList = [...(config.zoomEffects || []), nextItem].sort((a, b) => a.startSec - b.startSec);
    updateConfigPatch({ zoomEffects: nextList }, 'Thêm hiệu ứng Zoom');
    setSelectedZoomId(nextItem.id);
    setEditorToolTab('zoom');
    setLayout((prev) => (prev.showTools ? prev : { ...prev, showTools: true }));
    if (previewMode === 'final') setPreviewMode('sync');
  }

  function updateSegmentField(segId, patch, { immediate = false } = {}) {
    const activeProject = projectRef.current || project;
    if (!activeProject) return;
    const seg = (activeProject.segments || []).find((s) => s.id === segId);
    if (!seg) return;
    recordUndoSnapshot(`Sửa đoạn #${seg.index || ''}`, `seg:${segId}`);

    const nextPatch = { ...patch };
    if (nextPatch.endSec !== undefined) {
      nextPatch.autoFitEnd = false;
    }
    if (nextPatch.startSec !== undefined || nextPatch.endSec !== undefined) {
      const nextStart = Math.max(
        0,
        Number((nextPatch.startSec !== undefined ? nextPatch.startSec : seg.startSec) || 0)
      );
      let nextEnd = Number(
        (nextPatch.endSec !== undefined ? nextPatch.endSec : seg.endSec) || nextStart + 1
      );
      if (nextPatch.startSec !== undefined && nextPatch.endSec === undefined && nextEnd <= nextStart + 0.3) {
        const keepDur = Math.max(
          0.3,
          Number(seg.fittedDurationSec || seg.rawDurationSec || seg.endSec - seg.startSec || 2)
        );
        nextEnd = Number((nextStart + keepDur).toFixed(2));
      } else if (nextEnd < nextStart + 0.3) {
        nextEnd = Number((nextStart + 0.3).toFixed(2));
      }
      const nextSlot = Number(Math.max(0.3, nextEnd - nextStart).toFixed(2));
      nextPatch.startSec = Number(nextStart.toFixed(2));
      nextPatch.endSec = Number(nextEnd.toFixed(2));
      nextPatch.slotDurationSec = nextSlot;
      nextPatch.effectiveStartSec = nextPatch.startSec;
      if (seg.hasAudio && seg.rawDurationSec > 0) {
        const maxSpd = Number(activeProject.editorConfig?.maxAutoSpeed || 1.45);
        const needSpd =
          seg.rawDurationSec > nextSlot + 0.04
            ? Math.min(maxSpd, seg.rawDurationSec / nextSlot)
            : 1;
        const fitted = Number((seg.rawDurationSec / needSpd).toFixed(3));
        nextPatch.fittedDurationSec = fitted;
        nextPatch.appliedExtraSpeed = Number(needSpd.toFixed(2));
        nextPatch.effectiveEndSec = Number((nextPatch.startSec + fitted).toFixed(3));
      } else {
        nextPatch.effectiveEndSec = nextPatch.endSec;
      }
    }

    let nextSegments = (activeProject.segments || []).map((s) =>
      s.id === segId ? { ...s, ...nextPatch } : s
    );
    if (nextPatch.startSec !== undefined || nextPatch.endSec !== undefined) {
      nextSegments = computeTimelineScheduleClient(
        [...nextSegments].sort((a, b) => Number(a.startSec || 0) - Number(b.startSec || 0)),
        activeProject.editorConfig,
        Number(activeProject.videoDurationSec || 0) + totalFreezeSec
      );
    }
    setProject((prev) => ({ ...prev, segments: nextSegments }));
    if (previewMode === 'final') setPreviewMode('sync');
    scheduleSaveProject({ segments: nextSegments }, { immediate });
  }

  function findNonOverlappingSegmentSlot(
    segs,
    { atPlayhead = false, playheadSec: curPlayhead = 0, maxDur = 0, defaultDur = 4 } = {}
  ) {
    const intervals = (segs || [])
      .map((s) => {
        const start = Math.max(
          0,
          Math.min(
            Number(s.startSec || 0),
            s.hasAudio ? Number(s.effectiveStartSec ?? s.startSec ?? 0) : Number(s.startSec || 0)
          )
        );
        const end = Math.max(
          start + 0.3,
          Number(s.endSec || s.startSec || 0),
          s.hasAudio ? Number(s.effectiveEndSec ?? s.endSec ?? 0) : Number(s.endSec || 0)
        );
        return { start, end };
      })
      .sort((a, b) => a.start - b.start);

    if (intervals.length === 0) {
      const start = Number(Math.max(0, atPlayhead ? curPlayhead : 0).toFixed(2));
      const end =
        maxDur - start >= 1.2
          ? Number(Math.min(maxDur, start + defaultDur).toFixed(2))
          : Number((start + defaultDur).toFixed(2));
      return { startSec: start, endSec: Math.max(start + 1, end) };
    }

    if (!atPlayhead) {
      // Strictly after the furthest existing segment (including any audio overflow) — NEVER jump backwards onto old segments
      const maxEnd = Math.max(...intervals.map((iv) => iv.end));
      const start = Number((maxEnd + 0.2).toFixed(2));
      const end =
        maxDur - start >= 1.5
          ? Number(Math.min(maxDur, start + defaultDur).toFixed(2))
          : Number((start + 3).toFixed(2));
      return { startSec: start, endSec: Number(Math.max(start + 1, end).toFixed(2)) };
    }

    // Playhead placement: avoid colliding with any existing segment by advancing cleanly past occupied intervals
    let candidate = Number(Math.max(0, curPlayhead).toFixed(2));
    for (let guard = 0; guard < intervals.length + 2; guard++) {
      const hit = intervals.find((iv) => candidate >= iv.start - 0.15 && candidate < iv.end + 0.15);
      if (hit) {
        candidate = Number((hit.end + 0.2).toFixed(2));
        continue;
      }
      const nextIv = intervals.find((iv) => iv.start > candidate);
      if (nextIv && nextIv.start - candidate < 0.8) {
        candidate = Number((nextIv.end + 0.2).toFixed(2));
        continue;
      }
      const maxEndBeforeNext = nextIv ? Number((nextIv.start - 0.15).toFixed(2)) : Infinity;
      const desiredEnd =
        maxDur - candidate >= 1.5
          ? Math.min(maxDur, candidate + defaultDur)
          : candidate + defaultDur;
      const end = Math.min(desiredEnd, maxEndBeforeNext);
      return {
        startSec: candidate,
        endSec: Number(Math.max(candidate + 0.5, end).toFixed(2))
      };
    }

    const fallbackStart = Number((Math.max(...intervals.map((iv) => iv.end)) + 0.2).toFixed(2));
    return { startSec: fallbackStart, endSec: Number((fallbackStart + 3).toFixed(2)) };
  }

  function addNewSegment({ atPlayhead = false } = {}) {
    const activeProject = projectRef.current || project;
    if (!activeProject) return;
    recordUndoSnapshot('Thêm phân đoạn mới');
    const maxDur = Math.max(0, (activeProject.videoDurationSec || 0) + totalFreezeSec);
    const segs = activeProject.segments || [];
    const { startSec, endSec } = findNonOverlappingSegmentSlot(segs, {
      atPlayhead,
      playheadSec,
      maxDur,
      defaultDur: 4
    });
    const newSeg = {
      id: safeUuid(),
      startSec,
      endSec,
      autoFitEnd: true,
      subtitleText: '',
      spokenText: ''
    };
    const nextSegments = [...segs, newSeg]
      .sort((a, b) => Number(a.startSec || 0) - Number(b.startSec || 0))
      .map((s, idx) => ({ ...s, index: idx + 1 }));
    setProject((prev) => ({ ...prev, segments: nextSegments }));
    setSelectedSegId(newSeg.id);
    if (previewMode === 'final') setPreviewMode('sync');
    scheduleSaveProject({ segments: nextSegments }, { immediate: true });
    requestAnimationFrame(() => {
      scrollSegmentIntoList(newSeg.id);
      scrollTimelineToSec(newSeg.startSec);
      const ta = segmentCardRefs.current.get(newSeg.id)?.querySelector('textarea');
      ta?.focus();
    });
  }

  function handleAddSegmentAtPlayhead() {
    addNewSegment({ atPlayhead: true });
  }

  function handleDeleteSegment(segId) {
    const activeProject = projectRef.current || project;
    if (!activeProject) return;
    const seg = (activeProject.segments || []).find((s) => s.id === segId);
    recordUndoSnapshot(`Xóa đoạn #${seg?.index || ''}`);
    if (playingSegId === segId && segPreviewAudioRef.current) {
      segPreviewAudioRef.current.pause();
      segPreviewAudioRef.current.currentTime = 0;
      setPlayingSegId(null);
    }
    const nextSegments = (activeProject.segments || [])
      .filter((s) => s.id !== segId)
      .map((s, idx) => ({ ...s, index: idx + 1 }));
    setProject((prev) => ({ ...prev, segments: nextSegments }));
    if (previewMode === 'final') setPreviewMode('sync');
    scheduleSaveProject({ segments: nextSegments }, { immediate: true });
  }

  function handleAddSticker(type, dropCoords = null) {
    if (!project) return;
    const tpl = STICKER_CATALOG.find((t) => t.type === type) || STICKER_CATALOG[0];
    recordUndoSnapshot(`Thêm ${tpl.label}`);

    const maxDur = (project.videoDurationSec || 0) + totalFreezeSec;
    const defaultStart = activeSegmentAtPlayhead
      ? Number((activeSegmentAtPlayhead.effectiveStartSec ?? activeSegmentAtPlayhead.startSec).toFixed(2))
      : Number(playheadSec.toFixed(2));
    const defaultEnd = activeSegmentAtPlayhead
      ? Number((activeSegmentAtPlayhead.effectiveEndSec ?? activeSegmentAtPlayhead.endSec).toFixed(2))
      : Number(Math.min(maxDur > defaultStart + 0.5 ? maxDur : defaultStart + 3.5, defaultStart + 3.5).toFixed(2));

    const newStk = createStickerFromTemplate(tpl, {
      startSec: defaultStart,
      endSec: Math.max(defaultStart + 0.5, defaultEnd),
      xPct: dropCoords?.xPct,
      yPct: dropCoords?.yPct
    });

    const nextStickers = [...(project.stickers || []), newStk];
    setProject((prev) => ({ ...prev, stickers: nextStickers }));
    setSelectedStickerId(newStk.id);
    if (previewMode === 'final') setPreviewMode('sync');
    scheduleSaveProject({ stickers: nextStickers }, { immediate: true });
  }

  function handleUpdateSticker(stickerId, patch, { immediate = false } = {}) {
    const activeProject = projectRef.current || project;
    if (!activeProject) return;
    recordUndoSnapshot('Chỉnh sticker', `stk:${stickerId}`);
    const nextStickers = (activeProject.stickers || []).map((s) =>
      s.id === stickerId ? { ...s, ...patch } : s
    );
    setProject((prev) => ({ ...prev, stickers: nextStickers }));
    if (previewMode === 'final') setPreviewMode('sync');
    scheduleSaveProject({ stickers: nextStickers }, { immediate });
  }

  function startTimelineItemDrag(e, { kind, item, mode, totalDur, label }) {
    if (e.button !== 0 || !item) return;
    e.preventDefault();
    e.stopPropagation();

    const gridRect = timelineGridRef.current?.getBoundingClientRect();
    const gridW = Math.max(1, gridRect?.width || 1);
    const startX = e.clientX;
    const origStart = Math.max(0, Number(item.startSec || 0));
    const origEnd = Math.max(origStart + 0.2, Number(item.endSec || origStart + 1));
    const origDur = origEnd - origStart;
    const minDur = kind === 'segment' ? 0.3 : 0.2;
    const maxDur = Math.max(minDur, Number(totalDur || origEnd));

    let moved = false;
    let latestStart = origStart;
    let latestEnd = origEnd;

    const prevCursor = document.body.style.cursor;
    const prevSelect = document.body.style.userSelect;
    document.body.style.cursor = mode === 'move' ? 'grabbing' : 'ew-resize';
    document.body.style.userSelect = 'none';

    const snap = (val, fine) => {
      const step = fine ? 0.05 : 0.1;
      return Number((Math.round(val / step) * step).toFixed(2));
    };

    const onMove = (ev) => {
      const dx = ev.clientX - startX;
      if (!moved && Math.abs(dx) < 3) return;
      moved = true;
      const dt = (dx / gridW) * maxDur;

      if (mode === 'move') {
        const clampedStart = Math.max(0, Math.min(maxDur - origDur, snap(origStart + dt, ev.shiftKey)));
        latestStart = Number(clampedStart.toFixed(2));
        latestEnd = Number((clampedStart + origDur).toFixed(2));
      } else if (mode === 'start') {
        latestStart = Math.max(0, Math.min(origEnd - minDur, snap(origStart + dt, ev.shiftKey)));
        latestEnd = Number(origEnd.toFixed(2));
      } else {
        latestStart = Number(origStart.toFixed(2));
        latestEnd = Math.min(maxDur, Math.max(origStart + minDur, snap(origEnd + dt, ev.shiftKey)));
      }

      setTimelineDrag({ kind, id: item.id, label, startSec: latestStart, endSec: latestEnd });
    };

    const onUp = () => {
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevSelect;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setTimelineDrag(null);

      if (!moved) return;
      suppressTimelineClickRef.current = true;
      setTimeout(() => {
        suppressTimelineClickRef.current = false;
      }, 60);

      if (Math.abs(latestStart - origStart) < 0.01 && Math.abs(latestEnd - origEnd) < 0.01) {
        return;
      }

      if (kind === 'segment') {
        setSelectedSegId(item.id);
        if (previewMode === 'final') setPreviewMode('sync');
        updateSegmentField(item.id, { startSec: latestStart, endSec: latestEnd }, { immediate: true });
      } else if (kind === 'sticker') {
        setSelectedStickerId(item.id);
        if (previewMode === 'final') setPreviewMode('sync');
        handleUpdateSticker(item.id, { startSec: latestStart, endSec: latestEnd }, { immediate: true });
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  function handleDuplicateSticker(stk) {
    if (!project || !stk) return;
    recordUndoSnapshot('Nhân bản sticker');
    const copy = {
      ...stk,
      id: safeUuid(),
      xPct: Math.min(94 - stk.wPct, stk.xPct + 3),
      yPct: Math.min(94 - stk.hPct, stk.yPct + 3)
    };
    const nextStickers = [...(project.stickers || []), copy];
    setProject((prev) => ({ ...prev, stickers: nextStickers }));
    setSelectedStickerId(copy.id);
    scheduleSaveProject({ stickers: nextStickers }, { immediate: true });
  }

  function handleDeleteSticker(stickerId) {
    if (!project) return;
    recordUndoSnapshot('Xóa sticker');
    const nextStickers = (project.stickers || []).filter((s) => s.id !== stickerId);
    setProject((prev) => ({ ...prev, stickers: nextStickers }));
    if (selectedStickerId === stickerId) setSelectedStickerId(null);
    scheduleSaveProject({ stickers: nextStickers }, { immediate: true });
  }

  async function handleSynthesizeAll(onlySegmentId = null) {
    const activeProject = projectRef.current || project;
    if (!activeProject) return;
    const segs = activeProject.segments || [];
    if (onlySegmentId) {
      const targetSeg = segs.find((s) => s.id === onlySegmentId);
      if (!targetSeg || !String(targetSeg.spokenText || targetSeg.subtitleText || '').trim()) {
        setErrorMsg(
          `Vui lòng nhập nội dung lời đọc cho đoạn #${targetSeg?.index || ''} trước khi tạo giọng.`
        );
        const ta = segmentCardRefs.current.get(onlySegmentId)?.querySelector('textarea');
        ta?.focus();
        return;
      }
    } else if (!segs.some((s) => String(s.spokenText || s.subtitleText || '').trim())) {
      setErrorMsg('Vui lòng nhập nội dung lời đọc cho ít nhất 1 phân đoạn trước khi tạo giọng.');
      return;
    }

    setErrorMsg('');
    if (onlySegmentId) setRegeneratingSegId(onlySegmentId);
    try {
      // Flush any pending edits immediately before starting/queuing synthesis
      clearTimeout(saveTimerRef.current);
      pendingPatchRef.current = {};
      saveSeqRef.current += 1;
      const savePayload = onlySegmentId
        ? { segments: segs }
        : {
            title: activeProject.title,
            segments: segs,
            stickers: activeProject.stickers || [],
            editorConfig: activeProject.editorConfig
          };
      const saveRes = await api.updateVideoProject(activeProject.id, savePayload);
      if (saveRes?.project) {
        setProject((prev) => mergeServerProject(prev, saveRes.project));
        if (typeof saveRes.project.rawScript === 'string' && !rawScriptFocusedRef.current) {
          setRawScript(saveRes.project.rawScript);
        }
      }

      const synthRes = await api.synthesizeVideoProject(activeProject.id, { onlySegmentId });
      if (synthRes?.project) {
        setProject((prev) => mergeServerProject(prev, synthRes.project));
      }
      if (!sseRef.current || sseRef.current.readyState === 2) {
        attachSse(activeProject.id);
      }
    } catch (err) {
      setErrorMsg(err.message);
    } finally {
      setRegeneratingSegId(null);
    }
  }

  async function handleRenderMp4() {
    if (!project) return;
    setErrorMsg('');
    try {
      clearTimeout(saveTimerRef.current);
      pendingPatchRef.current = {};
      saveSeqRef.current += 1;
      await api.updateVideoProject(project.id, {
        title: project.title,
        segments: project.segments,
        stickers: project.stickers || [],
        editorConfig: project.editorConfig
      });
      await api.renderVideoProject(project.id);
      if (!sseRef.current || sseRef.current.readyState === 2) {
        attachSse(project.id);
      }
    } catch (err) {
      setErrorMsg(err.message);
    }
  }

  async function handleUploadBgm(file) {
    if (!file || !project) return;
    setUploadingBgm(true);
    setErrorMsg('');
    try {
      const res = await api.uploadVideoBgm(project.id, file);
      setProject(res.project);
    } catch (err) {
      setErrorMsg(err.message);
    } finally {
      setUploadingBgm(false);
    }
  }

  const myWorkspaceId = getWorkspaceId();
  const isProjectOwner = project
    ? (project.canManage ?? (!project.workspaceId || project.workspaceId === myWorkspaceId))
    : false;

  async function handleToggleShareProject() {
    if (!project || !isProjectOwner) return;
    try {
      const res = await api.updateVideoProject(project.id, {
        isShared: !project.isShared
      });
      if (res?.project) {
        setProject(res.project);
        await refreshProjectsList();
      }
    } catch (err) {
      setErrorMsg(err.message);
    }
  }

  async function handleDeleteCurrentProject() {
    if (!project) return;
    if (!confirm(`Xóa dự án video "${project.title}" và các file liên quan?`)) return;
    await api.deleteVideoProject(project.id);
    localStorage.removeItem(ACTIVE_VIDEO_PROJECT_KEY);
    const list = await refreshProjectsList();
    if (list[0]) {
      await selectProjectById(list[0].id);
    } else {
      setProject(null);
    }
  }

  async function handleExportCapCut() {
    if (!project) return;
    setErrorMsg('');
    setExportingCapCut(true);
    try {
      clearTimeout(saveTimerRef.current);
      pendingPatchRef.current = {};
      saveSeqRef.current += 1;
      await api.updateVideoProject(project.id, {
        title: project.title,
        segments: project.segments,
        stickers: project.stickers || [],
        editorConfig: project.editorConfig
      });
      const url = withAuthCode(`/api/video-projects/${project.id}/capcut.zip`);
      const a = document.createElement('a');
      a.href = url;
      a.download = '';
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (err) {
      setErrorMsg(err.message);
    } finally {
      setTimeout(() => setExportingCapCut(false), 1200);
    }
  }

  function playSingleSegmentAudio(seg) {
    if (!project || !seg.hasAudio || !segPreviewAudioRef.current) return;
    const aud = segPreviewAudioRef.current;
    if (playingSegId === seg.id && !aud.paused) {
      aud.pause();
      aud.currentTime = 0;
      setPlayingSegId(null);
      return;
    }
    if (isVideoPlayingRef.current) {
      isVideoPlayingRef.current = false;
      setIsVideoPlaying(false);
      videoRef.current?.pause();
      audioEngineRef.current?.pauseAll();
      bgmAudioRef.current?.pause();
    }
    setPlayingSegId(seg.id);
    aud.src = getSegmentAudioUrl(project.id, seg);
    aud.play().catch(() => {
      setPlayingSegId((cur) => (cur === seg.id ? null : cur));
    });
  }

  const stickerTimelineLanes = useMemo(() => {
    const sorted = (project?.stickers || [])
      .map((stk, origIdx) => ({ stk, origIdx }))
      .sort(
        (a, b) => Number(a.stk.startSec || 0) - Number(b.stk.startSec || 0) || a.origIdx - b.origIdx
      );

    const lanes = [];
    for (const item of sorted) {
      const start = Number(item.stk.startSec || 0);
      const end = Math.max(start + 0.1, Number(item.stk.endSec || start + 0.5));
      let placed = false;
      for (const lane of lanes) {
        if (start >= lane.lastEnd - 0.02) {
          lane.items.push(item);
          lane.lastEnd = end;
          placed = true;
          break;
        }
      }
      if (!placed) {
        lanes.push({ lastEnd: end, items: [item] });
      }
    }
    return lanes;
  }, [project?.stickers]);

  const activeSegmentAtPlayhead = useMemo(() => {
    if (!project?.segments?.length) return null;
    if (selectedSegId) {
      const sel = project.segments.find((s) => s.id === selectedSegId);
      if (sel) {
        const sStart = sel.hasAudio ? sel.effectiveStartSec : sel.startSec;
        const sEnd = sel.hasAudio ? sel.effectiveEndSec : sel.endSec;
        if (playheadSec >= sStart - 0.05 && playheadSec <= sEnd + 0.05) {
          return sel;
        }
      }
    }
    return (
      project.segments.find(
        (s) => playheadSec >= s.effectiveStartSec && playheadSec <= s.effectiveEndSec
      ) ||
      project.segments.find((s) => playheadSec >= s.startSec && playheadSec <= s.endSec) ||
      null
    );
  }, [project?.segments, playheadSec, selectedSegId]);

  const zoomEffects = config.zoomEffects || [];
  const STICKER_ROW_PX = 22;
  const stickerAreaHeight = collapseStickerLanes
    ? 28
    : Math.max(28, stickerTimelineLanes.length * STICKER_ROW_PX + 8);
  const freezeTrackOffset = 94 + stickerAreaHeight;
  const zoomTrackOffset = freezeTrackOffset + (normalizedFreezes.length > 0 ? 24 : 0);
  const bgmTrackOffset = zoomTrackOffset + (zoomEffects.length > 0 ? 24 : 0);

  const activeFreezeAtPlayhead = useMemo(() => {
    if (previewMode !== 'sync' || normalizedFreezes.length === 0) return null;
    return (
      normalizedFreezes.find(
        (f) => playheadSec >= f.startSec && playheadSec < f.endSec
      ) || null
    );
  }, [previewMode, normalizedFreezes, playheadSec]);

  // Master Timeline Clock: drives real-time per-segment voiceover sync (always active in sync mode),
  // Freeze holds (pauses <video> at sourceSec while timeline & voiceover advance), and 60fps Zoom interpolation.
  useEffect(() => {
    if (!isVideoPlaying || previewMode !== 'sync') return;

    let rafId = 0;
    let lastPerf = performance.now();
    const totalTimelineDur = (project?.videoDurationSec || 0) + totalFreezeSec;
    const hasVisualClockEffects = normalizedFreezes.length > 0 || zoomEffects.length > 0;

    const tick = (now) => {
      const dt = Math.min(0.1, Math.max(0, (now - lastPerf) / 1000)) * previewSpeed;
      lastPerf = now;

      const vid = videoRef.current;
      const curT = playheadRef.current;

      if (!hasVisualClockEffects) {
        if (vid) {
          playheadRef.current = vid.currentTime;
        }
        syncLiveAudioAt(playheadRef.current, true);
        rafId = requestAnimationFrame(tick);
        return;
      }

      const mapped = mapTimelineToSourceClient(curT, normalizedFreezes);

      if (mapped.isFrozen) {
        if (vid && !vid.paused) vid.pause();
        if (vid && Math.abs(vid.currentTime - mapped.sourceSec) > 0.08) {
          vid.currentTime = mapped.sourceSec;
        }
        const nextT = Math.min(totalTimelineDur, curT + dt);
        playheadRef.current = nextT;
        setPlayheadSec(nextT);
        setSmoothTimeSec(nextT);
        syncLiveAudioAt(nextT, true);

        // Exiting freeze window -> resume <video> seamlessly
        if (nextT >= mapped.freeze.endSec && vid) {
          vid.currentTime = mapped.freeze.sourceSec;
          vid.play().catch(() => {});
        }
        if (nextT >= totalTimelineDur) {
          isVideoPlayingRef.current = false;
          setIsVideoPlaying(false);
          audioEngineRef.current?.pauseAll();
          bgmAudioRef.current?.pause();
          return;
        }
      } else if (vid) {
        const nextT = vid.currentTime + mapped.accBefore;
        // Check if moving <video> just crossed an upcoming freeze trigger point
        const nextFreeze = normalizedFreezes.find(
          (f) => curT < f.endSec - 0.02 && vid.currentTime >= f.sourceSec - 0.02 && nextT >= f.startSec
        );
        if (nextFreeze) {
          vid.pause();
          vid.currentTime = nextFreeze.sourceSec;
          playheadRef.current = nextFreeze.startSec;
          setPlayheadSec(nextFreeze.startSec);
          setSmoothTimeSec(nextFreeze.startSec);
          syncLiveAudioAt(nextFreeze.startSec, true);
        } else if (vid.ended && curT < totalTimelineDur - 0.05) {
          // Handle freeze placed right at the very end of the video
          const adv = Math.min(totalTimelineDur, curT + dt);
          playheadRef.current = adv;
          setPlayheadSec(adv);
          setSmoothTimeSec(adv);
          syncLiveAudioAt(adv, true);
          if (adv >= totalTimelineDur) {
            isVideoPlayingRef.current = false;
            setIsVideoPlaying(false);
            audioEngineRef.current?.pauseAll();
            bgmAudioRef.current?.pause();
            return;
          }
        } else {
          playheadRef.current = nextT;
          setSmoothTimeSec(nextT);
          syncLiveAudioAt(nextT, true);
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isVideoPlaying, previewMode, previewSpeed, normalizedFreezes, zoomEffects.length, project?.videoDurationSec, totalFreezeSec]);

  const liveZoom = useMemo(() => {
    if (previewMode !== 'sync' || zoomEffects.length === 0) return { scale: 1, fx: 50, fy: 50 };
    return computeLiveZoomTransform(zoomEffects, smoothTimeSec);
  }, [previewMode, zoomEffects, smoothTimeSec]);

  const activeSelectedZoom = useMemo(
    () => zoomEffects.find((z) => z.id === (pickingZoomId || selectedZoomId)) || null,
    [zoomEffects, pickingZoomId, selectedZoomId]
  );

  // Automatically scroll segment list to follow active playhead segment
  useEffect(() => {
    if (!autoFollowList || !activeSegmentAtPlayhead?.id) return;
    scrollSegmentIntoList(activeSegmentAtPlayhead.id);
  }, [autoFollowList, activeSegmentAtPlayhead?.id, scrollSegmentIntoList]);

  const segSummary = useMemo(() => {
    const segs = project?.segments || [];
    return {
      total: segs.length,
      ready: segs.filter((s) => s.hasAudio).length,
      spedUp: segs.filter((s) => s.fitStatus === 'sped_up').length,
      overflow: segs.filter((s) => s.fitStatus === 'overflow').length
    };
  }, [project?.segments]);

  const isBusy =
    project && (project.status === 'synthesizing' || project.status === 'rendering');
  const voices = bootstrap?.voices || [];
  const styles = bootstrap?.styles || [];
  const dur = Math.max(1, Number(project?.videoDurationSec || 1) + totalFreezeSec);

  // Derive active workflow step (1..4)
  const currentStep = !project || forceUploadStep
    ? 1
    : showScriptBox
      ? 2
      : previewMode === 'final' && project.hasOutputMp4
        ? 4
        : 3;

  function goToStep(stepNum) {
    if (stepNum === 1) {
      setForceUploadStep(true);
      return;
    }
    if (!project) return;
    setForceUploadStep(false);
    if (stepNum === 2) {
      setPreviewMode('sync');
      setShowScriptBox(true);
      setLayout((prev) => (prev.showRight ? prev : { ...prev, showRight: true }));
    } else if (stepNum === 3) {
      setPreviewMode('sync');
      setShowScriptBox(false);
      setLayout((prev) => (prev.showTools ? prev : { ...prev, showTools: true }));
    } else if (stepNum === 4 && project.hasOutputMp4) {
      setShowScriptBox(false);
      setPreviewMode('final');
    }
  }

  function handleBackStep() {
    if (currentStep > 1) {
      goToStep(currentStep - 1);
    }
  }

  // Sync fullscreen state when viewing video + stickers + subtitles in fullscreen
  useEffect(() => {
    const onFsChange = () => {
      setIsViewportFullscreen(document.fullscreenElement === viewportRef.current);
      setPreviewZoom(1);
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Reset preview canvas zoom when switching projects
  useEffect(() => {
    setPreviewZoom(1);
  }, [project?.id]);

  // Ctrl + Mouse Wheel over video stage smoothly zooms the preview canvas (without affecting export)
  useEffect(() => {
    const el = stageScrollRef.current;
    if (!el) return;
    const onWheel = (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.25 : -0.25;
      setPreviewZoom((z) => Math.max(1, Math.min(3.5, Math.round((z + delta) * 100) / 100)));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [project?.id, forceUploadStep]);

  // Ctrl + Mouse Wheel over the timeline zooms in/out anchored to the cursor position
  useEffect(() => {
    const el = timelineScrollRef.current;
    if (!el) return;
    const onWheel = (e) => {
      if (!e.ctrlKey) return;
      if (e.deltaY === 0) return;

      e.preventDefault();
      const scrollRect = el.getBoundingClientRect();
      const gridEl = timelineGridRef.current;
      const trackAreaW = Math.max(100, el.clientWidth - 116);
      const oldGridW = Math.max(trackAreaW, gridEl?.clientWidth || trackAreaW);
      const cursorViewportX = Math.max(0, Math.min(trackAreaW, e.clientX - scrollRect.left - 116));
      const frac = Math.max(0, Math.min(1, (el.scrollLeft + cursorViewportX) / oldGridW));

      setTimelineZoom((prev) => {
        const factor = e.deltaY < 0 ? 1.2 : 1 / 1.2;
        let next = Math.round(prev * factor * 10) / 10;
        if (next === prev) {
          next = e.deltaY < 0 ? +(prev + 0.1).toFixed(1) : +(prev - 0.1).toFixed(1);
        }
        next = Math.max(1, Math.min(12, next));
        if (next !== prev) {
          pendingTimelineScrollRef.current = Math.max(0, frac * (trackAreaW * next) - cursorViewportX);
        }
        return next;
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [project?.id, forceUploadStep, editorToolTab, layout.showTools]);

  useLayoutEffect(() => {
    if (pendingTimelineScrollRef.current == null) return;
    const el = timelineScrollRef.current;
    if (el) el.scrollLeft = pendingTimelineScrollRef.current;
    pendingTimelineScrollRef.current = null;
  }, [timelineZoom]);

  function toggleViewportFullscreen() {
    if (document.fullscreenElement === viewportRef.current) {
      document.exitFullscreen?.().catch(() => {});
    } else {
      viewportRef.current?.requestFullscreen?.().catch(() => {});
    }
  }

  // Global Ctrl+Z / Ctrl+Y shortcuts when not typing in an input/textarea
  useEffect(() => {
    function onKeyDown(e) {
      const tag = (e.target?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
        if (undoStack.length > 0) {
          e.preventDefault();
          handleUndo();
        }
      } else if (
        (e.ctrlKey || e.metaKey) &&
        (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))
      ) {
        if (redoStack.length > 0) {
          e.preventDefault();
          handleRedo();
        }
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [undoStack.length, redoStack.length, handleUndo, handleRedo]);

  const hasActiveProject = Boolean(project && !forceUploadStep);
  const clampedDockHeight = Math.max(
    170,
    Math.min(520, Number(layout.dockHeight || DEFAULT_LAYOUT.dockHeight))
  );
  const videoAspectRatio = Math.max(
    0.25,
    Math.min(4, (project?.videoWidth || 16) / (project?.videoHeight || 9))
  );

  return (
    <div
      className={
        hasActiveProject
          ? 'flex flex-col gap-2 xl:flex-1 xl:min-h-0'
          : 'space-y-4 xl:flex-1 xl:overflow-y-auto'
      }
    >
      <audio
        ref={segPreviewAudioRef}
        onEnded={() => setPlayingSegId(null)}
        onError={() => setPlayingSegId(null)}
        className="hidden"
      />
      <input
        ref={videoInputRef}
        type="file"
        accept="video/mp4,video/quicktime,video/webm,video/x-matroska,.mp4,.mov,.webm,.mkv"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleUploadVideo(f);
          e.target.value = '';
        }}
      />
      <input
        ref={replaceVideoInputRef}
        type="file"
        accept="video/mp4,video/quicktime,video/webm,video/x-matroska,.mp4,.mov,.webm,.mkv"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleReplaceVideo(f);
          e.target.value = '';
        }}
      />

      {!hasActiveProject ? (
        <>
          {/* Header Bar (Step 1 / Welcome View) */}
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-violet-500/15 text-violet-400 flex items-center justify-center shrink-0">
                <Clapperboard className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-white">
                  Studio Lồng Tiếng & Dựng Video Online (Script → MP4 Thành Phẩm)
                </h2>
                <p className="text-xs text-slate-400">
                  Tải video lên → AI phân tích mọi định dạng kịch bản theo mốc giờ → Khớp giọng đồng nhất & chỉnh sửa timeline → Xuất MP4
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {projectsList.length > 0 && (
                <select
                  value=""
                  onChange={(e) => {
                    if (e.target.value) selectProjectById(e.target.value);
                  }}
                  className="bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-white max-w-[260px]"
                >
                  <option value="">-- Mở dự án hiện có ({projectsList.length}) --</option>
                  {projectsList.map((p) => {
                    const isSharedFromOther =
                      p.isShared && !p.canManage && p.workspaceId && p.workspaceId !== myWorkspaceId;
                    const prefix = isSharedFromOther ? '[Chung] ' : p.isShared ? '[Chia sẻ] ' : '';
                    return (
                      <option key={p.id} value={p.id}>
                        {prefix}{p.title} ({fmtTime(p.videoDurationSec, false)})
                      </option>
                    );
                  })}
                </select>
              )}

              <button
                type="button"
                disabled={uploadingVideo}
                onClick={() => videoInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-semibold px-3.5 py-2 rounded-lg transition"
              >
                {uploadingVideo ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Upload className="w-3.5 h-3.5" />
                )}
                {uploadingVideo ? 'Đang tải video...' : project ? 'Tải Video Mới' : 'Upload Video'}
              </button>
            </div>
          </div>

          {errorMsg && (
            <div className="bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs rounded-xl px-4 py-3 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Step 1 Dropzone when no video uploaded yet OR user stepped back to Step 1 */}
          <div className="space-y-3">
            {project && forceUploadStep && (
              <div className="bg-indigo-500/10 border border-indigo-500/30 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-indigo-200">
                  Đang tạm quay về Bước 1. Dự án hiện tại <strong>{project.title}</strong> vẫn được giữ nguyên.
                </span>
                <button
                  type="button"
                  onClick={() => setForceUploadStep(false)}
                  className="inline-flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-500 text-white font-semibold px-3 py-1.5 rounded-lg transition"
                >
                  Tiếp tục dự án "{project.title}"
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const f = e.dataTransfer.files?.[0];
                if (f) handleUploadVideo(f);
              }}
              onClick={() => videoInputRef.current?.click()}
              className="cursor-pointer bg-slate-900/70 hover:bg-slate-900 border-2 border-dashed border-slate-800 hover:border-indigo-500/60 rounded-2xl p-14 text-center space-y-3 transition"
            >
              <div className="w-14 h-14 rounded-2xl bg-indigo-500/15 text-indigo-400 flex items-center justify-center mx-auto">
                {uploadingVideo ? (
                  <Loader2 className="w-7 h-7 animate-spin" />
                ) : (
                  <Film className="w-7 h-7" />
                )}
              </div>
              <h3 className="text-base font-semibold text-white">
                {uploadingVideo
                  ? 'Đang tải và đọc thông số video...'
                  : 'Kéo thả hoặc bấm để Upload Video gốc (.mp4, .mov, .webm)'}
              </h3>
              <p className="text-xs text-slate-400 max-w-lg mx-auto">
                Sau khi tải video lên, bạn chỉ cần dán kịch bản (SRT, mốc giờ tự do hoặc văn bản từ AI khác), hệ thống sẽ tự động gắn giọng đọc vào từng mốc thời gian và mở bàn dựng timeline online.
              </p>
            </div>

            {projectsList.length > 0 && (
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-2.5">
                <div className="text-xs font-semibold text-slate-200">
                  Mở nhanh dự án hiện có / Team đang chia sẻ ({projectsList.length})
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {projectsList.map((p) => {
                    const isSharedFromOther =
                      p.isShared && !p.canManage && p.workspaceId && p.workspaceId !== myWorkspaceId;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => selectProjectById(p.id)}
                        className="text-left bg-slate-950 hover:bg-slate-800/80 border border-slate-800 hover:border-indigo-500/50 rounded-xl px-3 py-2.5 flex items-center justify-between gap-2 transition"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-white truncate">
                            {p.title}
                          </div>
                          <div className="text-[11px] text-slate-400 flex items-center gap-1.5 mt-0.5">
                            <span className="font-mono">{fmtTime(p.videoDurationSec, false)}</span>
                            {isSharedFromOther ? (
                              <span className="text-sky-300">• Chia sẻ bởi {p.createdBy || 'Team'}</span>
                            ) : p.isShared ? (
                              <span className="text-sky-300">• Đang chia sẻ chung</span>
                            ) : (
                              <span>• Riêng tư</span>
                            )}
                          </div>
                        </div>
                        <ArrowRight className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </>
      ) : (
        <>
          {/* Compact Single-Row NLE Studio Bar (saves vertical room so Video + Timeline stay visible together) */}
          <div className="bg-slate-900/95 border border-slate-800 rounded-xl px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
            {/* Left: Project Selector, Upload, Share/Delete & Workflow Steps */}
            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
              {projectsList.length > 0 && (
                <select
                  value={project?.id || ''}
                  onChange={(e) => selectProjectById(e.target.value)}
                  className="bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1 text-xs text-white max-w-[190px]"
                  title="Chọn dự án video"
                >
                  {projectsList.map((p) => {
                    const isSharedFromOther =
                      p.isShared && !p.canManage && p.workspaceId && p.workspaceId !== myWorkspaceId;
                    const prefix = isSharedFromOther ? '[Chung] ' : p.isShared ? '[Chia sẻ] ' : '';
                    return (
                      <option key={p.id} value={p.id}>
                        {prefix}{p.title} ({fmtTime(p.videoDurationSec, false)})
                      </option>
                    );
                  })}
                </select>
              )}

              <button
                type="button"
                disabled={uploadingVideo}
                onClick={() => videoInputRef.current?.click()}
                className="inline-flex items-center gap-1 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-[11px] font-semibold px-2.5 py-1 rounded-lg transition"
                title="Tải lên một video mới"
              >
                {uploadingVideo ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Upload className="w-3.5 h-3.5" />
                )}
                {uploadingVideo ? 'Đang tải...' : 'Video mới'}
              </button>

              {isProjectOwner ? (
                <>
                  <button
                    type="button"
                    onClick={handleToggleShareProject}
                    className={`inline-flex items-center gap-1 text-[11px] px-2.5 py-1 rounded-lg border transition ${
                      project.isShared
                        ? 'bg-sky-500/20 hover:bg-sky-500/30 border-sky-500/40 text-sky-200'
                        : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-300'
                    }`}
                    title={
                      project.isShared
                        ? 'Dự án đang chia sẻ chung với cả team. Nhấn để chuyển về riêng tư.'
                        : 'Chỉ mình bạn thấy dự án này. Nhấn để chia sẻ cho cả team cùng chỉnh sửa.'
                    }
                  >
                    <Share2 className="w-3 h-3" />
                    {project.isShared ? 'Đang chia sẻ' : 'Chia sẻ team'}
                  </button>
                  <button
                    type="button"
                    onClick={handleDeleteCurrentProject}
                    className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 transition"
                    title="Xóa dự án này"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </>
              ) : (
                <span
                  className="inline-flex items-center gap-1 text-[11px] px-2 py-1 rounded-lg bg-sky-500/15 border border-sky-500/30 text-sky-200"
                  title="Dự án được đồng nghiệp chia sẻ chung — mọi thay đổi sẽ lưu chung trên dự án này."
                >
                  <Users className="w-3 h-3" />
                  Chỉnh chung ({project.createdBy || 'Team'})
                </span>
              )}

              <span className="hidden lg:inline-block w-px h-4 bg-slate-800 mx-0.5" />

              <button
                type="button"
                disabled={currentStep <= 1}
                onClick={handleBackStep}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium bg-slate-800 hover:bg-slate-700 disabled:opacity-35 text-slate-200 transition"
                title="Quay lại bước quy trình trước đó"
              >
                <ArrowLeft className="w-3 h-3" />
                Trước
              </button>

              {[
                { num: 1, label: '1. Video', enabled: true },
                { num: 2, label: '2. Kịch bản', enabled: true },
                { num: 3, label: '3. Dựng', enabled: true },
                { num: 4, label: '4. Thành phẩm', enabled: Boolean(project.hasOutputMp4) }
              ].map((st) => {
                const active = currentStep === st.num;
                return (
                  <button
                    key={st.num}
                    type="button"
                    disabled={!st.enabled}
                    onClick={() => goToStep(st.num)}
                    className={`px-2 py-1 rounded-md text-[11px] font-medium transition disabled:opacity-35 ${
                      active
                        ? 'bg-indigo-600 text-white'
                        : 'bg-slate-950 text-slate-400 hover:text-white border border-slate-800'
                    }`}
                  >
                    {st.label}
                  </button>
                );
              })}
            </div>

            {/* Right: Save Status + Panel Toggles + Undo/Redo */}
            <div className="flex flex-wrap items-center gap-1.5">
              {savingEdits ? (
                <span className="text-[11px] text-slate-400 px-1.5">Đang lưu...</span>
              ) : syncingAudio ? (
                <span className="inline-flex items-center gap-1 text-[11px] text-sky-300 bg-sky-500/10 border border-sky-500/30 px-2 py-0.5 rounded-md">
                  <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                  Đang đồng bộ âm thanh...
                </span>
              ) : (
                !isBusy &&
                project.status !== 'failed' &&
                project.stageMessage && (
                  <span
                    title={project.stageMessage}
                    className="hidden 2xl:inline-flex items-center gap-1 text-[11px] text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 px-2 py-0.5 rounded-md max-w-[220px] truncate"
                  >
                    <CheckCircle2 className="w-3 h-3 shrink-0" />
                    <span className="truncate">{project.stageMessage}</span>
                  </span>
                )
              )}

              <div className="flex items-center gap-1 bg-slate-950/80 border border-slate-800 rounded-lg p-0.5">
                {[
                  { key: 'showLeft', label: 'Sticker' },
                  { key: 'showTools', label: 'Timeline & Công cụ' },
                  { key: 'showRight', label: 'Kịch bản' }
                ].map((panel) => {
                  const visible = Boolean(layout[panel.key]);
                  return (
                    <button
                      key={panel.key}
                      type="button"
                      onClick={() =>
                        setLayout((prev) => ({ ...prev, [panel.key]: !prev[panel.key] }))
                      }
                      title={visible ? `Ẩn bảng ${panel.label}` : `Hiện bảng ${panel.label}`}
                      className={`px-2 py-0.5 rounded-md text-[11px] font-medium transition ${
                        visible
                          ? 'bg-indigo-600/25 text-indigo-200 border border-indigo-500/40'
                          : 'text-slate-500 hover:text-slate-300 border border-transparent'
                      }`}
                    >
                      {panel.label}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => setLayout({ ...DEFAULT_LAYOUT })}
                  title="Hiện lại tất cả bảng và đặt kích thước mặc định"
                  className="p-1 rounded-md text-slate-400 hover:text-white hover:bg-slate-800 transition"
                >
                  <RotateCcw className="w-3 h-3" />
                </button>
              </div>

              <button
                type="button"
                disabled={undoStack.length === 0}
                onClick={handleUndo}
                title={
                  undoStack.length > 0
                    ? `Hoàn tác: ${undoStack[undoStack.length - 1].label} (Ctrl+Z)`
                    : 'Chưa có thao tác để hoàn tác'
                }
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium bg-slate-800 hover:bg-slate-700 disabled:opacity-35 text-slate-200 transition"
              >
                <Undo2 className="w-3.5 h-3.5" />
                {undoStack.length > 0 ? undoStack.length : ''}
              </button>

              <button
                type="button"
                disabled={redoStack.length === 0}
                onClick={handleRedo}
                title="Làm lại thao tác vừa hoàn tác (Ctrl+Y)"
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium bg-slate-800 hover:bg-slate-700 disabled:opacity-35 text-slate-200 transition"
              >
                <Redo2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {errorMsg && (
            <div className="bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs rounded-xl px-3.5 py-2 flex items-start gap-2 shrink-0">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
              <span>{errorMsg}</span>
            </div>
          )}

          {replaceNotice && (
            <div
              className={`text-xs rounded-xl px-3.5 py-2 flex items-center justify-between gap-2 shrink-0 border ${
                replaceNotice.tone === 'warn'
                  ? 'bg-amber-500/10 border-amber-500/30 text-amber-200'
                  : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
              }`}
            >
              <div className="flex items-start gap-2">
                {replaceNotice.tone === 'warn' ? (
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
                )}
                <span>{replaceNotice.text}</span>
              </div>
              <button
                type="button"
                onClick={() => setReplaceNotice(null)}
                className="text-[11px] opacity-70 hover:opacity-100 px-1.5 py-0.5 rounded shrink-0"
              >
                Đóng
              </button>
            </div>
          )}

          {/* Vivid Compact Progress Banner while Synthesizing or Rendering MP4 (never shoves video off-screen) */}
          {(isBusy || project.status === 'failed') && (
            <div
              className={`rounded-xl border px-3.5 py-2 space-y-1.5 shrink-0 transition-all ${
                project.status === 'failed'
                  ? 'bg-rose-500/10 border-rose-500/40'
                  : project.status === 'rendering'
                    ? 'bg-slate-900/95 border-emerald-400/80 shadow-lg shadow-emerald-950/60'
                    : 'bg-slate-900/95 border-indigo-400/80 shadow-lg shadow-indigo-950/60'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 font-semibold text-white">
                  {isBusy ? (
                    <Loader2
                      className={`w-4 h-4 animate-spin shrink-0 ${
                        project.status === 'rendering' ? 'text-emerald-300' : 'text-indigo-300'
                      }`}
                    />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                  )}
                  <span>
                    {project.status === 'failed'
                      ? project.errorMessage || 'Xử lý thất bại'
                      : project.stageMessage || 'Đang xử lý...'}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {project.lockedModelId && (
                    <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-slate-950 border border-slate-700 text-indigo-300">
                      {project.lockedModelId}
                    </span>
                  )}
                  {isBusy && (
                    <span
                      className={`font-mono text-xs font-bold px-2 py-0.5 rounded-md border ${
                        project.status === 'rendering'
                          ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200'
                          : 'bg-indigo-500/20 border-indigo-400/50 text-indigo-200'
                      }`}
                    >
                      {project.progress}%
                    </span>
                  )}
                </div>
              </div>

              {isBusy && (
                <div className="w-full h-2.5 bg-slate-950 border border-slate-700/80 rounded-full overflow-hidden p-0.5">
                  <div
                    className={`h-full rounded-full transition-all duration-300 animate-pulse ${
                      project.status === 'rendering'
                        ? 'bg-gradient-to-r from-emerald-500 via-teal-400 to-cyan-300 shadow-[0_0_10px_rgba(16,185,129,0.75)]'
                        : 'bg-gradient-to-r from-indigo-500 via-sky-400 to-cyan-300 shadow-[0_0_10px_rgba(99,102,241,0.75)]'
                    }`}
                    style={{ width: `${Math.max(4, project.progress || 5)}%` }}
                  />
                </div>
              )}
            </div>
          )}

          {/* UPPER NLE STAGE: Left Stickers | Center Always-Visible Video Preview | Right Script & Segments */}
          <div className="xl:flex-1 xl:min-h-0 flex flex-col xl:flex-row items-stretch gap-3 xl:gap-0">
            {/* LEFT: Sticker & Annotation Sidebar (independently scrollable) */}
            {layout.showLeft && (
              <div
                data-sticker-scroll="1"
                style={{ '--panel-w': `${layout.leftWidth}px` }}
                className="w-full xl:w-[var(--panel-w)] xl:shrink-0 order-2 xl:order-1 min-w-0 xl:h-full xl:overflow-y-auto xl:pr-1"
              >
                <StickerSidebarPanel
                  stickers={project.stickers || []}
                  selectedStickerId={selectedStickerId}
                  activeSegment={activeSegmentAtPlayhead}
                  playheadSec={playheadSec}
                  videoDurationSec={project.videoDurationSec}
                  onAddSticker={(type) => handleAddSticker(type, null)}
                  onSelectSticker={(id) => {
                    setSelectedStickerId(id);
                    if (previewMode === 'final') setPreviewMode('sync');
                  }}
                  onUpdateSticker={handleUpdateSticker}
                  onDuplicateSticker={handleDuplicateSticker}
                  onDeleteSticker={handleDeleteSticker}
                  onSeekToSec={(sec) => {
                    seekToSec(sec);
                    if (previewMode === 'final') setPreviewMode('sync');
                  }}
                />
              </div>
            )}

            {/* Left ↔ Center Vertical Resizer (Desktop) */}
            {layout.showLeft && (
              <div
                onPointerDown={(e) => startLayoutDrag('left', e)}
                onDoubleClick={() => setLayout((prev) => ({ ...prev, leftWidth: DEFAULT_LAYOUT.leftWidth }))}
                title="Kéo sang trái/phải để đổi độ rộng cột Sticker (Bấm đúp để đặt lại)"
                className="hidden xl:flex order-1 w-2.5 self-stretch items-center justify-center cursor-col-resize group shrink-0"
              >
                <div
                  className={`w-1 h-16 rounded-full transition ${
                    resizingAxis === 'left'
                      ? 'bg-indigo-400 h-28'
                      : 'bg-slate-800 group-hover:bg-indigo-500/80'
                  }`}
                />
              </div>
            )}

            {/* CENTER: Always-Visible Aspect-Locked Video Preview Stage */}
            <div className="w-full xl:flex-1 min-w-0 order-1 xl:order-2 xl:h-full flex flex-col">
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-2.5 flex-1 min-h-0 flex flex-col gap-2">
                {/* Compact Title, Preview Zoom & Mode Switcher */}
                <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <input
                      type="text"
                      value={project.title}
                      onChange={(e) => {
                        const val = e.target.value;
                        setProject((p) => ({ ...p, title: val }));
                        scheduleSaveProject({ title: val });
                      }}
                      className="bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1 text-xs font-semibold text-white focus:outline-none focus:border-indigo-500 w-40 sm:w-52"
                    />
                    <span className="hidden sm:inline text-[11px] font-mono text-slate-500">
                      {project.videoWidth}×{project.videoHeight}
                    </span>
                    <button
                      type="button"
                      disabled={replacingVideo || project.status === 'rendering'}
                      onClick={() => replaceVideoInputRef.current?.click()}
                      className="inline-flex items-center gap-1 bg-slate-950 hover:bg-slate-800 border border-slate-700 hover:border-indigo-500/60 disabled:opacity-45 text-slate-200 text-[11px] font-medium px-2 py-1 rounded-lg transition shrink-0"
                      title="Thay file video gốc mới nhưng vẫn giữ nguyên toàn bộ kịch bản, giọng đọc, sticker, đóng băng, zoom & phụ đề"
                    >
                      {replacingVideo ? (
                        <Loader2 className="w-3 h-3 animate-spin text-indigo-400" />
                      ) : (
                        <RefreshCw className="w-3 h-3 text-indigo-300" />
                      )}
                      <span>{replacingVideo ? 'Đang thay...' : 'Thay video gốc'}</span>
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {/* Preview Canvas Zoom (does not affect exported video) */}
                    <div
                      className="flex items-center gap-0.5 bg-slate-950 p-0.5 rounded-lg border border-slate-800 text-[11px]"
                      title="Phóng to khung xem để dễ căn chỉnh Sticker/chi tiết (không ảnh hưởng video xuất ra). Mẹo: Giữ Ctrl + Cuộn chuột trên video."
                    >
                      <button
                        type="button"
                        disabled={previewZoom <= 1}
                        onClick={() =>
                          setPreviewZoom((z) =>
                            Math.max(1, Math.round((z - 0.25) * 100) / 100)
                          )
                        }
                        className="p-1 rounded hover:bg-slate-800 text-slate-300 disabled:opacity-35 transition"
                        title="Thu nhỏ khung xem"
                      >
                        <ZoomOut className="w-3.5 h-3.5" />
                      </button>
                      <select
                        value={[1, 1.5, 2, 2.5, 3].includes(previewZoom) ? String(previewZoom) : 'custom'}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          if (Number.isFinite(val) && val >= 1) setPreviewZoom(val);
                        }}
                        className="bg-transparent text-[11px] font-mono text-indigo-300 px-1 py-0.5 focus:outline-none cursor-pointer"
                        title="Chọn mức phóng to khung xem"
                      >
                        {![1, 1.5, 2, 2.5, 3].includes(previewZoom) && (
                          <option value="custom" className="bg-slate-900 text-white">
                            {Math.round(previewZoom * 100)}%
                          </option>
                        )}
                        <option value="1" className="bg-slate-900 text-white">
                          Vừa khung
                        </option>
                        <option value="1.5" className="bg-slate-900 text-white">
                          150%
                        </option>
                        <option value="2" className="bg-slate-900 text-white">
                          200%
                        </option>
                        <option value="2.5" className="bg-slate-900 text-white">
                          250%
                        </option>
                        <option value="3" className="bg-slate-900 text-white">
                          300%
                        </option>
                      </select>
                      <button
                        type="button"
                        disabled={previewZoom >= 3.5}
                        onClick={() =>
                          setPreviewZoom((z) =>
                            Math.min(3.5, Math.round((z + 0.25) * 100) / 100)
                          )
                        }
                        className="p-1 rounded hover:bg-slate-800 text-slate-300 disabled:opacity-35 transition"
                        title="Phóng to khung xem (+25%)"
                      >
                        <ZoomIn className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {/* 1-Click Focus Expand (temporarily hides Bottom Dock so portrait videos grow 2x taller) */}
                    <button
                      type="button"
                      onClick={() =>
                        setLayout((prev) => ({ ...prev, showTools: !prev.showTools }))
                      }
                      title={
                        layout.showTools
                          ? 'Ẩn tạm Timeline dưới để phóng rộng video tối đa khi căn chỉnh'
                          : 'Hiện lại thanh Timeline & Công cụ bên dưới'
                      }
                      className={`hidden xl:inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-medium transition ${
                        !layout.showTools
                          ? 'bg-indigo-600/25 border-indigo-500/50 text-indigo-200'
                          : 'bg-slate-950 hover:bg-slate-800 border-slate-800 text-slate-300'
                      }`}
                    >
                      {layout.showTools ? (
                        <>
                          <Maximize2 className="w-3 h-3" />
                          Mở rộng
                        </>
                      ) : (
                        <>
                          <Minimize2 className="w-3 h-3" />
                          Hiện Timeline
                        </>
                      )}
                    </button>

                    <div className="flex items-center gap-1 bg-slate-950 p-0.5 rounded-lg border border-slate-800 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setPreviewMode('sync')}
                        className={`px-2.5 py-1 rounded-md font-medium transition ${
                          previewMode === 'sync'
                            ? 'bg-indigo-600 text-white'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        Bản Dựng Timeline
                      </button>
                      <button
                        type="button"
                        disabled={!project.hasOutputMp4}
                        onClick={() => setPreviewMode('final')}
                        className={`px-2.5 py-1 rounded-md font-medium transition disabled:opacity-40 ${
                          previewMode === 'final'
                            ? 'bg-emerald-600 text-white'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        Thành Phẩm (.MP4)
                      </button>
                    </div>
                  </div>
                </div>

                {/* Video Viewport with Aspect-Locked Sticker Drag-Resize Canvas & Subtitle Preview */}
                <div
                  ref={viewportRef}
                  className={`relative bg-black overflow-hidden flex flex-col ${
                    isViewportFullscreen
                      ? 'w-screen h-screen rounded-none border-0'
                      : 'rounded-xl border border-slate-800 xl:flex-1 xl:min-h-0'
                  }`}
                >
                  {previewZoom > 1.001 && !isViewportFullscreen && (
                    <button
                      type="button"
                      onClick={() => setPreviewZoom(1)}
                      title="Bấm để quay về chế độ Vừa khung (100%)"
                      className="absolute top-2 right-3 z-30 inline-flex items-center gap-1.5 bg-slate-950/90 hover:bg-indigo-600 border border-indigo-400/60 text-indigo-200 hover:text-white text-[10px] font-semibold px-2.5 py-1 rounded-full shadow-lg transition"
                    >
                      <ZoomIn className="w-3 h-3" />
                      Đang phóng {Math.round(previewZoom * 100)}% • Vừa khung
                    </button>
                  )}

                  <div
                    ref={stageScrollRef}
                    style={{ containerType: 'size' }}
                    className={`relative flex bg-black w-full ${
                      previewZoom > 1.001 ? 'overflow-auto' : 'overflow-hidden'
                    } ${
                      isViewportFullscreen
                        ? 'flex-1 min-h-0'
                        : 'h-[280px] sm:h-[380px] lg:h-[440px] xl:h-auto xl:flex-1 xl:min-h-0'
                    }`}
                  >
                  <div
                    style={{
                      width:
                        previewZoom > 1.001
                          ? `calc(min(100cqw, calc(100cqh * ${videoAspectRatio.toFixed(6)})) * ${previewZoom.toFixed(3)})`
                          : `min(100cqw, calc(100cqh * ${videoAspectRatio.toFixed(6)}))`,
                      height:
                        previewZoom > 1.001
                          ? `calc(min(100cqh, calc(100cqw / ${videoAspectRatio.toFixed(6)})) * ${previewZoom.toFixed(3)})`
                          : `min(100cqh, calc(100cqw / ${videoAspectRatio.toFixed(6)}))`,
                      containerType: 'inline-size'
                    }}
                    className="relative m-auto shrink-0"
                  >
                    <div className="relative w-full h-full overflow-hidden">
                      <div
                        style={{
                          transform:
                            liveZoom.scale > 1.005 ? `scale(${liveZoom.scale.toFixed(4)})` : undefined,
                          transformOrigin: `${liveZoom.fx.toFixed(2)}% ${liveZoom.fy.toFixed(2)}%`
                        }}
                        className="relative w-full h-full will-change-transform"
                      >
                        <video
                          key={
                            previewMode === 'final' && project.hasOutputMp4
                              ? `final-${project.id}-${project.outputMp4Version || mediaVersionRef.current}`
                              : `src-${project.id}-${project.sourceVideoVersion || ''}`
                          }
                          ref={videoRef}
                          onClick={togglePlayPause}
                          onPlay={handleVideoPlay}
                          onPause={handleVideoPause}
                          onEnded={handleVideoPause}
                          onSeeked={handleVideoSeeked}
                          onTimeUpdate={handleVideoTimeUpdate}
                          src={withAuthCode(
                            previewMode === 'final' && project.hasOutputMp4
                              ? `/api/video-projects/${project.id}/output.mp4?v=${project.outputMp4Version || mediaVersionRef.current}`
                              : `/api/video-projects/${project.id}/source-video${project.sourceVideoVersion ? `?v=${encodeURIComponent(project.sourceVideoVersion)}` : ''}`
                          )}
                          className="w-full h-full block cursor-pointer"
                        />
                      </div>
                    </div>

                    {/* Freeze / Zoom Live Status Badge (hidden in fullscreen) */}
                    {!isViewportFullscreen &&
                      previewMode === 'sync' &&
                      (activeFreezeAtPlayhead || liveZoom.scale > 1.02) && (
                        <div className="pointer-events-none absolute top-2.5 left-2.5 z-20 flex items-center gap-1.5">
                          {activeFreezeAtPlayhead && (
                            <span className="inline-flex items-center gap-1 bg-sky-500/85 text-white text-[10px] font-semibold px-2 py-0.5 rounded-md shadow">
                              <Snowflake className="w-3 h-3" /> Đang đóng băng
                            </span>
                          )}
                          {liveZoom.scale > 1.02 && (
                            <span className="inline-flex items-center gap-1 bg-violet-600/85 text-white text-[10px] font-semibold px-2 py-0.5 rounded-md shadow font-mono">
                              <ZoomIn className="w-3 h-3" /> {liveZoom.scale.toFixed(2)}x
                            </span>
                          )}
                        </div>
                      )}

                    {/* Click-to-Pick Zoom Focus Target Overlay */}
                    {previewMode === 'sync' && pickingZoomId && (
                      <div
                        onClick={(e) => {
                          const rect = e.currentTarget.getBoundingClientRect();
                          const fx = Math.max(0, Math.min(100, Math.round(((e.clientX - rect.left) / rect.width) * 100)));
                          const fy = Math.max(0, Math.min(100, Math.round(((e.clientY - rect.top) / rect.height) * 100)));
                          handleUpdateEffectList('zoomEffects', pickingZoomId, { focusX: fx, focusY: fy });
                          setPickingZoomId(null);
                        }}
                        className="absolute inset-0 z-30 cursor-crosshair bg-indigo-500/10 flex items-start justify-center pt-3"
                      >
                        <span className="bg-slate-950/90 border border-indigo-400 text-indigo-200 text-xs px-3 py-1 rounded-full shadow">
                          Bấm vào vị trí trên video để đặt tâm Zoom
                        </span>
                      </div>
                    )}

                    {/* Zoom Focus Crosshair Indicator when editing Zoom tab */}
                    {!isViewportFullscreen &&
                      previewMode === 'sync' &&
                      editorToolTab === 'zoom' &&
                      activeSelectedZoom && (
                        <div
                          style={{
                            left: `${activeSelectedZoom.focusX ?? 50}%`,
                            top: `${activeSelectedZoom.focusY ?? 50}%`
                          }}
                          className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 z-20"
                        >
                          <div className="w-6 h-6 rounded-full border-2 border-amber-400 bg-amber-400/20 flex items-center justify-center shadow">
                            <div className="w-1.5 h-1.5 rounded-full bg-amber-300" />
                          </div>
                        </div>
                      )}

                    {/* Interactive Sticker Drag & Resize Overlay during Timeline Edit Mode */}
                    <VideoStickerCanvas
                      stickers={project.stickers || []}
                      activeTimeSec={playheadSec}
                      selectedStickerId={selectedStickerId}
                      onSelectSticker={setSelectedStickerId}
                      onUpdateSticker={handleUpdateSticker}
                      onDropNewSticker={(type, coords) => handleAddSticker(type, coords)}
                      disabled={previewMode === 'final'}
                      readOnly={isViewportFullscreen}
                    />

                    {/* Live Subtitle Overlay Preview */}
                    {previewMode === 'sync' &&
                      (config.burnSubtitles || editorToolTab === 'subtitles') &&
                      (activeSegmentAtPlayhead || editorToolTab === 'subtitles') && (() => {
                        const subText =
                          activeSegmentAtPlayhead?.subtitleText ||
                          project.segments?.[0]?.subtitleText ||
                          'Xem trước phụ đề tiếng Việt trên video';
                        const fs1080 = resolveSubFontSize1080(config);
                        const aspectHOverW = (project.videoHeight || 9) / (project.videoWidth || 16);
                        const fontCqw = `${((fs1080 / 1080) * aspectHOverW * 100).toFixed(3)}cqw`;
                        const marginPct = `${((Number(config.subtitleMarginV ?? 52) / 1080) * 100).toFixed(2)}%`;
                        const pos = config.subtitlePosition || 'bottom';
                        const bgAlpha = Number(config.subtitleBgOpacity ?? 0.75);
                        const outlineW = Number(config.subtitleOutlineWidth ?? 2);
                        const posStyle =
                          pos === 'top'
                            ? { top: marginPct }
                            : pos === 'middle'
                              ? { top: '50%', transform: 'translateY(-50%)' }
                              : { bottom: marginPct };

                        return (
                          <div
                            style={posStyle}
                            className="pointer-events-none absolute left-4 right-4 flex justify-center z-20"
                          >
                            <span
                              style={{
                                fontSize: fontCqw,
                                color: config.subtitleTextColor || '#ffffff',
                                backgroundColor:
                                  bgAlpha > 0.01
                                    ? hexToRgbaCss(config.subtitleBgColor || '#000000', bgAlpha)
                                    : 'transparent',
                                fontWeight: config.subtitleBold === false ? 500 : 700,
                                textShadow:
                                  bgAlpha <= 0.01 || outlineW > 0
                                    ? buildTextOutlineShadow(
                                        config.subtitleOutlineColor || '#000000',
                                        bgAlpha <= 0.01 ? Math.max(1, outlineW) : outlineW
                                      )
                                    : 'none'
                              }}
                              className="px-3 py-1 rounded-md text-center leading-snug max-w-[92%] whitespace-pre-wrap"
                            >
                              {subText}
                            </span>
                          </div>
                        );
                      })()}
                  </div>
                  </div>

                  {/* Always-visible Compact Video Transport + Trim/Add-Segment Bar */}
                  <div className="bg-slate-950/95 border-t border-slate-800/90 px-2.5 py-1.5 flex flex-wrap sm:flex-nowrap items-center gap-2 shrink-0 z-30">
                    <button
                      type="button"
                      onClick={togglePlayPause}
                      title={isVideoPlaying ? 'Tạm dừng' : 'Phát video'}
                      className="w-7 h-7 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white flex items-center justify-center shrink-0 transition"
                    >
                      {isVideoPlaying ? (
                        <Pause className="w-3.5 h-3.5" />
                      ) : (
                        <Play className="w-3.5 h-3.5 ml-0.5" />
                      )}
                    </button>

                    <input
                      type="range"
                      min="0"
                      max={dur}
                      step="0.05"
                      value={Math.min(dur, playheadSec)}
                      onChange={(e) => seekToSec(Number(e.target.value))}
                      className="flex-1 min-w-[90px] accent-indigo-500 cursor-pointer h-1.5"
                    />

                    <span className="text-[11px] font-mono text-slate-300 shrink-0">
                      <span className="text-white font-semibold">{fmtTime(playheadSec)}</span>
                      <span className="text-slate-500"> / {fmtTime(dur, false)}</span>
                      {totalFreezeSec > 0 && (
                        <span className="text-sky-400 ml-1">(+{totalFreezeSec.toFixed(1)}s)</span>
                      )}
                    </span>

                    <select
                      value={String(previewSpeed)}
                      onChange={(e) => setPreviewSpeed(Number(e.target.value) || 1)}
                      title="Tốc độ xem thử video gốc (chỉ để tua nhanh/chậm cho dễ xem, không ảnh hưởng video xuất ra)"
                      className={`shrink-0 rounded-md border px-1.5 py-1 text-[11px] font-mono font-semibold cursor-pointer focus:outline-none transition ${
                        previewSpeed !== 1
                          ? 'bg-amber-500/20 border-amber-400/60 text-amber-200'
                          : 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                      }`}
                    >
                      {[0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3].map((spd) => (
                        <option key={spd} value={String(spd)} className="bg-slate-900 text-white">
                          {spd}x
                        </option>
                      ))}
                    </select>

                    {!isViewportFullscreen && (
                      <div className="flex items-center gap-1 shrink-0 text-[11px]">
                        <button
                          type="button"
                          onClick={() =>
                            updateConfigField('trimStartSec', Number(playheadSec.toFixed(2)))
                          }
                          className="px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 transition"
                          title={`Cắt bỏ phần đầu trước mốc hiện tại (hiện: ${fmtTime(config.trimStartSec || 0, false)})`}
                        >
                          [ Trim đầu
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            updateConfigField('trimEndSec', Number(playheadSec.toFixed(2)))
                          }
                          className="px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 transition"
                          title={`Cắt bỏ phần đuôi sau mốc hiện tại (hiện: ${fmtTime(config.trimEndSec || project.videoDurationSec, false)})`}
                        >
                          Trim cuối ]
                        </button>
                        <button
                          type="button"
                          onClick={handleAddSegmentAtPlayhead}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-indigo-600/20 hover:bg-indigo-600/30 border border-indigo-500/30 text-indigo-300 transition"
                          title="Thêm 1 phân đoạn lời đọc mới tại mốc hiện tại"
                        >
                          <Plus className="w-3 h-3" />
                          Đoạn
                        </button>
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={toggleViewportFullscreen}
                      title={
                        isViewportFullscreen
                          ? 'Thu nhỏ khỏi toàn màn hình (Esc)'
                          : 'Phóng to toàn màn hình (giữ nguyên Sticker, Zoom & Phụ đề)'
                      }
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-medium shrink-0 transition"
                    >
                      {isViewportFullscreen ? (
                        <>
                          <Minimize2 className="w-3.5 h-3.5" />
                          Thu nhỏ
                        </>
                      ) : (
                        <>
                          <Maximize2 className="w-3.5 h-3.5" />
                          Phóng to
                        </>
                      )}
                    </button>
                  </div>

                  {/* Hidden synchronized looping BGM track during Timeline Preview */}
                  {previewMode === 'sync' && project.hasBgm && (
                    <audio
                      key={`bgm-${project.id}-${project.bgmVersion || ''}`}
                      ref={bgmAudioRef}
                      loop
                      preload="auto"
                      onLoadedMetadata={() => {
                        if (isVideoPlayingRef.current && previewModeRef.current === 'sync') {
                          syncBgmAudioAt(playheadRef.current, true);
                        }
                      }}
                      src={withAuthCode(
                        `/api/video-projects/${project.id}/bgm${project.bgmVersion ? `?v=${encodeURIComponent(project.bgmVersion)}` : ''}`
                      )}
                    />
                  )}
                </div>
              </div>
            </div>

            {/* Center ↔ Right Vertical Resizer (Desktop) */}
            {layout.showRight && (
              <div
                onPointerDown={(e) => startLayoutDrag('right', e)}
                onDoubleClick={() =>
                  setLayout((prev) => ({ ...prev, rightWidth: DEFAULT_LAYOUT.rightWidth }))
                }
                title="Kéo sang trái/phải để đổi độ rộng cột Kịch bản & Phân đoạn (Bấm đúp để đặt lại)"
                className="hidden xl:flex order-3 w-2.5 self-stretch items-center justify-center cursor-col-resize group shrink-0"
              >
                <div
                  className={`w-1 h-16 rounded-full transition ${
                    resizingAxis === 'right'
                      ? 'bg-indigo-400 h-28'
                      : 'bg-slate-800 group-hover:bg-indigo-500/80'
                  }`}
                />
              </div>
            )}

            {/* RIGHT: AI Universal Script Parser & Segment-by-Segment Editor (independently scrollable) */}
            {layout.showRight && (
              <div
                style={{ '--panel-w': `${layout.rightWidth}px` }}
                className="w-full xl:w-[var(--panel-w)] xl:shrink-0 order-3 min-w-0 xl:h-full flex flex-col gap-2.5"
              >
                {/* Collapsible Raw Script Input & AI Parser */}
                <div className="bg-slate-900 border border-slate-800 rounded-2xl p-3 space-y-2.5 shrink-0">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setShowScriptBox((v) => !v)}
                      className="flex items-center gap-1.5 text-xs font-semibold text-white min-w-0"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                      <span className="truncate">Nhập & Phân Tích Kịch Bản</span>
                      {showScriptBox ? (
                        <ChevronUp className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      )}
                    </button>

                    <input
                      ref={scriptFileInputRef}
                      type="file"
                      accept=".srt,.vtt,.txt,.md,.docx"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleImportScriptFile(f);
                        e.target.value = '';
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => scriptFileInputRef.current?.click()}
                      className="text-[11px] text-indigo-400 hover:underline shrink-0"
                    >
                      Nhập file (.srt/.txt/.docx)
                    </button>
                  </div>

                  {showScriptBox && (
                    <>
                      <textarea
                        rows={6}
                        value={rawScript}
                        onFocus={() => {
                          rawScriptFocusedRef.current = true;
                        }}
                        onBlur={() => {
                          rawScriptFocusedRef.current = false;
                        }}
                        onChange={(e) => setRawScript(e.target.value)}
                        placeholder={SAMPLE_SRT_PLACEHOLDER}
                        className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs font-mono leading-relaxed text-slate-200 placeholder-slate-600 focus:outline-none focus:border-indigo-500"
                      />
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          disabled={Boolean(parsingMode) || !rawScript.trim()}
                          onClick={() => handleParseScript('ai')}
                          className="flex-1 inline-flex items-center justify-center gap-1.5 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-semibold py-1.5 px-2.5 rounded-lg transition"
                        >
                          {parsingMode === 'ai' ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Sparkles className="w-3.5 h-3.5" />
                          )}
                          Phân tích AI
                        </button>

                        <button
                          type="button"
                          disabled={Boolean(parsingMode) || !rawScript.trim()}
                          onClick={() => handleParseScript('heuristic')}
                          className="inline-flex items-center justify-center gap-1.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-200 text-xs font-medium py-1.5 px-2.5 rounded-lg transition"
                          title="Tách tức thì cho SRT, bảng, mốc giờ chuẩn — không tốn quota AI"
                        >
                          {parsingMode === 'heuristic' ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Wand2 className="w-3.5 h-3.5" />
                          )}
                          Tách nhanh
                        </button>
                      </div>
                    </>
                  )}

                  {parseInfo && (
                    <div className="text-[11px] bg-emerald-500/10 border border-emerald-500/25 text-emerald-300 rounded-lg px-2.5 py-1.5">
                      Đã trích xuất <strong>{parseInfo.count} phân đoạn</strong> ({parseInfo.usedModel})
                    </div>
                  )}
                </div>

                {/* Segment-by-Segment Editor List (auto-fills Upper Stage height cleanly) */}
                <div className="bg-slate-900 border border-slate-800 rounded-2xl p-3 flex flex-col gap-2.5 xl:flex-1 xl:min-h-0">
                  <div className="flex flex-wrap items-center justify-between gap-1.5 shrink-0">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-white">
                        Phân đoạn ({segSummary.total})
                      </span>
                      <button
                        type="button"
                        onClick={() => addNewSegment({ atPlayhead: false })}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-semibold transition"
                        title="Thêm phân đoạn giọng đọc mới nối tiếp đoạn cuối"
                      >
                        <Plus className="w-3 h-3" />
                        Thêm giọng đọc
                      </button>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                      <label className="inline-flex items-center gap-1 cursor-pointer text-slate-300">
                        <input
                          type="checkbox"
                          checked={autoFollowList}
                          onChange={(e) => setAutoFollowList(e.target.checked)}
                          className="rounded border-slate-700 bg-slate-950 text-indigo-500"
                        />
                        Theo dõi
                      </label>
                      <span className="text-emerald-400">
                        {segSummary.ready}/{segSummary.total} giọng
                      </span>
                      {segSummary.spedUp > 0 && (
                        <span className="text-amber-400">• {segSummary.spedUp} co</span>
                      )}
                      {segSummary.overflow > 0 && (
                        <span className="text-rose-400">• {segSummary.overflow} tràn</span>
                      )}
                    </div>
                  </div>

                  {segSummary.total === 0 ? (
                    <div className="text-center py-8 space-y-3 text-xs text-slate-500">
                      <p>
                        Chưa có phân đoạn nào. Hãy dán kịch bản ở khung trên rồi bấm <strong>Phân tích</strong>, hoặc tự thêm thủ công.
                      </p>
                      <button
                        type="button"
                        onClick={() => addNewSegment({ atPlayhead: false })}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Thêm giọng đọc đầu tiên
                      </button>
                    </div>
                  ) : (
                    <div
                      ref={segmentListRef}
                      className="space-y-2 overflow-y-auto pr-1 max-h-[440px] xl:max-h-none xl:flex-1 xl:min-h-0"
                    >
                      {project.segments.map((seg) => {
                        const isActive = activeSegmentAtPlayhead?.id === seg.id;
                        const isSelected = selectedSegId === seg.id;
                        return (
                          <div
                            key={seg.id}
                            ref={(el) => {
                              if (el) segmentCardRefs.current.set(seg.id, el);
                              else segmentCardRefs.current.delete(seg.id);
                            }}
                            onClick={() =>
                              selectAndFocusSegment(seg, {
                                seek: false,
                                scrollList: false,
                                scrollTimeline: true
                              })
                            }
                            className={`rounded-xl border p-2.5 space-y-1.5 transition ${
                              isSelected
                                ? 'bg-indigo-950/50 border-indigo-400 ring-1 ring-indigo-400/60'
                                : isActive
                                  ? 'bg-indigo-950/30 border-indigo-500/80'
                                  : 'bg-slate-950/75 border-slate-800 hover:border-slate-700'
                            }`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-1.5">
                              <div className="flex items-center gap-1 text-xs">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    selectAndFocusSegment(seg, {
                                      seek: true,
                                      scrollList: false,
                                      scrollTimeline: true
                                    });
                                  }}
                                  className="font-mono font-bold text-indigo-400 hover:underline"
                                  title="Nhảy video tới mốc này"
                                >
                                  #{seg.index}
                                </button>
                                <input
                                  type="text"
                                  defaultValue={fmtTime(seg.startSec)}
                                  key={`st-${seg.id}-${seg.startSec}`}
                                  onClick={(e) => e.stopPropagation()}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') e.currentTarget.blur();
                                  }}
                                  onBlur={(e) => {
                                    const parsed = parseFlexibleTimeInput(e.target.value, seg.startSec);
                                    if (Math.abs(parsed - Number(seg.startSec || 0)) >= 0.01) {
                                      updateSegmentField(seg.id, { startSec: parsed }, { immediate: true });
                                    }
                                  }}
                                  className="w-14 bg-slate-900 border border-slate-800 rounded px-1 py-0.5 text-[11px] font-mono text-white text-center"
                                />
                                <span className="text-slate-500">→</span>
                                <input
                                  type="text"
                                  defaultValue={fmtTime(seg.endSec)}
                                  key={`en-${seg.id}-${seg.endSec}`}
                                  onClick={(e) => e.stopPropagation()}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') e.currentTarget.blur();
                                  }}
                                  onBlur={(e) => {
                                    const parsed = parseFlexibleTimeInput(e.target.value, seg.endSec);
                                    if (Math.abs(parsed - Number(seg.endSec || 0)) >= 0.01) {
                                      updateSegmentField(seg.id, { endSec: parsed }, { immediate: true });
                                    }
                                  }}
                                  className="w-14 bg-slate-900 border border-slate-800 rounded px-1 py-0.5 text-[11px] font-mono text-white text-center"
                                />
                              </div>

                              <div className="flex items-center gap-1">
                                {seg.hasAudio && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      const voiceDur = Math.max(
                                        0.3,
                                        Number(seg.fittedDurationSec || seg.rawDurationSec || 0)
                                      );
                                      const tightEnd = Number(
                                        (Number(seg.startSec || 0) + voiceDur).toFixed(2)
                                      );
                                      if (Math.abs(tightEnd - Number(seg.endSec || 0)) >= 0.05) {
                                        updateSegmentField(seg.id, { endSec: tightEnd }, { immediate: true });
                                      }
                                    }}
                                    title={`Độ dài giọng đọc: ${seg.fittedDurationSec.toFixed(1)}s / Khung giờ: ${seg.slotDurationSec.toFixed(1)}s. Bấm để khớp giờ kết thúc gọn thành ${fmtTime(Number(seg.startSec || 0) + Number(seg.fittedDurationSec || seg.rawDurationSec || 0))}`}
                                    className={`text-[10px] font-mono px-1.5 py-0.5 rounded transition hover:brightness-125 ${
                                      seg.fitStatus === 'overflow'
                                        ? 'bg-rose-500/15 text-rose-300'
                                        : seg.fitStatus === 'sped_up'
                                          ? 'bg-amber-500/15 text-amber-300'
                                          : 'bg-emerald-500/15 text-emerald-300'
                                    }`}
                                  >
                                    {seg.fittedDurationSec.toFixed(1)}s/{seg.slotDurationSec.toFixed(1)}s
                                    {seg.appliedExtraSpeed > 1.02 ? ` (${seg.appliedExtraSpeed}x)` : ''}
                                  </button>
                                )}

                                {seg.hasAudio && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      playSingleSegmentAudio(seg);
                                    }}
                                    className={`p-1 rounded transition ${
                                      playingSegId === seg.id
                                        ? 'bg-emerald-600 text-white ring-1 ring-emerald-300/70 animate-pulse'
                                        : 'bg-slate-800 hover:bg-indigo-600 text-slate-300 hover:text-white'
                                    }`}
                                    title={
                                      playingSegId === seg.id
                                        ? 'Đang phát đoạn này — bấm để dừng'
                                        : 'Nghe riêng đoạn giọng này'
                                    }
                                  >
                                    {playingSegId === seg.id ? (
                                      <Pause className="w-3 h-3" />
                                    ) : (
                                      <Play className="w-3 h-3" />
                                    )}
                                  </button>
                                )}

                                {(() => {
                                  const isSegActive =
                                    project.status === 'synthesizing' &&
                                    (project.activeSynthSegId === seg.id ||
                                      project.activeSynthSegId === '__all__');
                                  const isSegQueued =
                                    Array.isArray(project.queuedSynthSegIds) &&
                                    (project.queuedSynthSegIds.includes(seg.id) ||
                                      project.queuedSynthSegIds.includes('__all__'));
                                  const hasSpoken = Boolean(
                                    String(seg.spokenText || seg.subtitleText || '').trim()
                                  );
                                  const segBtnDisabled =
                                    project.status === 'rendering' ||
                                    isSegActive ||
                                    isSegQueued ||
                                    regeneratingSegId === seg.id ||
                                    !hasSpoken;
                                  return (
                                    <>
                                      {isSegActive && (
                                        <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-200 border border-indigo-400/40">
                                          Đang tạo...
                                        </span>
                                      )}
                                      {!isSegActive && isSegQueued && (
                                        <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-200 border border-amber-400/40">
                                          Đang chờ...
                                        </span>
                                      )}
                                      <button
                                        type="button"
                                        disabled={segBtnDisabled}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          handleSynthesizeAll(seg.id);
                                        }}
                                        className={`p-1 rounded transition disabled:opacity-40 ${
                                          isSegActive
                                            ? 'bg-indigo-600 text-white'
                                            : isSegQueued
                                              ? 'bg-amber-600/30 text-amber-200'
                                              : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
                                        }`}
                                        title={
                                          !hasSpoken
                                            ? 'Nhập lời đọc trước khi tạo giọng'
                                            : isSegActive
                                              ? 'Đang tạo giọng cho đoạn này...'
                                              : isSegQueued
                                                ? 'Đoạn này đang xếp hàng chờ tạo giọng'
                                                : project.status === 'synthesizing'
                                                  ? 'Xếp hàng tạo giọng cho đoạn này ngay sau đoạn hiện tại'
                                                  : seg.hasAudio
                                                    ? 'Tạo lại giọng riêng đoạn này'
                                                    : 'Tạo giọng cho đoạn này'
                                        }
                                      >
                                        <RefreshCw
                                          className={`w-3 h-3 ${
                                            isSegActive || regeneratingSegId === seg.id
                                              ? 'animate-spin'
                                              : ''
                                          }`}
                                        />
                                      </button>
                                    </>
                                  );
                                })()}

                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleDeleteSegment(seg.id);
                                  }}
                                  className="p-1 rounded hover:bg-rose-500/20 text-slate-500 hover:text-rose-300 transition"
                                  title="Xóa đoạn này"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                            </div>

                            <textarea
                              rows={2}
                              value={seg.spokenText}
                              placeholder="Nhập lời bình cho phân đoạn mới..."
                              onFocus={() => {
                                editingSegIdRef.current = seg.id;
                              }}
                              onBlur={() => {
                                if (editingSegIdRef.current === seg.id) {
                                  editingSegIdRef.current = null;
                                }
                              }}
                              onChange={(e) =>
                                updateSegmentField(seg.id, {
                                  spokenText: e.target.value,
                                  subtitleText: e.target.value
                                })
                              }
                              className="w-full bg-slate-900/90 border border-slate-800 rounded-lg px-2 py-1 text-xs text-slate-100 placeholder-slate-500 leading-relaxed focus:outline-none focus:border-indigo-500 resize-y"
                            />
                          </div>
                        );
                      })}
                      <button
                        type="button"
                        onClick={() => addNewSegment({ atPlayhead: false })}
                        className="w-full inline-flex items-center justify-center gap-1.5 py-2 rounded-xl border border-dashed border-slate-700 hover:border-indigo-400 bg-slate-950/60 hover:bg-indigo-500/10 text-slate-300 hover:text-indigo-200 text-xs font-medium transition"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Thêm phân đoạn giọng đọc mới
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Horizontal Resizer Splitter (Upper Video Stage ↔ Full-Width Bottom Dock) */}
          {layout.showTools && (
            <div
              onPointerDown={(e) => startLayoutDrag('dock', e)}
              onDoubleClick={() =>
                setLayout((prev) => ({ ...prev, dockHeight: DEFAULT_LAYOUT.dockHeight }))
              }
              title="Kéo lên/xuống để đổi chiều cao Timeline & Công cụ (Bấm đúp để đặt lại)"
              className="hidden xl:flex h-2.5 w-full items-center justify-center cursor-row-resize group shrink-0 -my-1"
            >
              <div
                className={`h-1 w-24 rounded-full transition ${
                  resizingAxis === 'dock'
                    ? 'bg-indigo-400 w-36'
                    : 'bg-slate-800 group-hover:bg-indigo-500/80'
                }`}
              />
            </div>
          )}

          {/* FULL-WIDTH BOTTOM DOCK: Redesigned NLE Timeline (default) + All Editing Tools + Render Actions */}
          {layout.showTools && (
            <div
              style={{ '--dock-h': `${clampedDockHeight}px` }}
              className="w-full bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden flex flex-col shrink-0 xl:h-[var(--dock-h)] xl:min-h-[170px] xl:max-h-[55vh]"
            >
              {/* Unified Dock Header Bar: Left Tabs + Right Primary Render/Export Actions */}
              <div className="bg-slate-950/85 border-b border-slate-800 px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div className="flex flex-wrap items-center gap-1">
                  {[
                    {
                      id: 'timeline',
                      label: 'Timeline',
                      icon: Layers,
                      badge: `${segSummary.total}`
                    },
                    { id: 'voice', label: 'Giọng Đọc', icon: Mic },
                    { id: 'trim', label: 'Trim & Ảnh', icon: Scissors },
                    {
                      id: 'freeze',
                      label: 'Đóng Băng',
                      icon: Snowflake,
                      badge: totalFreezeSec > 0 ? `+${totalFreezeSec.toFixed(0)}s` : ''
                    },
                    {
                      id: 'zoom',
                      label: 'Zoom',
                      icon: ZoomIn,
                      badge: zoomEffects.length > 0 ? `${zoomEffects.length}` : ''
                    },
                    { id: 'audio', label: 'Âm Lượng', icon: Volume2 },
                    { id: 'subtitles', label: 'Phụ Đề', icon: Captions }
                  ].map((tab) => {
                    const Icon = tab.icon;
                    const active = editorToolTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setEditorToolTab(tab.id)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition ${
                          active
                            ? 'bg-indigo-600 text-white shadow'
                            : 'bg-slate-900/90 text-slate-400 hover:text-white hover:bg-slate-800'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                        <span>{tab.label}</span>
                        {tab.badge && (
                          <span
                            className={`text-[10px] font-mono px-1.5 py-0.2 rounded ${
                              active
                                ? 'bg-white/20 text-white'
                                : 'bg-slate-800 text-slate-300'
                            }`}
                          >
                            {tab.badge}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>

                {/* Always-Visible Primary Render & Export Actions */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={isBusy || segSummary.total === 0}
                    onClick={() => handleSynthesizeAll(null)}
                    className={`inline-flex items-center gap-1.5 text-white text-xs font-semibold px-3 py-1.5 rounded-lg transition ${
                      project.status === 'synthesizing'
                        ? 'bg-indigo-600 ring-2 ring-indigo-300/70'
                        : 'bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40'
                    }`}
                  >
                    {project.status === 'synthesizing' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Mic className="w-3.5 h-3.5" />
                    )}
                    {project.status === 'synthesizing'
                      ? `Đang tạo giọng... ${project.progress}%`
                      : `1. Tạo giọng (${segSummary.total})`}
                  </button>

                  <button
                    type="button"
                    disabled={isBusy || segSummary.ready === 0}
                    onClick={handleRenderMp4}
                    className={`inline-flex items-center gap-1.5 text-white text-xs font-semibold px-3 py-1.5 rounded-lg transition ${
                      project.status === 'rendering'
                        ? 'bg-emerald-600 ring-2 ring-emerald-300/70'
                        : 'bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40'
                    }`}
                  >
                    {project.status === 'rendering' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Film className="w-3.5 h-3.5" />
                    )}
                    {project.status === 'rendering'
                      ? `Đang xuất MP4... ${project.progress}%`
                      : '2. Xuất MP4'}
                  </button>

                  <button
                    type="button"
                    disabled={isBusy || exportingCapCut || !project.hasSourceVideo}
                    onClick={handleExportCapCut}
                    title="Xuất dự án CapCut Draft (.zip) gồm Video + Track Voiceover tách từng đoạn + Nhạc nền + Phụ đề Text chỉnh được trong CapCut Desktop"
                    className="inline-flex items-center gap-1.5 bg-violet-600 hover:bg-violet-500 disabled:opacity-40 text-white text-xs font-semibold px-2.5 py-1.5 rounded-lg transition"
                  >
                    {exportingCapCut ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <FolderArchive className="w-3.5 h-3.5" />
                    )}
                    {exportingCapCut ? 'Đang đóng gói...' : 'CapCut .ZIP'}
                  </button>

                  {project.hasOutputMp4 && (
                    <a
                      href={withAuthCode(
                        `/api/video-projects/${project.id}/output.mp4?download=1&v=${project.outputMp4Version || mediaVersionRef.current}`
                      )}
                      className="inline-flex items-center gap-1 bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-300 text-xs font-semibold px-2.5 py-1.5 rounded-lg transition"
                      title={project.outputSizeBytes ? `Dung lượng: ${formatBytes(project.outputSizeBytes)}` : 'Tải video thành phẩm'}
                    >
                      <Download className="w-3.5 h-3.5" />
                      Tải MP4
                    </a>
                  )}
                  {(project.hasMasterVoiceMp3 || segSummary.ready > 0) && (
                    <a
                      href={withAuthCode(
                        `/api/video-projects/${project.id}/master-voice.mp3?download=1`
                      )}
                      className="inline-flex items-center gap-1 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs px-2 py-1.5 rounded-lg transition"
                      title="Tải riêng file âm thanh đã khớp mốc giờ (tự ghép mới nếu vừa chỉnh timeline)"
                    >
                      <FileAudio className="w-3.5 h-3.5" />
                      MP3
                    </a>
                  )}
                  {project.hasOutputSrt && (
                    <a
                      href={withAuthCode(`/api/video-projects/${project.id}/output.srt`)}
                      className="inline-flex items-center gap-1 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs px-2 py-1.5 rounded-lg transition"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      SRT
                    </a>
                  )}
                </div>
              </div>

              {/* DOCK VIEW 1: Full-Width Visual Multi-Track NLE Timeline (Redesigned via Figma) */}
              {editorToolTab === 'timeline' && (() => {
                const rawStep = dur / (10 * Math.max(1, timelineZoom * 0.75));
                const stepSec = [1, 2, 5, 10, 15, 20, 30, 60, 120].find((s) => s >= rawStep) || 120;
                const rulerTicks = [];
                for (let t = 0; t <= dur + 0.01; t += stepSec) {
                  if (t > 0 && dur - t < stepSec * 0.35) continue;
                  rulerTicks.push(Math.min(dur, Number(t.toFixed(2))));
                }
                const stickerCount = (project.stickers || []).length;
                const totalGridH = bgmTrackOffset + (project.hasBgm ? 24 : 0);

                return (
                  <div className="flex-1 min-h-0 flex flex-col bg-[#090d16]">
                    {/* Slim Timeline Controls Strip */}
                    <div className="px-3 py-1.5 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-[11px] bg-[#0b101b] shrink-0">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="px-2 py-0.5 rounded-md bg-slate-800/80 text-slate-300 text-[10px] font-medium">
                          {segSummary.total} đoạn • {stickerCount} sticker
                          {totalFreezeSec > 0 ? ` • +${totalFreezeSec.toFixed(1)}s đóng băng` : ''}
                          {project.hasBgm ? ` • ♪ Nhạc nền (${Math.round(Number(config.bgmVolume ?? 0.15) * 100)}%)` : ''}
                        </span>
                        <div className="flex items-center gap-2.5 text-[10px] text-slate-400">
                          <span className="inline-flex items-center gap-1">
                            <span className="w-2 h-2 rounded-full bg-emerald-500" /> Khớp khung
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <span className="w-2 h-2 rounded-full bg-amber-500" /> Tự co nhẹ
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <span className="w-2 h-2 rounded-full bg-rose-500" /> Tràn khung
                          </span>
                          {timelineDrag ? (
                            <span className="px-2 py-0.5 rounded bg-indigo-500/20 border border-indigo-400/50 text-indigo-200 font-mono font-semibold">
                              {timelineDrag.label}: {fmtTime(timelineDrag.startSec)} → {fmtTime(timelineDrag.endSec)} ({(timelineDrag.endSec - timelineDrag.startSec).toFixed(1)}s)
                            </span>
                          ) : (
                            <span className="hidden lg:inline text-slate-500">
                              • Kéo thân để dời giờ, kéo 2 mép để co/dãn
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        {stickerTimelineLanes.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setCollapseStickerLanes((v) => !v)}
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-medium border transition ${
                              collapseStickerLanes
                                ? 'bg-indigo-600/20 border-indigo-500/40 text-indigo-200'
                                : 'bg-slate-800/90 hover:bg-slate-700 border-slate-700 text-slate-300'
                            }`}
                            title="Gom các sticker về 1 dòng gọn gàng hoặc mở từng hàng"
                          >
                            {collapseStickerLanes ? (
                              <ChevronRight className="w-3 h-3" />
                            ) : (
                              <ChevronDown className="w-3 h-3" />
                            )}
                            {collapseStickerLanes
                              ? `Mở ${stickerTimelineLanes.length} hàng Sticker`
                              : 'Thu gọn 1 dòng'}
                          </button>
                        )}

                        <div
                          className="flex items-center gap-2 bg-slate-900 border border-slate-800 rounded-lg px-2 py-0.5"
                          title="Đưa chuột vào vùng Timeline và giữ Ctrl + Lăn chuột để zoom nhanh tại vị trí con trỏ"
                        >
                          <span className="text-[10px] text-slate-400">Zoom</span>
                          <input
                            type="range"
                            min="1"
                            max="12"
                            step="0.1"
                            value={timelineZoom}
                            onChange={(e) => setTimelineZoom(Number(e.target.value))}
                            className="w-24 accent-indigo-500"
                          />
                          <span className="font-mono text-[10px] font-semibold text-indigo-300 w-8 text-right">
                            {timelineZoom.toFixed(1)}x
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Split Sticky-Header + Scrollable Time Ruler & Multi-Track Canvas (fills Dock cleanly) */}
                    <div
                      ref={timelineScrollRef}
                      className="flex-1 min-h-[175px] xl:min-h-0 overflow-auto bg-[#0b1120]"
                    >
                        <div
                          style={{
                            width:
                              timelineZoom > 1
                                ? `calc(${timelineZoom * 100}% - ${(timelineZoom - 1) * 116}px)`
                                : '100%',
                            height: `${totalGridH}px`
                          }}
                          className="flex items-stretch min-w-full"
                        >
                          {/* Sticky Left Track Labels Column */}
                          <div className="sticky left-0 z-30 w-[116px] shrink-0 bg-[#111827] border-r border-slate-800 select-none">
                            {/* Timecode Corner Cell (24px) */}
                            <div className="h-[24px] px-2.5 flex items-center border-b border-slate-800 bg-[#0f172a]">
                              <span className="font-mono text-[10px] font-bold text-rose-400">
                                {fmtTime(playheadSec)}
                              </span>
                            </div>

                            {/* Video Header (28px) */}
                            <div className="h-[28px] px-2 flex items-center gap-1.5 border-b border-slate-800/90">
                              <span className="w-0.5 h-3.5 rounded-full bg-slate-500 shrink-0" />
                              <span className="text-[10px] font-semibold text-slate-200 truncate">
                                Video gốc
                              </span>
                            </div>

                            {/* Voiceover Header (42px) */}
                            <div className="h-[42px] px-2 flex flex-col justify-center border-b border-slate-800/90 relative">
                              <span className="absolute left-2 top-1.5 bottom-1.5 w-0.5 rounded-full bg-emerald-500" />
                              <span className="pl-2 text-[10px] font-semibold text-slate-100 leading-tight">
                                Giọng đọc AI
                              </span>
                              <span className="pl-2 text-[9px] text-slate-400 leading-tight">
                                {segSummary.total} đoạn
                              </span>
                            </div>

                            {/* Sticker Header (variable) */}
                            <div
                              style={{ height: `${stickerAreaHeight}px` }}
                              onClick={() =>
                                stickerTimelineLanes.length > 1 && setCollapseStickerLanes((v) => !v)
                              }
                              title={
                                stickerTimelineLanes.length > 1
                                  ? 'Bấm để thu gọn hoặc mở rộng các hàng Sticker'
                                  : undefined
                              }
                              className={`px-2 flex flex-col justify-center border-b border-slate-800/90 relative bg-[#0e1422] ${
                                stickerTimelineLanes.length > 1 ? 'cursor-pointer hover:bg-slate-800/50' : ''
                              }`}
                            >
                              <span className="absolute left-2 top-1.5 bottom-1.5 w-0.5 rounded-full bg-amber-500" />
                              <span className="pl-2 text-[10px] font-semibold text-slate-200 leading-tight truncate">
                                Sticker ({stickerCount})
                              </span>
                              {stickerAreaHeight >= 36 && (
                                <span className="pl-2 text-[9px] text-slate-500 leading-tight">
                                  {collapseStickerLanes
                                    ? '1 dòng gọn'
                                    : `${stickerTimelineLanes.length} hàng`}
                                </span>
                              )}
                            </div>

                            {/* Freeze Header (24px) */}
                            {normalizedFreezes.length > 0 && (
                              <div className="h-[24px] px-2 flex items-center justify-between gap-1 border-b border-slate-800/90 relative">
                                <span className="absolute left-2 top-1 bottom-1 w-0.5 rounded-full bg-sky-400" />
                                <span className="pl-2 text-[10px] font-semibold text-sky-200 truncate">
                                  Đóng băng
                                </span>
                                <span className="text-[9px] text-sky-400 font-mono shrink-0">
                                  +{totalFreezeSec.toFixed(0)}s
                                </span>
                              </div>
                            )}

                            {/* Zoom Header (24px) */}
                            {zoomEffects.length > 0 && (
                              <div className="h-[24px] px-2 flex items-center justify-between gap-1 border-b border-slate-800/90 relative">
                                <span className="absolute left-2 top-1 bottom-1 w-0.5 rounded-full bg-violet-400" />
                                <span className="pl-2 text-[10px] font-semibold text-violet-200 truncate">
                                  Zoom
                                </span>
                                <span className="text-[9px] text-violet-400 font-mono shrink-0">
                                  {zoomEffects.length}
                                </span>
                              </div>
                            )}

                            {/* BGM Header (24px) */}
                            {project.hasBgm && (
                              <div
                                onClick={() => setEditorToolTab('audio')}
                                title="Bấm để chỉnh âm lượng hoặc thay/gỡ nhạc nền"
                                className="h-[24px] px-2 flex items-center justify-between gap-1 relative cursor-pointer hover:bg-slate-800/50 transition"
                              >
                                <span className="absolute left-2 top-1 bottom-1 w-0.5 rounded-full bg-teal-400" />
                                <span className="pl-2 text-[10px] font-semibold text-teal-200 truncate">
                                  Nhạc nền
                                </span>
                                <span className="text-[9px] text-teal-400 font-mono shrink-0">
                                  {Math.round(Number(config.bgmVolume ?? 0.15) * 100)}%
                                </span>
                              </div>
                            )}
                          </div>

                          {/* Right Timeline Grid & Tracks */}
                          <div
                            ref={timelineGridRef}
                            onClick={(e) => {
                              if (suppressTimelineClickRef.current) return;
                              const rect = e.currentTarget.getBoundingClientRect();
                              const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                              const targetSec = ratio * dur;
                              seekToSec(targetSec);
                              const hit = (project.segments || []).find((s) => {
                                const sStart = s.hasAudio ? s.effectiveStartSec : s.startSec;
                                const sEnd = s.hasAudio ? s.effectiveEndSec : s.endSec;
                                return targetSec >= sStart && targetSec <= sEnd;
                              });
                              if (hit) {
                                setSelectedSegId(hit.id);
                                requestAnimationFrame(() => scrollSegmentIntoList(hit.id));
                              }
                            }}
                            className="relative flex-1 min-w-0 cursor-pointer select-none overflow-hidden bg-[#0b1120]"
                          >
                            {/* Top Time Ruler (24px) */}
                            <div className="absolute top-0 left-0 right-0 h-[24px] bg-[#0f172a] border-b border-slate-800">
                              {rulerTicks.map((t) => (
                                <div
                                  key={t}
                                  style={{ left: `${(t / dur) * 100}%` }}
                                  className="absolute inset-y-0 flex flex-col justify-end pointer-events-none"
                                >
                                  <span className="text-[9px] font-mono text-slate-500 pl-1 -translate-y-0.5 whitespace-nowrap">
                                    {fmtTime(t, false)}
                                  </span>
                                  <span className="w-px h-1.5 bg-slate-600" />
                                </div>
                              ))}
                            </div>

                            {/* Subtle Vertical Gridlines across all tracks */}
                            {rulerTicks.map((t) => (
                              <div
                                key={`grid-${t}`}
                                style={{ left: `${(t / dur) * 100}%` }}
                                className="absolute top-[24px] bottom-0 w-px bg-slate-800/45 pointer-events-none"
                              />
                            ))}

                            {/* Shaded Trimmed-Out Regions */}
                            {Number(config.trimStartSec || 0) > 0 && (
                              <div
                                style={{ width: `${(config.trimStartSec / dur) * 100}%` }}
                                className="absolute top-[24px] bottom-0 left-0 bg-rose-950/55 border-r border-rose-500/50 z-10 pointer-events-none"
                              />
                            )}
                            {Number(config.trimEndSec || 0) > 0 &&
                              Number(config.trimEndSec) < dur - 0.1 && (
                                <div
                                  style={{
                                    left: `${(config.trimEndSec / dur) * 100}%`,
                                    right: 0
                                  }}
                                  className="absolute top-[24px] bottom-0 bg-rose-950/55 border-l border-rose-500/50 z-10 pointer-events-none"
                                />
                              )}

                            {/* Track 1: Video Strip (top: 24px, height: 28px) */}
                            <div className="absolute top-[24px] left-0 right-0 h-[28px] border-b border-slate-800/80 px-1 flex items-center bg-[#0e1629]">
                              <div className="w-full h-[18px] rounded bg-slate-800/75 border border-slate-700/70 px-2 flex items-center justify-between text-[9px] text-slate-400">
                                <span className="truncate">{project.sourceVideoName}</span>
                                <span className="font-mono text-slate-500 shrink-0 ml-2">
                                  {project.videoWidth}×{project.videoHeight}
                                </span>
                              </div>
                            </div>

                            {/* Track 2: Voiceover Segments (top: 52px, height: 42px) */}
                            <div className="absolute top-[52px] left-0 right-0 h-[42px] border-b border-slate-800/80">
                              {(project.segments || []).map((seg) => {
                                const isDragging =
                                  timelineDrag?.kind === 'segment' && timelineDrag.id === seg.id;
                                const sStart = isDragging
                                  ? timelineDrag.startSec
                                  : seg.hasAudio
                                    ? Math.min(Number(seg.startSec || 0), Number(seg.effectiveStartSec ?? seg.startSec))
                                    : Number(seg.startSec || 0);
                                const sEnd = isDragging
                                  ? timelineDrag.endSec
                                  : seg.hasAudio
                                    ? Math.max(Number(seg.endSec || 0), Number(seg.effectiveEndSec ?? seg.endSec))
                                    : Number(seg.endSec || 0);
                                const barSpan = Math.max(0.2, sEnd - sStart);
                                const voiceEnd = seg.hasAudio ? Number(seg.effectiveEndSec ?? sEnd) : sEnd;
                                const voiceFillPct =
                                  seg.hasAudio && !isDragging
                                    ? Math.max(8, Math.min(100, ((voiceEnd - sStart) / barSpan) * 100))
                                    : 100;
                                const leftPct = Math.max(0, Math.min(99.5, (sStart / dur) * 100));
                                const widthPct = Math.max(0.6, (barSpan / dur) * 100);
                                const isSel = selectedSegId === seg.id;

                                const shellCls =
                                  seg.fitStatus === 'overflow'
                                    ? 'bg-rose-950/60 border-rose-400/85 text-rose-50'
                                    : seg.fitStatus === 'sped_up'
                                      ? 'bg-amber-950/60 border-amber-400/80 text-amber-50'
                                      : seg.hasAudio
                                        ? 'bg-emerald-950/55 border-emerald-400/80 text-emerald-50'
                                        : 'bg-indigo-950/70 border-indigo-400/45 text-indigo-100';
                                const fillCls =
                                  seg.fitStatus === 'overflow'
                                    ? 'bg-rose-800/75'
                                    : seg.fitStatus === 'sped_up'
                                      ? 'bg-amber-800/75'
                                      : 'bg-emerald-800/75';

                                return (
                                  <div
                                    key={seg.id}
                                    onPointerDown={(e) =>
                                      startTimelineItemDrag(e, {
                                        kind: 'segment',
                                        item: seg,
                                        mode: 'move',
                                        totalDur: dur,
                                        label: `Đoạn #${seg.index}`
                                      })
                                    }
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      if (suppressTimelineClickRef.current) return;
                                      selectAndFocusSegment(seg, {
                                        seek: true,
                                        scrollList: true,
                                        scrollTimeline: false
                                      });
                                    }}
                                    title={`#${seg.index} Khung: ${fmtTime(sStart)} → ${fmtTime(sEnd)}${seg.hasAudio ? ` (Giọng đọc thực tế: ${fmtTime(seg.effectiveStartSec)} → ${fmtTime(seg.effectiveEndSec)})` : ' [Chưa có giọng đọc]'} — Kéo thân để dời giờ, kéo 2 mép để đổi khung giờ`}
                                    style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                                    className={`group absolute top-[5px] bottom-[5px] rounded-md border ${
                                      seg.hasAudio ? '' : 'border-dashed opacity-75'
                                    } px-2 flex items-center overflow-hidden text-[10px] font-semibold cursor-grab active:cursor-grabbing ${
                                      isDragging ? 'transition-none z-20 ring-2 ring-indigo-300 shadow-lg' : 'transition'
                                    } ${shellCls} ${
                                      isSel && !isDragging ? 'ring-2 ring-white shadow-md z-10' : 'hover:brightness-110'
                                    }`}
                                  >
                                    {seg.hasAudio && (
                                      <div
                                        style={{ width: `${voiceFillPct}%` }}
                                        className={`absolute inset-y-0 left-0 pointer-events-none ${fillCls}`}
                                      />
                                    )}
                                    <div
                                      onPointerDown={(e) =>
                                        startTimelineItemDrag(e, {
                                          kind: 'segment',
                                          item: seg,
                                          mode: 'start',
                                          totalDur: dur,
                                          label: `Đoạn #${seg.index}`
                                        })
                                      }
                                      onClick={(e) => e.stopPropagation()}
                                      title="Kéo mép trái để chỉnh giờ bắt đầu"
                                      className="absolute left-0 top-0 bottom-0 w-2 cursor-ew-resize flex items-center justify-center hover:bg-white/25 z-10"
                                    >
                                      <span className="w-0.5 h-3.5 rounded-full bg-white/0 group-hover:bg-white/80 transition" />
                                    </div>
                                    <span className="relative z-[1] truncate pointer-events-none">
                                      #{seg.index} {seg.subtitleText}
                                    </span>
                                    <div
                                      onPointerDown={(e) =>
                                        startTimelineItemDrag(e, {
                                          kind: 'segment',
                                          item: seg,
                                          mode: 'end',
                                          totalDur: dur,
                                          label: `Đoạn #${seg.index}`
                                        })
                                      }
                                      onClick={(e) => e.stopPropagation()}
                                      title="Kéo mép phải để chỉnh giờ kết thúc"
                                      className="absolute right-0 top-0 bottom-0 w-2 cursor-ew-resize flex items-center justify-center hover:bg-white/25 z-10"
                                    >
                                      <span className="w-0.5 h-3.5 rounded-full bg-white/0 group-hover:bg-white/80 transition" />
                                    </div>
                                  </div>
                                );
                              })}
                            </div>

                            {/* Track 3: Calm Dark Slate Sticker Swimlanes (top: 94px) */}
                            <div
                              style={{ height: `${stickerAreaHeight}px` }}
                              className="absolute top-[94px] left-0 right-0 bg-[#090e1a] border-b border-slate-800/80"
                            >
                              {stickerTimelineLanes.length === 0 ? (
                                <div className="h-full flex items-center px-3 text-[10px] text-slate-600">
                                  Chưa có sticker — kéo thả từ cột trái lên video
                                </div>
                              ) : collapseStickerLanes ? (
                                <div className="relative h-full">
                                  {(project.stickers || []).map((stk, origIdx) => {
                                    const isDragging =
                                      timelineDrag?.kind === 'sticker' && timelineDrag.id === stk.id;
                                    const stStart = isDragging ? timelineDrag.startSec : stk.startSec;
                                    const stEnd = isDragging ? timelineDrag.endSec : stk.endSec;
                                    const leftPct = Math.max(0, Math.min(99.5, (stStart / dur) * 100));
                                    const widthPct = Math.max(0.8, ((stEnd - stStart) / dur) * 100);
                                    const isSel = stk.id === selectedStickerId;
                                    const tpl = STICKER_CATALOG.find((t) => t.type === stk.type);
                                    return (
                                      <div
                                        key={stk.id}
                                        onPointerDown={(e) =>
                                          startTimelineItemDrag(e, {
                                            kind: 'sticker',
                                            item: stk,
                                            mode: 'move',
                                            totalDur: dur,
                                            label: `Sticker #${origIdx + 1}`
                                          })
                                        }
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          if (suppressTimelineClickRef.current) return;
                                          setSelectedStickerId(stk.id);
                                          seekToSec(stk.startSec);
                                          if (previewMode === 'final') setPreviewMode('sync');
                                        }}
                                        title={`Sticker #${origIdx + 1} (${fmtTime(stStart)} → ${fmtTime(stEnd)}) — Kéo thân để dời giờ, kéo 2 mép để co/dãn`}
                                        style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                                        className={`group absolute top-1 bottom-1 rounded bg-slate-800/85 border px-1.5 flex items-center gap-1 overflow-hidden text-[9px] text-slate-200 cursor-grab active:cursor-grabbing ${
                                          isDragging
                                            ? 'border-indigo-300 ring-1 ring-indigo-300 z-30 shadow-lg'
                                            : isSel
                                              ? 'border-white ring-1 ring-white z-20'
                                              : 'border-slate-700/80 hover:border-slate-500'
                                        }`}
                                      >
                                        <div
                                          onPointerDown={(e) =>
                                            startTimelineItemDrag(e, {
                                              kind: 'sticker',
                                              item: stk,
                                              mode: 'start',
                                              totalDur: dur,
                                              label: `Sticker #${origIdx + 1}`
                                            })
                                          }
                                          onClick={(e) => e.stopPropagation()}
                                          className="absolute left-0 top-0 bottom-0 w-1.5 cursor-ew-resize hover:bg-white/25"
                                        />
                                        <span
                                          style={{ backgroundColor: stk.color || '#f59e0b' }}
                                          className="w-1.5 h-1.5 rounded-full shrink-0 pointer-events-none"
                                        />
                                        <span className="truncate pointer-events-none">{stk.text || tpl?.label || stk.type}</span>
                                        <div
                                          onPointerDown={(e) =>
                                            startTimelineItemDrag(e, {
                                              kind: 'sticker',
                                              item: stk,
                                              mode: 'end',
                                              totalDur: dur,
                                              label: `Sticker #${origIdx + 1}`
                                            })
                                          }
                                          onClick={(e) => e.stopPropagation()}
                                          className="absolute right-0 top-0 bottom-0 w-1.5 cursor-ew-resize hover:bg-white/25"
                                        />
                                      </div>
                                    );
                                  })}
                                </div>
                              ) : (
                                stickerTimelineLanes.map((lane, laneIdx) => (
                                  <div
                                    key={laneIdx}
                                    style={{ top: `${4 + laneIdx * STICKER_ROW_PX}px`, height: `${STICKER_ROW_PX}px` }}
                                    className="absolute left-0 right-0"
                                  >
                                    {lane.items.map(({ stk, origIdx }) => {
                                      const isDragging =
                                        timelineDrag?.kind === 'sticker' && timelineDrag.id === stk.id;
                                      const stStart = isDragging ? timelineDrag.startSec : stk.startSec;
                                      const stEnd = isDragging ? timelineDrag.endSec : stk.endSec;
                                      const leftPct = Math.max(0, Math.min(99.5, (stStart / dur) * 100));
                                      const widthPct = Math.max(0.8, ((stEnd - stStart) / dur) * 100);
                                      const isSel = stk.id === selectedStickerId;
                                      const tpl = STICKER_CATALOG.find((t) => t.type === stk.type);
                                      return (
                                        <div
                                          key={stk.id}
                                          onPointerDown={(e) =>
                                            startTimelineItemDrag(e, {
                                              kind: 'sticker',
                                              item: stk,
                                              mode: 'move',
                                              totalDur: dur,
                                              label: `Sticker #${origIdx + 1}`
                                            })
                                          }
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            if (suppressTimelineClickRef.current) return;
                                            setSelectedStickerId(stk.id);
                                            seekToSec(stk.startSec);
                                            if (previewMode === 'final') setPreviewMode('sync');
                                          }}
                                          title={`Sticker #${origIdx + 1} (${fmtTime(stStart)} → ${fmtTime(stEnd)}) — Kéo thân để dời giờ, kéo 2 mép để co/dãn`}
                                          style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                                          className={`group absolute top-0.5 bottom-0.5 rounded bg-slate-800/95 border px-1.5 flex items-center gap-1.5 overflow-hidden text-[9px] font-medium text-slate-200 cursor-grab active:cursor-grabbing ${
                                            isDragging
                                              ? 'border-indigo-300 bg-slate-700 ring-1 ring-indigo-300 z-20 shadow-lg transition-none'
                                              : isSel
                                                ? 'border-white bg-slate-700/95 ring-1 ring-white/80 z-10 transition'
                                                : 'border-slate-700 hover:border-slate-500 hover:bg-slate-800 transition'
                                          }`}
                                        >
                                          <div
                                            onPointerDown={(e) =>
                                              startTimelineItemDrag(e, {
                                                kind: 'sticker',
                                                item: stk,
                                                mode: 'start',
                                                totalDur: dur,
                                                label: `Sticker #${origIdx + 1}`
                                              })
                                            }
                                            onClick={(e) => e.stopPropagation()}
                                            className="absolute left-0 top-0 bottom-0 w-1.5 cursor-ew-resize hover:bg-white/25"
                                          />
                                          <span
                                            style={{ backgroundColor: stk.color || '#f59e0b' }}
                                            className="w-1.5 h-1.5 rounded-full shrink-0 pointer-events-none"
                                          />
                                          <span className="truncate pointer-events-none">
                                            {stk.text || tpl?.label || stk.type}
                                          </span>
                                          <div
                                            onPointerDown={(e) =>
                                              startTimelineItemDrag(e, {
                                                kind: 'sticker',
                                                item: stk,
                                                mode: 'end',
                                                totalDur: dur,
                                                label: `Sticker #${origIdx + 1}`
                                              })
                                            }
                                            onClick={(e) => e.stopPropagation()}
                                            className="absolute right-0 top-0 bottom-0 w-1.5 cursor-ew-resize hover:bg-white/25"
                                          />
                                        </div>
                                      );
                                    })}
                                  </div>
                                ))
                              )}
                            </div>

                            {/* Track 4: Dedicated Freeze Track (height: 24px) */}
                            {normalizedFreezes.length > 0 && (
                              <div
                                style={{ top: `${freezeTrackOffset}px`, height: '24px' }}
                                className="absolute left-0 right-0 bg-[#0b1120] border-b border-slate-800/80"
                              >
                                {normalizedFreezes.map((fr) => {
                                  const leftPct = Math.max(0, Math.min(99.5, (fr.startSec / dur) * 100));
                                  const widthPct = Math.max(0.8, (fr.durationSec / dur) * 100);
                                  return (
                                    <div
                                      key={fr.id}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        seekToSec(fr.startSec);
                                        setEditorToolTab('freeze');
                                        if (previewMode === 'final') setPreviewMode('sync');
                                      }}
                                      title={`Đóng băng +${fr.durationSec}s tại ${fmtTime(fr.startSec)} → ${fmtTime(fr.endSec)}`}
                                      style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                                      className="absolute top-0.5 bottom-0.5 rounded border border-sky-400/75 bg-sky-900/50 px-1.5 flex items-center overflow-hidden text-[9px] font-semibold text-sky-100 hover:bg-sky-800/60 transition"
                                    >
                                      <span className="truncate">Đóng băng +{fr.durationSec}s</span>
                                    </div>
                                  );
                                })}
                              </div>
                            )}

                            {/* Track 5: Dedicated Zoom Track (height: 24px) */}
                            {zoomEffects.length > 0 && (
                              <div
                                style={{ top: `${zoomTrackOffset}px`, height: '24px' }}
                                className={`absolute left-0 right-0 bg-[#0b1120] ${project.hasBgm ? 'border-b border-slate-800/80' : ''}`}
                              >
                                {zoomEffects.map((zm) => {
                                  const leftPct = Math.max(0, Math.min(99.5, (zm.startSec / dur) * 100));
                                  const widthPct = Math.max(0.8, ((zm.endSec - zm.startSec) / dur) * 100);
                                  const isSel = zm.id === selectedZoomId;
                                  return (
                                    <div
                                      key={zm.id}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setSelectedZoomId(zm.id);
                                        seekToSec(zm.startSec);
                                        setEditorToolTab('zoom');
                                        if (previewMode === 'final') setPreviewMode('sync');
                                      }}
                                      title={`Zoom ${zm.zoomScale}x (${fmtTime(zm.startSec)} → ${fmtTime(zm.endSec)})`}
                                      style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                                      className={`absolute top-0.5 bottom-0.5 rounded border border-violet-400/80 bg-violet-900/55 px-1.5 flex items-center overflow-hidden text-[9px] font-semibold text-violet-100 hover:bg-violet-800/65 transition ${
                                        isSel ? 'ring-1 ring-white z-10' : ''
                                      }`}
                                    >
                                      <span className="truncate">Zoom {zm.zoomScale}x</span>
                                    </div>
                                  );
                                })}
                              </div>
                            )}

                            {/* Track 6: Background Music Track (height: 24px, loops full timeline) */}
                            {project.hasBgm && (
                              <div
                                style={{ top: `${bgmTrackOffset}px`, height: '24px' }}
                                className="absolute left-0 right-0 bg-[#09121a]"
                              >
                                <div
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setEditorToolTab('audio');
                                  }}
                                  title={`Nhạc nền: ${project.bgmName || 'BGM'} • Âm lượng ${Math.round(Number(config.bgmVolume ?? 0.15) * 100)}% (tự lặp xuyên suốt video) — Bấm để chỉnh âm lượng`}
                                  className={`absolute inset-x-0.5 top-0.5 bottom-0.5 rounded border px-2 flex items-center justify-between gap-2 overflow-hidden text-[9px] font-semibold transition ${
                                    Number(config.bgmVolume ?? 0.15) <= 0.001
                                      ? 'border-slate-700 bg-slate-900/60 text-slate-500'
                                      : 'border-teal-500/70 bg-teal-950/70 text-teal-100 hover:bg-teal-900/70'
                                  }`}
                                >
                                  <span className="inline-flex items-center gap-1.5 truncate">
                                    <Music className="w-3 h-3 text-teal-400 shrink-0" />
                                    <span className="truncate">{project.bgmName || 'Nhạc nền'}</span>
                                  </span>
                                  <span className="font-mono text-[9px] text-teal-300/90 shrink-0">
                                    {Math.round(Number(config.bgmVolume ?? 0.15) * 100)}% • Lặp hết video
                                  </span>
                                </div>
                              </div>
                            )}

                            {/* Playhead Scrubber Cap + Laser Needle */}
                            <div
                              style={{ left: `${Math.min(100, (playheadSec / dur) * 100)}%` }}
                              className="absolute inset-y-0 z-20 pointer-events-none"
                            >
                              <div className="w-2.5 h-2.5 -ml-[5px] mt-1.5 rounded-sm bg-rose-500 shadow" />
                              <div className="w-[1.5px] -ml-[0.75px] h-full bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.6)]" />
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })()}

              {/* DOCK VIEW 2: Active Online Video Editing Tool Panel */}
              {editorToolTab !== 'timeline' && (
              <div className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-3">
                {editorToolTab === 'voice' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div>
                      <label className="block text-slate-400 mb-1">Giọng đọc AI (Đồng nhất cả video)</label>
                      <select
                        value={config.voiceId || 'kore'}
                        onChange={(e) => updateConfigField('voiceId', e.target.value)}
                        className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-white"
                      >
                        {voices.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.name} ({v.gender === 'FEMALE' ? 'Nữ' : 'Nam'})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-slate-400 mb-1">Engine ưu tiên</label>
                      <select
                        value={config.routingStrategy || 'edge_first'}
                        onChange={(e) => updateConfigField('routingStrategy', e.target.value)}
                        className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-white"
                      >
                        <option value="edge_first">Edge Neural TTS (Miễn phí, ổn định)</option>
                        <option value="auto">Tự động kết hợp theo thứ tự ưu tiên</option>
                        <option value="gemini_first">Ưu tiên Gemini TTS (Google API Key)</option>
                        <option value="cloud_first">Ưu tiên Google Cloud TTS</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-slate-400 mb-1">Chế độ khớp khung thời gian</label>
                      <select
                        value={config.fitMode || 'fit_slot'}
                        onChange={(e) => updateConfigField('fitMode', e.target.value)}
                        className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-white"
                      >
                        <option value="fit_slot">Khớp khít từng khung Start → End (Tự co tốc độ nhẹ)</option>
                        <option value="avoid_overlap">Tận dụng khoảng lặng, chỉ co khi chạm đoạn sau</option>
                        <option value="natural_push">Giữ 100% tốc độ gốc (Tự lùi đoạn sau nếu tràn)</option>
                      </select>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-slate-400 mb-1">
                          Tốc độ đọc gốc ({Number(config.baseSpeed || 1).toFixed(2)}x)
                        </label>
                        <input
                          type="range"
                          min="0.8"
                          max="1.35"
                          step="0.05"
                          value={config.baseSpeed || 1.0}
                          onChange={(e) => updateConfigField('baseSpeed', Number(e.target.value))}
                          className="w-full accent-indigo-500 mt-2"
                        />
                      </div>
                      <div>
                        <label className="block text-slate-400 mb-1">
                          Co tối đa ({Number(config.maxAutoSpeed || 1.45).toFixed(2)}x)
                        </label>
                        <input
                          type="range"
                          min="1.15"
                          max="1.75"
                          step="0.05"
                          value={config.maxAutoSpeed || 1.45}
                          onChange={(e) => updateConfigField('maxAutoSpeed', Number(e.target.value))}
                          className="w-full accent-indigo-500 mt-2"
                        />
                      </div>
                    </div>
                  </div>
                )}

                {editorToolTab === 'trim' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                    <div>
                      <label className="block text-slate-400 mb-1">Cắt đầu Trim In (giây)</label>
                      <input
                        type="number"
                        min="0"
                        step="0.1"
                        value={config.trimStartSec ?? 0}
                        onChange={(e) => updateConfigField('trimStartSec', Number(e.target.value))}
                        className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-white font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-slate-400 mb-1">Cắt cuối Trim Out (giây)</label>
                      <input
                        type="number"
                        min="0"
                        step="0.1"
                        value={config.trimEndSec ?? project.videoDurationSec}
                        onChange={(e) => updateConfigField('trimEndSec', Number(e.target.value))}
                        className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-white font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-slate-400 mb-1">
                        Tốc độ phát video ({Number(config.videoSpeed || 1).toFixed(2)}x)
                      </label>
                      <input
                        type="range"
                        min="0.75"
                        max="1.5"
                        step="0.05"
                        value={config.videoSpeed || 1.0}
                        onChange={(e) => updateConfigField('videoSpeed', Number(e.target.value))}
                        className="w-full accent-indigo-500 mt-2"
                      />
                    </div>
                    <div>
                      <label className="block text-slate-400 mb-1">Độ phân giải xuất MP4</label>
                      <select
                        value={config.resolution || 'original'}
                        onChange={(e) => updateConfigField('resolution', e.target.value)}
                        className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-white"
                      >
                        <option value="original">Giữ nguyên gốc ({project.videoWidth}×{project.videoHeight})</option>
                        <option value="1080p">Full HD 1080p</option>
                        <option value="720p">HD 720p (Render nhanh, nhẹ)</option>
                      </select>
                    </div>
                  </div>
                )}

                {editorToolTab === 'freeze' && (
                  <div className="space-y-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-semibold text-sky-300 flex items-center gap-1.5">
                          <Snowflake className="w-3.5 h-3.5" />
                          Chèn Đóng Băng Khung Hình ({normalizedFreezes.length})
                        </span>
                        <p className="text-[11px] text-slate-400 mt-0.5">
                          Kéo dài video tại mốc đang phát, tự động tạo phân đoạn lời bình mới và dời các đoạn sau khớp hình.
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleAddFreezeEffect(3)}
                          className="px-2.5 py-1.5 rounded-lg bg-sky-600/25 hover:bg-sky-600/40 border border-sky-500/40 text-sky-200 text-xs font-medium transition"
                        >
                          + Đóng băng 3s
                        </button>
                        <button
                          type="button"
                          onClick={() => handleAddFreezeEffect(5)}
                          className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs transition"
                        >
                          +5s
                        </button>
                      </div>
                    </div>

                    {normalizedFreezes.length === 0 ? (
                      <div className="bg-slate-950/60 border border-slate-800/80 rounded-xl p-3 text-[11px] text-slate-500">
                        Chưa có đoạn đóng băng nào. Tua video tới vị trí cần dừng lại để giải thích rồi bấm <strong>+ Đóng băng 3s</strong>.
                      </div>
                    ) : (
                      <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                        {normalizedFreezes.map((fr, idx) => (
                          <div
                            key={fr.id}
                            onClick={() => seekToSec(fr.startSec)}
                            className="cursor-pointer bg-slate-950/80 border border-slate-800 hover:border-sky-500/40 rounded-xl px-3 py-2 flex flex-wrap items-center justify-between gap-2"
                          >
                            <div className="flex items-center gap-2">
                              <span className="font-semibold text-sky-300">❄ Đóng băng #{idx + 1}</span>
                              <span className="text-slate-400 font-mono text-[11px]">
                                {fmtTime(fr.startSec)} → {fmtTime(fr.endSec)}
                              </span>
                            </div>
                            <div className="flex items-center gap-3">
                              <div
                                onClick={(e) => e.stopPropagation()}
                                className="flex items-center gap-1.5 font-mono"
                              >
                                <span className="text-slate-400">Thời lượng giữ:</span>
                                <input
                                  type="number"
                                  min="0.5"
                                  max="120"
                                  step="0.5"
                                  defaultValue={fr.durationSec}
                                  key={`fdur-${fr.id}-${fr.durationSec}`}
                                  onBlur={(e) => handleUpdateFreezeDuration(fr.id, e.target.value)}
                                  className="w-16 bg-slate-900 border border-slate-700 rounded px-2 py-1 text-white text-center"
                                />
                                <span className="text-slate-400">giây</span>
                              </div>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleDeleteFreezeEffect(fr.id);
                                }}
                                title="Xóa đoạn đóng băng và rút lại các đoạn sau"
                                className="p-1.5 rounded-lg hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 transition"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {editorToolTab === 'zoom' && (
                  <div className="space-y-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-semibold text-violet-300 flex items-center gap-1.5">
                          <ZoomIn className="w-3.5 h-3.5" />
                          Hiệu Ứng Zoom In / Zoom Out ({zoomEffects.length})
                        </span>
                        <p className="text-[11px] text-slate-400 mt-0.5">
                          Phóng to mượt mà vào nút/vùng thao tác rồi thu nhỏ lại khi hết đoạn.
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleAddZoomEffect(false)}
                          className="px-2.5 py-1.5 rounded-lg bg-violet-600/25 hover:bg-violet-600/40 border border-violet-500/40 text-violet-200 text-xs font-medium transition"
                        >
                          + Zoom tại đây (+4s)
                        </button>
                        {activeSegmentAtPlayhead && (
                          <button
                            type="button"
                            onClick={() => handleAddZoomEffect(true)}
                            className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs transition"
                          >
                            + Khớp đoạn #{activeSegmentAtPlayhead.index}
                          </button>
                        )}
                      </div>
                    </div>

                    {zoomEffects.length === 0 ? (
                      <div className="bg-slate-950/60 border border-slate-800/80 rounded-xl p-3 text-[11px] text-slate-500">
                        Chưa có vùng Zoom nào. Bấm <strong>+ Zoom tại đây (+4s)</strong> rồi chọn tâm trên màn hình video.
                      </div>
                    ) : (
                      <div className="space-y-2.5 max-h-64 overflow-y-auto pr-1">
                        {zoomEffects.map((zm, idx) => {
                          const isSel = zm.id === selectedZoomId;
                          return (
                            <div
                              key={zm.id}
                              onClick={() => {
                                setSelectedZoomId(zm.id);
                                seekToSec(zm.startSec);
                              }}
                              className={`cursor-pointer rounded-xl border p-3 space-y-2.5 transition ${
                                isSel
                                  ? 'bg-violet-950/40 border-violet-400/70'
                                  : 'bg-slate-950/75 border-slate-800 hover:border-slate-700'
                              }`}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-semibold text-violet-200">
                                  🔍 Zoom #{idx + 1} ({zm.zoomScale}x)
                                </span>
                                <div
                                  onClick={(e) => e.stopPropagation()}
                                  className="flex items-center gap-1.5 font-mono"
                                >
                                  <span className="text-slate-400">Thời gian:</span>
                                  <input
                                    type="number"
                                    min="0"
                                    step="0.1"
                                    value={zm.startSec}
                                    onChange={(e) =>
                                      handleUpdateEffectList('zoomEffects', zm.id, {
                                        startSec: Math.max(0, Number(e.target.value))
                                      })
                                    }
                                    className="w-16 bg-slate-900 border border-slate-700 rounded px-1.5 py-0.5 text-white text-center"
                                  />
                                  <span className="text-slate-500">→</span>
                                  <input
                                    type="number"
                                    min="0.5"
                                    step="0.1"
                                    value={zm.endSec}
                                    onChange={(e) =>
                                      handleUpdateEffectList('zoomEffects', zm.id, {
                                        endSec: Math.max(zm.startSec + 0.5, Number(e.target.value))
                                      })
                                    }
                                    className="w-16 bg-slate-900 border border-slate-700 rounded px-1.5 py-0.5 text-white text-center"
                                  />
                                  <span className="text-slate-400">s</span>
                                </div>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleDeleteEffect('zoomEffects', zm.id);
                                  }}
                                  className="p-1.5 rounded-lg hover:bg-rose-500/20 text-slate-400 hover:text-rose-300"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>

                              <div
                                onClick={(e) => e.stopPropagation()}
                                className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end"
                              >
                                <div>
                                  <div className="flex justify-between text-slate-400 mb-0.5">
                                    <span>Mức Zoom</span>
                                    <span className="font-mono text-violet-300">{zm.zoomScale}x</span>
                                  </div>
                                  <input
                                    type="range"
                                    min="1.15"
                                    max="3.0"
                                    step="0.05"
                                    value={zm.zoomScale ?? 1.6}
                                    onChange={(e) =>
                                      handleUpdateEffectList('zoomEffects', zm.id, {
                                        zoomScale: Number(e.target.value)
                                      })
                                    }
                                    className="w-full accent-violet-500"
                                  />
                                </div>

                                <div>
                                  <div className="flex justify-between text-slate-400 mb-0.5">
                                    <span>Mượt In/Out</span>
                                    <span className="font-mono text-violet-300">{zm.easeSec ?? 0.45}s</span>
                                  </div>
                                  <input
                                    type="range"
                                    min="0.1"
                                    max="1.2"
                                    step="0.05"
                                    value={zm.easeSec ?? 0.45}
                                    onChange={(e) =>
                                      handleUpdateEffectList('zoomEffects', zm.id, {
                                        easeSec: Number(e.target.value)
                                      })
                                    }
                                    className="w-full accent-violet-500"
                                  />
                                </div>

                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex items-center gap-1 font-mono text-[11px] text-slate-300">
                                    <span>X:</span>
                                    <input
                                      type="number"
                                      min="0"
                                      max="100"
                                      value={zm.focusX ?? 50}
                                      onChange={(e) =>
                                        handleUpdateEffectList('zoomEffects', zm.id, {
                                          focusX: Math.max(0, Math.min(100, Number(e.target.value)))
                                        })
                                      }
                                      className="w-11 bg-slate-900 border border-slate-700 rounded px-1 py-0.5 text-center"
                                    />
                                    <span>Y:</span>
                                    <input
                                      type="number"
                                      min="0"
                                      max="100"
                                      value={zm.focusY ?? 50}
                                      onChange={(e) =>
                                        handleUpdateEffectList('zoomEffects', zm.id, {
                                          focusY: Math.max(0, Math.min(100, Number(e.target.value)))
                                        })
                                      }
                                      className="w-11 bg-slate-900 border border-slate-700 rounded px-1 py-0.5 text-center"
                                    />
                                  </div>

                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSelectedZoomId(zm.id);
                                      setPickingZoomId((cur) => (cur === zm.id ? null : zm.id));
                                      if (previewMode === 'final') setPreviewMode('sync');
                                    }}
                                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[11px] transition ${
                                      pickingZoomId === zm.id
                                        ? 'bg-amber-500/25 border-amber-400 text-amber-200'
                                        : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
                                    }`}
                                  >
                                    <Crosshair className="w-3 h-3" />
                                    {pickingZoomId === zm.id ? 'Đang chọn...' : 'Chọn tâm'}
                                  </button>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {editorToolTab === 'audio' && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                    <div>
                      <div className="flex justify-between mb-1">
                        <span className="text-slate-300">Tiếng gốc của Video</span>
                        <span className="font-mono text-indigo-400">
                          {Math.round(Number(config.originalVolume ?? 0) * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min="0"
                        max="1"
                        step="0.05"
                        value={config.originalVolume ?? 0}
                        onChange={(e) => updateConfigField('originalVolume', Number(e.target.value))}
                        className="w-full accent-indigo-500"
                      />
                      <p className="text-[11px] text-slate-500 mt-1">
                        Để 0% để tắt tạp âm mic khi quay màn hình
                      </p>
                    </div>

                    <div>
                      <div className="flex justify-between mb-1">
                        <span className="text-slate-300">Âm lượng Giọng Đọc AI</span>
                        <span className="font-mono text-indigo-400">
                          {Math.round(Number(config.voiceVolume ?? 1) * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min="0.4"
                        max="1.8"
                        step="0.05"
                        value={config.voiceVolume ?? 1}
                        onChange={(e) => updateConfigField('voiceVolume', Number(e.target.value))}
                        className="w-full accent-indigo-500"
                      />
                    </div>

                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-slate-300 flex items-center gap-1">
                          <Music className="w-3.5 h-3.5 text-indigo-400" />
                          Nhạc nền ({Math.round(Number(config.bgmVolume ?? 0.15) * 100)}%)
                        </span>
                        <input
                          ref={bgmInputRef}
                          type="file"
                          accept="audio/*,.mp3,.wav,.m4a"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) handleUploadBgm(f);
                            e.target.value = '';
                          }}
                        />
                        {project.hasBgm ? (
                          <button
                            type="button"
                            onClick={async () => {
                              const res = await api.removeVideoBgm(project.id);
                              setProject(res.project);
                            }}
                            className="text-[11px] text-rose-400 hover:underline"
                          >
                            Gỡ nhạc
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={uploadingBgm}
                            onClick={() => bgmInputRef.current?.click()}
                            className="text-[11px] text-indigo-400 hover:underline"
                          >
                            + Chọn file MP3
                          </button>
                        )}
                      </div>
                      <input
                        type="range"
                        min="0"
                        max="0.6"
                        step="0.02"
                        value={config.bgmVolume ?? 0.15}
                        onChange={(e) => updateConfigField('bgmVolume', Number(e.target.value))}
                        className="w-full accent-indigo-500"
                      />
                      {project.bgmName && (
                        <p className="text-[11px] text-emerald-400 truncate">♪ {project.bgmName}</p>
                      )}
                    </div>
                  </div>
                )}

                {editorToolTab === 'subtitles' && (
                  <div className="space-y-3 text-xs">
                    {/* Top Row: Burn-in toggle + Bold toggle + Quick Style Presets */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-800/80">
                      <div className="flex flex-wrap items-center gap-4">
                        <label className="flex items-center gap-2 text-slate-200 cursor-pointer font-medium">
                          <input
                            type="checkbox"
                            checked={Boolean(config.burnSubtitles)}
                            onChange={(e) => updateConfigField('burnSubtitles', e.target.checked)}
                            className="rounded border-slate-700 bg-slate-950 text-indigo-500"
                          />
                          Gắn phụ đề cứng lên video (Burn-in MP4)
                        </label>
                        <label className="flex items-center gap-1.5 text-slate-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={config.subtitleBold !== false}
                            onChange={(e) => updateConfigField('subtitleBold', e.target.checked)}
                            className="rounded border-slate-700 bg-slate-950 text-indigo-500"
                          />
                          Chữ in đậm
                        </label>
                      </div>

                      <div className="flex flex-wrap items-center gap-1">
                        {SUBTITLE_STYLE_PRESETS.map((pr) => (
                          <button
                            key={pr.id}
                            type="button"
                            onClick={() =>
                              updateConfigPatch(
                                { ...pr.patch, burnSubtitles: true },
                                `Mẫu phụ đề: ${pr.label}`
                              )
                            }
                            className="px-2 py-1 rounded-md bg-slate-950 hover:bg-slate-800 border border-slate-800 hover:border-indigo-500/50 text-[11px] text-slate-300 transition"
                          >
                            {pr.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* 3-Column Customizer: Text & Outline | Background & Opacity | Size & Position */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                      {/* Column 1: Text Color & Text Stroke/Outline */}
                      <div className="bg-slate-950/60 border border-slate-800/80 rounded-xl p-2.5 space-y-2.5">
                        <div>
                          <div className="flex items-center justify-between text-slate-400 mb-1">
                            <span>Màu chữ</span>
                            <span className="font-mono text-[11px] text-slate-300">
                              {config.subtitleTextColor || '#ffffff'}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {SUBTITLE_TEXT_SWATCHES.map((hex) => (
                              <button
                                key={hex}
                                type="button"
                                onClick={() => updateConfigField('subtitleTextColor', hex)}
                                style={{ backgroundColor: hex }}
                                className={`w-5 h-5 rounded-full border transition ${
                                  (config.subtitleTextColor || '#ffffff').toLowerCase() === hex
                                    ? 'border-white scale-110 ring-2 ring-indigo-500'
                                    : 'border-slate-700'
                                }`}
                              />
                            ))}
                            <label
                              title="Chọn màu chữ tùy ý"
                              className="w-5 h-5 rounded-full border border-dashed border-slate-500 flex items-center justify-center cursor-pointer bg-slate-900 text-[10px] text-slate-300"
                            >
                              +
                              <input
                                type="color"
                                value={config.subtitleTextColor || '#ffffff'}
                                onChange={(e) => updateConfigField('subtitleTextColor', e.target.value)}
                                className="sr-only"
                              />
                            </label>
                          </div>
                        </div>

                        <div>
                          <div className="flex items-center justify-between text-slate-400 mb-1">
                            <span className="flex items-center gap-1.5">
                              Viền chữ
                              <input
                                type="color"
                                title="Đổi màu viền chữ"
                                value={config.subtitleOutlineColor || '#000000'}
                                onChange={(e) =>
                                  updateConfigField('subtitleOutlineColor', e.target.value)
                                }
                                className="w-3.5 h-3.5 rounded cursor-pointer bg-transparent border-0 p-0"
                              />
                            </span>
                            <span className="font-mono text-indigo-300">
                              {config.subtitleOutlineWidth ?? 2}px
                            </span>
                          </div>
                          <input
                            type="range"
                            min="0"
                            max="6"
                            step="1"
                            value={config.subtitleOutlineWidth ?? 2}
                            onChange={(e) =>
                              updateConfigField('subtitleOutlineWidth', Number(e.target.value))
                            }
                            className="w-full accent-indigo-500"
                          />
                        </div>
                      </div>

                      {/* Column 2: Background Color & Background Opacity */}
                      <div className="bg-slate-950/60 border border-slate-800/80 rounded-xl p-2.5 space-y-2.5">
                        <div>
                          <div className="flex items-center justify-between text-slate-400 mb-1">
                            <span>Màu nền (Background)</span>
                            <span className="font-mono text-[11px] text-slate-300">
                              {config.subtitleBgColor || '#000000'}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {SUBTITLE_BG_SWATCHES.map((hex) => (
                              <button
                                key={hex}
                                type="button"
                                onClick={() => updateConfigField('subtitleBgColor', hex)}
                                style={{ backgroundColor: hex }}
                                className={`w-5 h-5 rounded-full border transition ${
                                  (config.subtitleBgColor || '#000000').toLowerCase() === hex
                                    ? 'border-white scale-110 ring-2 ring-indigo-500'
                                    : 'border-slate-700'
                                }`}
                              />
                            ))}
                            <label
                              title="Chọn màu nền tùy ý"
                              className="w-5 h-5 rounded-full border border-dashed border-slate-500 flex items-center justify-center cursor-pointer bg-slate-900 text-[10px] text-slate-300"
                            >
                              +
                              <input
                                type="color"
                                value={config.subtitleBgColor || '#000000'}
                                onChange={(e) => updateConfigField('subtitleBgColor', e.target.value)}
                                className="sr-only"
                              />
                            </label>
                          </div>
                        </div>

                        <div>
                          <div className="flex items-center justify-between text-slate-400 mb-1">
                            <span>Độ mờ nền</span>
                            <span className="font-mono text-indigo-300">
                              {Math.round(Number(config.subtitleBgOpacity ?? 0.75) * 100)}%
                            </span>
                          </div>
                          <input
                            type="range"
                            min="0"
                            max="1"
                            step="0.05"
                            value={config.subtitleBgOpacity ?? 0.75}
                            onChange={(e) =>
                              updateConfigField('subtitleBgOpacity', Number(e.target.value))
                            }
                            className="w-full accent-indigo-500"
                          />
                        </div>
                      </div>

                      {/* Column 3: Font Size, Position & Vertical Margin */}
                      <div className="bg-slate-950/60 border border-slate-800/80 rounded-xl p-2.5 space-y-2">
                        <div>
                          <div className="flex items-center justify-between text-slate-400 mb-0.5">
                            <span>Cỡ chữ</span>
                            <span className="font-mono text-indigo-300">
                              {resolveSubFontSize1080(config)}px
                            </span>
                          </div>
                          <input
                            type="range"
                            min="24"
                            max="68"
                            step="2"
                            value={resolveSubFontSize1080(config)}
                            onChange={(e) =>
                              updateConfigField('subtitleFontSize', Number(e.target.value))
                            }
                            className="w-full accent-indigo-500"
                          />
                        </div>

                        <div className="grid grid-cols-2 gap-2 items-end">
                          <div>
                            <label className="block text-slate-400 mb-0.5">Vị trí</label>
                            <select
                              value={config.subtitlePosition || 'bottom'}
                              onChange={(e) => updateConfigField('subtitlePosition', e.target.value)}
                              className="w-full bg-slate-900 border border-slate-800 rounded-lg px-2 py-1 text-white"
                            >
                              <option value="bottom">Phía dưới</option>
                              <option value="middle">Chính giữa</option>
                              <option value="top">Phía trên</option>
                            </select>
                          </div>

                          <div>
                            <div className="flex justify-between text-slate-400 mb-0.5">
                              <span>Lề dọc</span>
                              <span className="font-mono text-indigo-300">
                                {config.subtitleMarginV ?? 52}
                              </span>
                            </div>
                            <input
                              type="range"
                              min="16"
                              max="200"
                              step="4"
                              disabled={config.subtitlePosition === 'middle'}
                              value={config.subtitleMarginV ?? 52}
                              onChange={(e) =>
                                updateConfigField('subtitleMarginV', Number(e.target.value))
                              }
                              className="w-full accent-indigo-500 disabled:opacity-40"
                            />
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
