import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  FileAudio,
  FileText,
  Layers,
  Loader2,
  Play,
  Redo2,
  RefreshCw,
  Sliders,
  Sparkles,
  Undo2,
  Upload,
  Volume2,
  Wand2
} from 'lucide-react';
import {
  api,
  getStoredMemberName,
  setStoredMemberName,
  withAuthCode
} from '../api';

function formatDuration(sec) {
  if (!sec || sec <= 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatBytes(bytes) {
  if (!bytes) return '0 KB';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const STUDIO_DRAFT_KEY = 'vietvoice_studio_draft_v1';
const DEFAULT_SAMPLE_TEXT =
  'Xin chào các bạn! Hôm nay ngày 15/12/2026, chúng ta sẽ cùng khám phá giải pháp tạo giọng đọc AI tiếng Việt siêu tự nhiên cho video.\n\nVới cơ chế kết hợp nhiều model Google API và tự động chuyển đổi khi quá tải, team có thể xuất file MP3 chất lượng cao chỉ trong vài giây!';

function readStoredDraft() {
  try {
    const raw = localStorage.getItem(STUDIO_DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export default function StudioTab({
  bootstrap,
  loadedDraft,
  onClearLoadedDraft,
  onGoToSettings,
  onJobCompleted
}) {
  const initialDraft = useMemo(() => readStoredDraft(), []);

  const [title, setTitle] = useState(initialDraft?.title ?? '');
  const [memberName, setMemberName] = useState(getStoredMemberName);
  const [text, setText] = useState(initialDraft?.text ?? DEFAULT_SAMPLE_TEXT);
  const [voiceId, setVoiceId] = useState(initialDraft?.voiceId ?? 'kore');
  const [styleId, setStyleId] = useState(initialDraft?.styleId ?? 'natural');
  const [customDirection, setCustomDirection] = useState(initialDraft?.customDirection ?? '');
  const [routingStrategy, setRoutingStrategy] = useState(
    initialDraft?.routingStrategy ?? bootstrap?.routingStrategy ?? 'auto'
  );
  const [speed, setSpeed] = useState(initialDraft?.speed ?? 1.0);
  const [pauseMs, setPauseMs] = useState(initialDraft?.pauseMs ?? 250);
  const [paragraphPauseMs, setParagraphPauseMs] = useState(initialDraft?.paragraphPauseMs ?? 550);
  const [bitrate, setBitrate] = useState(initialDraft?.bitrate ?? '192k');
  const [normalizeAudio, setNormalizeAudio] = useState(initialDraft?.normalizeAudio ?? true);
  const [skipCache, setSkipCache] = useState(initialDraft?.skipCache ?? false);

  const [isDragging, setIsDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [normalizing, setNormalizing] = useState(false);
  const [normalizeInfo, setNormalizeInfo] = useState(initialDraft?.normalizeInfo ?? null);

  const [showChunks, setShowChunks] = useState(false);
  const [chunks, setChunks] = useState([]);
  const [previewingVoice, setPreviewingVoice] = useState(false);
  const [previewChunkIdx, setPreviewChunkIdx] = useState(null);
  const [previewResult, setPreviewResult] = useState(null);

  const [activeJob, setActiveJob] = useState(null);
  const [showTrace, setShowTrace] = useState(false);
  const [textUndoStack, setTextUndoStack] = useState([]);
  const [textRedoStack, setTextRedoStack] = useState([]);
  const [errorMsg, setErrorMsg] = useState('');

  function pushStudioHistory(label) {
    setTextUndoStack((prev) => [
      ...prev.slice(-19),
      { label, text, title, normalizeInfo }
    ]);
    setTextRedoStack([]);
  }

  function handleStudioUndo() {
    if (textUndoStack.length === 0) return;
    const prev = textUndoStack[textUndoStack.length - 1];
    setTextUndoStack((s) => s.slice(0, -1));
    setTextRedoStack((r) => [...r.slice(-19), { label: prev.label, text, title, normalizeInfo }]);
    setText(prev.text);
    setTitle(prev.title);
    setNormalizeInfo(prev.normalizeInfo);
  }

  function handleStudioRedo() {
    if (textRedoStack.length === 0) return;
    const next = textRedoStack[textRedoStack.length - 1];
    setTextRedoStack((r) => r.slice(0, -1));
    setTextUndoStack((s) => [...s.slice(-19), { label: next.label, text, title, normalizeInfo }]);
    setText(next.text);
    setTitle(next.title);
    setNormalizeInfo(next.normalizeInfo);
  }

  const fileInputRef = useRef(null);
  const eventSourceRef = useRef(null);

  // Sync default routing strategy from bootstrap only when user hasn't saved one yet
  useEffect(() => {
    if (!initialDraft?.routingStrategy && bootstrap?.routingStrategy) {
      setRoutingStrategy(bootstrap.routingStrategy);
    }
  }, [bootstrap?.routingStrategy, initialDraft?.routingStrategy]);

  // Persist Studio draft to localStorage so switching tabs or refreshing never loses work
  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        localStorage.setItem(
          STUDIO_DRAFT_KEY,
          JSON.stringify({
            title,
            text,
            voiceId,
            styleId,
            customDirection,
            routingStrategy,
            speed,
            pauseMs,
            paragraphPauseMs,
            bitrate,
            normalizeAudio,
            skipCache,
            normalizeInfo,
            activeJobId: activeJob?.id || initialDraft?.activeJobId || null
          })
        );
      } catch {
        // Ignore storage quota errors
      }
    }, 200);
    return () => clearTimeout(timer);
  }, [
    title,
    text,
    voiceId,
    styleId,
    customDirection,
    routingStrategy,
    speed,
    pauseMs,
    paragraphPauseMs,
    bitrate,
    normalizeAudio,
    skipCache,
    normalizeInfo,
    activeJob?.id,
    initialDraft?.activeJobId
  ]);

  // Rehydrate last active job if user refreshed the page
  useEffect(() => {
    const savedJobId = initialDraft?.activeJobId;
    if (!savedJobId) return;
    let cancelled = false;

    async function rehydrateJob() {
      try {
        const res = await api.getJob(savedJobId);
        if (cancelled || !res?.job) return;
        setActiveJob(res.job);
        if (res.job.status === 'queued' || res.job.status === 'processing') {
          const streamUrl = withAuthCode(`/api/jobs/${savedJobId}/stream`);
          const es = new EventSource(streamUrl);
          eventSourceRef.current = es;
          es.onmessage = (evt) => {
            try {
              const updated = JSON.parse(evt.data);
              setActiveJob(updated);
              if (updated.status === 'completed' || updated.status === 'failed') {
                es.close();
                if (updated.status === 'completed') onJobCompleted?.();
              }
            } catch {}
          };
          es.onerror = () => es.close();
        }
      } catch {
        // Job may have been deleted; ignore silently
      }
    }

    rehydrateJob();
    return () => {
      cancelled = true;
    };
  }, [initialDraft?.activeJobId]);

  useEffect(() => {
    if (!loadedDraft) return;
    pushStudioHistory('Nạp kịch bản từ lịch sử');
    setTitle(loadedDraft.title || '');
    setText(loadedDraft.normalizedText || loadedDraft.rawText || '');
    if (loadedDraft.voiceId) setVoiceId(loadedDraft.voiceId);
    if (loadedDraft.styleId) setStyleId(loadedDraft.styleId);
    if (loadedDraft.speed) setSpeed(loadedDraft.speed);
    if (loadedDraft.pauseMs !== undefined) setPauseMs(loadedDraft.pauseMs);
    if (loadedDraft.paragraphPauseMs !== undefined) {
      setParagraphPauseMs(loadedDraft.paragraphPauseMs);
    }
    if (loadedDraft.bitrate) setBitrate(loadedDraft.bitrate);
    if (loadedDraft.routingStrategy) setRoutingStrategy(loadedDraft.routingStrategy);
    setNormalizeInfo(null);
    onClearLoadedDraft?.();
  }, [loadedDraft, onClearLoadedDraft]);

  useEffect(() => {
    return () => {
      eventSourceRef.current?.close();
    };
  }, []);

  // Recompute chunks preview lazily when chunk panel is open
  useEffect(() => {
    if (!showChunks) return;
    const timer = setTimeout(async () => {
      if (!text.trim()) {
        setChunks([]);
        return;
      }
      try {
        const res = await api.previewChunks({ text });
        setChunks(res.chunks || []);
      } catch {}
    }, 250);
    return () => clearTimeout(timer);
  }, [text, showChunks]);

  const stats = useMemo(() => {
    const trimmed = text.trim();
    const chars = trimmed.length;
    const words = trimmed ? trimmed.split(/\s+/).length : 0;
    const estSec = words > 0 ? Math.max(1, Math.round((words / 2.5) / speed)) : 0;
    return { chars, words, estSec };
  }, [text, speed]);

  const activeFallbackPreview = useMemo(() => {
    const models = (bootstrap?.models || []).filter((m) => m.enabled !== false);
    if (routingStrategy === 'gemini_first') {
      return [
        ...models.filter((m) => m.provider === 'gemini'),
        ...models.filter((m) => m.provider !== 'gemini')
      ];
    }
    if (routingStrategy === 'cloud_first') {
      return [
        ...models.filter((m) => m.provider === 'cloud'),
        ...models.filter((m) => m.provider !== 'cloud')
      ];
    }
    if (routingStrategy === 'edge_first') {
      return [
        ...models.filter((m) => m.provider === 'edge'),
        ...models.filter((m) => m.provider !== 'edge')
      ];
    }
    return models;
  }, [bootstrap?.models, routingStrategy]);

  async function handleFileUpload(file) {
    if (!file) return;
    setErrorMsg('');
    setUploading(true);
    try {
      const res = await api.uploadTextFile(file);
      pushStudioHistory(`Tải file ${res.filename}`);
      setText(res.text || '');
      if (!title.trim() && res.title) setTitle(res.title);
      setChunks(res.chunks || []);
      setNormalizeInfo({
        usedModel: `Đã nhập từ ${res.filename}`,
        fallbackUsed: false
      });
    } catch (err) {
      setErrorMsg(err.message);
    } finally {
      setUploading(false);
    }
  }

  async function handleNormalize(mode) {
    if (!text.trim()) return;
    setErrorMsg('');
    setNormalizing(true);
    try {
      const res = await api.normalizeText({ text, mode, useDictionary: true });
      pushStudioHistory(mode === 'ai' ? 'Chuẩn hóa bằng AI' : 'Chuẩn hóa nhanh');
      setText(res.normalizedText);
      setChunks(res.chunks || []);
      setNormalizeInfo({
        usedModel: res.usedModel,
        fallbackUsed: res.fallbackUsed,
        warning: res.warning
      });
    } catch (err) {
      setErrorMsg(err.message);
    } finally {
      setNormalizing(false);
    }
  }

  async function handlePreviewAudio(sampleText, chunkIdx = null) {
    setErrorMsg('');
    if (chunkIdx !== null) setPreviewChunkIdx(chunkIdx);
    else setPreviewingVoice(true);

    try {
      const selectedVoice = bootstrap?.voices?.find((v) => v.id === voiceId);
      const fallbackSample = `Xin chào, tôi là ${selectedVoice?.name || 'Minh Anh'}. Đây là giọng đọc tiếng Việt tự nhiên cho video của bạn.`;
      const res = await api.previewVoice({
        text: (sampleText || fallbackSample).slice(0, 500),
        voiceId,
        styleId,
        customDirection,
        speed,
        routingStrategy
      });
      setPreviewResult({
        src: `data:${res.mimeType};base64,${res.audioBase64}`,
        usedModel: res.usedModel,
        usedModelLabel: res.usedModelLabel,
        usedKeyLabel: res.usedKeyLabel,
        attempts: res.attempts || []
      });
    } catch (err) {
      setErrorMsg(err.message);
    } finally {
      setPreviewingVoice(false);
      setPreviewChunkIdx(null);
    }
  }

  async function handleGenerateMp3() {
    if (!text.trim()) {
      setErrorMsg('Vui lòng nhập hoặc tải lên nội dung văn bản cần đọc.');
      return;
    }
    setErrorMsg('');
    eventSourceRef.current?.close();

    try {
      setStoredMemberName(memberName);
      const res = await api.createJob({
        title: title.trim() || undefined,
        createdBy: memberName.trim() || 'Thành viên nội bộ',
        rawText: text,
        normalizedText: text,
        voiceId,
        styleId,
        customDirection,
        speed,
        pauseMs,
        paragraphPauseMs,
        bitrate,
        normalizeAudio,
        routingStrategy,
        skipCache
      });

      const createdJob = res.job;
      setActiveJob(createdJob);
      setShowTrace(false);

      const streamUrl = withAuthCode(`/api/jobs/${createdJob.id}/stream`);
      const es = new EventSource(streamUrl);
      eventSourceRef.current = es;

      es.onmessage = (evt) => {
        try {
          const updated = JSON.parse(evt.data);
          setActiveJob(updated);
          if (updated.status === 'completed' || updated.status === 'failed') {
            es.close();
            if (updated.status === 'completed') {
              onJobCompleted?.();
            }
          }
        } catch {}
      };

      es.onerror = () => {
        es.close();
        // Fallback single poll if SSE drops
        setTimeout(async () => {
          try {
            const latest = await api.getJob(createdJob.id);
            setActiveJob(latest.job);
          } catch {}
        }, 1200);
      };
    } catch (err) {
      setErrorMsg(err.message);
    }
  }

  const noKeysConfigured = (bootstrap?.enabledKeysCount || 0) === 0;
  const voices = bootstrap?.voices || [];
  const styles = bootstrap?.styles || [];
  const isBusy = activeJob && (activeJob.status === 'queued' || activeJob.status === 'processing');

  return (
    <div className="space-y-6">
      {noKeysConfigured && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-amber-500/10 border border-amber-500/30 rounded-xl p-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-medium text-amber-200">
                Chưa có Google API Key nào được kích hoạt
              </p>
              <p className="text-xs text-amber-300/80 mt-0.5">
                Hãy thêm 1 hoặc nhiều Google API Key (Gemini API Studio hoặc Google Cloud TTS) để hệ thống tự động kết hợp và chuyển đổi model khi tạo MP3.
              </p>
            </div>
          </div>
          <button
            onClick={onGoToSettings}
            className="shrink-0 bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs px-4 py-2 rounded-lg transition"
          >
            Thêm API Key ngay
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="bg-rose-500/10 border border-rose-500/30 text-rose-300 text-sm rounded-xl px-4 py-3 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
          <div className="flex-1">{errorMsg}</div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* LEFT: Script Upload, Normalization & Editor */}
        <div className="lg:col-span-7 space-y-4">
          <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-5 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-400 mb-1">
                  Tên dự án / Tiêu đề video
                </label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Ví dụ: Video Review AI Tháng 12"
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm text-white placeholder-slate-600 focus:outline-none focus:border-indigo-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1">
                  Người tạo (Nội bộ)
                </label>
                <input
                  type="text"
                  value={memberName}
                  onChange={(e) => setMemberName(e.target.value)}
                  placeholder="Tên thành viên"
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm text-white placeholder-slate-600 focus:outline-none focus:border-indigo-500"
                />
              </div>
            </div>

            {/* Drag & Drop File Upload */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                const file = e.dataTransfer.files?.[0];
                if (file) handleFileUpload(file);
              }}
              onClick={() => fileInputRef.current?.click()}
              className={`cursor-pointer border-2 border-dashed rounded-xl px-4 py-3.5 transition flex items-center justify-between gap-3 ${
                isDragging
                  ? 'border-indigo-400 bg-indigo-500/10'
                  : 'border-slate-800 hover:border-slate-700 bg-slate-950/60'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".txt,.md,.docx,.srt"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleFileUpload(f);
                  e.target.value = '';
                }}
              />
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-lg bg-indigo-500/15 text-indigo-400 flex items-center justify-center">
                  {uploading ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Upload className="w-4 h-4" />
                  )}
                </div>
                <div>
                  <p className="text-sm font-medium text-slate-200">
                    Kéo thả hoặc chọn file kịch bản (.txt, .docx, .srt, .md)
                  </p>
                  <p className="text-xs text-slate-500">
                    Tự động lọc timestamp nếu tải lên phụ đề .srt, giữ nguyên đoạn xuống dòng
                  </p>
                </div>
              </div>
              <span className="text-xs font-medium px-2.5 py-1 rounded-md bg-slate-800 text-slate-300 shrink-0">
                Chọn file
              </span>
            </div>

            {/* Script Textarea */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-medium text-slate-400 flex items-center gap-1.5">
                  <FileText className="w-3.5 h-3.5" />
                  Nội dung lời bình tiếng Việt
                </label>
                <div className="text-xs text-slate-500 flex items-center gap-3">
                  <span>{stats.chars.toLocaleString('vi-VN')} ký tự</span>
                  <span>•</span>
                  <span>{stats.words.toLocaleString('vi-VN')} từ</span>
                  <span>•</span>
                  <span>Ước tính ~{formatDuration(stats.estSec)}</span>
                </div>
              </div>
              <textarea
                rows={12}
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="Dán hoặc tải lên kịch bản tiếng Việt của bạn tại đây. Xuống 2 dòng để ngắt đoạn sâu hơn..."
                className="w-full bg-slate-950 border border-slate-800 rounded-xl p-3.5 text-sm leading-relaxed text-slate-100 placeholder-slate-600 focus:outline-none focus:border-indigo-500 resize-y"
              />
            </div>

            {/* Preprocessing / Normalization Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={normalizing || !text.trim()}
                  onClick={() => handleNormalize('ai')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-indigo-600/20 hover:bg-indigo-600/30 text-indigo-300 border border-indigo-500/30 disabled:opacity-50 transition"
                >
                  {normalizing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  Chuẩn hóa bằng AI
                </button>

                <button
                  type="button"
                  disabled={normalizing || !text.trim()}
                  onClick={() => handleNormalize('rules')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 disabled:opacity-50 transition"
                >
                  <Wand2 className="w-3.5 h-3.5" />
                  Chuẩn hóa nhanh (Quy tắc + Từ điển)
                </button>

                {textUndoStack.length > 0 && (
                  <button
                    type="button"
                    onClick={handleStudioUndo}
                    title={`Quay lại trước bước: ${textUndoStack[textUndoStack.length - 1].label}`}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-300 transition"
                  >
                    <Undo2 className="w-3.5 h-3.5" />
                    Bước trước ({textUndoStack.length})
                  </button>
                )}

                {textRedoStack.length > 0 && (
                  <button
                    type="button"
                    onClick={handleStudioRedo}
                    title="Làm lại bước vừa hoàn tác"
                    className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-300 transition"
                  >
                    <Redo2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => setShowChunks((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-800/70 hover:bg-slate-800 text-slate-300 transition"
              >
                <Layers className="w-3.5 h-3.5" />
                {showChunks ? 'Ẩn các đoạn chia' : 'Xem các đoạn chia'}
                {showChunks ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>
            </div>

            {normalizeInfo && (
              <div className="text-xs rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-emerald-300 px-3 py-2 flex items-center justify-between gap-2">
                <span>
                  Đã chuẩn hóa văn bản ({normalizeInfo.usedModel})
                  {normalizeInfo.fallbackUsed ? ' — Đã tự động chuyển model dự phòng' : ''}
                </span>
                {normalizeInfo.warning && (
                  <span className="text-amber-300 truncate max-w-xs" title={normalizeInfo.warning}>
                    {normalizeInfo.warning}
                  </span>
                )}
              </div>
            )}

            {/* Chunk Preview Drawer */}
            {showChunks && (
              <div className="border-t border-slate-800 pt-3 space-y-2 max-h-72 overflow-y-auto pr-1">
                <p className="text-xs text-slate-400">
                  Kịch bản được tách tự động thành <strong>{chunks.length} đoạn</strong> theo ranh giới câu & đoạn văn để giữ ngữ điệu tự nhiên và tối ưu cache:
                </p>
                {chunks.map((c, idx) => (
                  <div
                    key={idx}
                    className="bg-slate-950 border border-slate-800 rounded-lg p-2.5 flex items-start justify-between gap-3"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 text-[11px] text-slate-500">
                        <span className="font-mono text-indigo-400">#{idx + 1}</span>
                        <span>{c.text.length} ký tự</span>
                        {c.isParagraphEnd && (
                          <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">
                            Hết đoạn (+{paragraphPauseMs}ms)
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-200 leading-relaxed">{c.text}</p>
                    </div>
                    <button
                      type="button"
                      disabled={previewChunkIdx === idx}
                      onClick={() => handlePreviewAudio(c.text, idx)}
                      title="Nghe thử riêng đoạn này"
                      className="shrink-0 p-1.5 rounded-md bg-slate-800 hover:bg-indigo-600 text-slate-300 hover:text-white transition disabled:opacity-50"
                    >
                      {previewChunkIdx === idx ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Play className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Preview Audio Player Box */}
          {previewResult && (
            <div className="bg-slate-900 border border-indigo-500/30 rounded-2xl p-4 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-medium text-indigo-300">
                  <Volume2 className="w-4 h-4" />
                  <span>Nghe thử thành công</span>
                </div>
                <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-300">
                  {previewResult.usedModel} ({previewResult.usedKeyLabel})
                </span>
              </div>
              <audio controls autoPlay src={previewResult.src} className="w-full h-9" />
              {previewResult.attempts.length > 1 && (
                <p className="text-[11px] text-amber-300">
                  Đã tự động chuyển qua {previewResult.attempts.length - 1} model không khả dụng trước khi thành công.
                </p>
              )}
            </div>
          )}

          {/* Active Synthesis Job & Output Card */}
          {activeJob && (
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    {activeJob.status === 'completed' ? (
                      <CheckCircle2 className="w-5 h-5 text-emerald-400" />
                    ) : activeJob.status === 'failed' ? (
                      <AlertTriangle className="w-5 h-5 text-rose-400" />
                    ) : (
                      <Loader2 className="w-5 h-5 text-indigo-400 animate-spin" />
                    )}
                    <h3 className="text-sm font-semibold text-white">{activeJob.title}</h3>
                  </div>
                  <p className="text-xs text-slate-400 mt-1">
                    {activeJob.status === 'completed'
                      ? `Hoàn tất • ${formatDuration(activeJob.durationSec)} • ${formatBytes(activeJob.fileSizeBytes)}`
                      : activeJob.status === 'failed'
                        ? activeJob.errorMessage || 'Tạo giọng đọc thất bại'
                        : `Đang xử lý đoạn ${activeJob.completedChunks}/${activeJob.totalChunks}...`}
                    {activeJob.cacheHits > 0 && ` • Tái sử dụng ${activeJob.cacheHits} đoạn từ Cache`}
                  </p>
                </div>

                <span
                  className={`text-xs font-mono px-2.5 py-1 rounded-full ${
                    activeJob.status === 'completed'
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : activeJob.status === 'failed'
                        ? 'bg-rose-500/15 text-rose-300'
                        : 'bg-indigo-500/15 text-indigo-300'
                  }`}
                >
                  {activeJob.progress}%
                </span>
              </div>

              {/* Progress Bar */}
              <div className="w-full h-2 bg-slate-950 rounded-full overflow-hidden">
                <div
                  className={`h-full transition-all duration-300 ${
                    activeJob.status === 'failed'
                      ? 'bg-rose-500'
                      : activeJob.status === 'completed'
                        ? 'bg-emerald-500'
                        : 'bg-indigo-500'
                  }`}
                  style={{ width: `${activeJob.progress || 0}%` }}
                />
              </div>

              {activeJob.modelUsed && (
                <div className="text-xs text-slate-400 flex flex-wrap items-center gap-2">
                  <span>Model đã dùng:</span>
                  <span className="font-mono text-slate-200 bg-slate-950 px-2 py-0.5 rounded border border-slate-800">
                    {activeJob.modelUsed}
                  </span>
                </div>
              )}

              {activeJob.status === 'completed' && activeJob.hasMp3 && (
                <div className="space-y-3 pt-1">
                  <audio
                    controls
                    src={withAuthCode(`/api/jobs/${activeJob.id}/mp3`)}
                    className="w-full h-10"
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <a
                      href={withAuthCode(`/api/jobs/${activeJob.id}/mp3?download=1`)}
                      className="inline-flex items-center gap-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold px-4 py-2.5 rounded-lg transition"
                    >
                      <Download className="w-4 h-4" />
                      Tải file MP3 hoàn chỉnh
                    </a>
                    {activeJob.totalChunks > 1 && (
                      <a
                        href={withAuthCode(`/api/jobs/${activeJob.id}/zip`)}
                        className="inline-flex items-center gap-2 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium px-4 py-2.5 rounded-lg transition"
                      >
                        <Archive className="w-4 h-4" />
                        Tải ZIP ({activeJob.totalChunks} đoạn rời)
                      </a>
                    )}
                  </div>
                </div>
              )}

              {activeJob.fallbackTrace?.length > 0 && (
                <div className="border-t border-slate-800 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowTrace((v) => !v)}
                    className="text-xs text-slate-400 hover:text-slate-200 flex items-center gap-1"
                  >
                    {showTrace ? 'Ẩn nhật ký fallback từng đoạn' : 'Xem nhật ký fallback từng đoạn'}
                    {showTrace ? (
                      <ChevronUp className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5" />
                    )}
                  </button>
                  {showTrace && (
                    <div className="mt-2 space-y-1.5 max-h-48 overflow-y-auto text-xs font-mono">
                      {activeJob.fallbackTrace.map((t, idx) => (
                        <div
                          key={idx}
                          className="bg-slate-950 border border-slate-800 rounded-lg p-2 space-y-1"
                        >
                          <div className="flex items-center justify-between text-slate-300">
                            <span>Đoạn #{t.chunkIndex}</span>
                            {t.switchedEntireJob ? (
                              <span className="text-amber-400">
                                Đổi toàn bài khỏi {t.usedModel} (giữ đồng nhất 1 giọng)
                              </span>
                            ) : (
                              <span className="text-emerald-400">
                                {t.fromCache ? `Cache (${t.usedModel})` : `OK: ${t.usedModel} [${t.usedKey}]`}
                              </span>
                            )}
                          </div>
                          {t.switchedEntireJob && t.reason && (
                            <div className="text-[11px] text-rose-400/90 break-words">
                              Lý do: {t.reason}
                            </div>
                          )}
                          {t.attempts?.length > 1 && (
                            <div className="text-[11px] text-amber-400/90">
                              Fallback: {t.attempts.map((a) => `${a.modelId}(${a.status})`).join(' → ')}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* RIGHT: Voice, Style, Audio & Multi-Model Router */}
        <div className="lg:col-span-5 space-y-4">
          <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-5 space-y-5">
            {/* Voice Selector */}
            <div>
              <div className="flex items-center justify-between mb-2.5">
                <label className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  1. Chọn giọng đọc AI
                </label>
                <button
                  type="button"
                  disabled={previewingVoice}
                  onClick={() => handlePreviewAudio(null, null)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-indigo-400 hover:text-indigo-300 disabled:opacity-50"
                >
                  {previewingVoice ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Play className="w-3.5 h-3.5" />
                  )}
                  Nghe thử giọng
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-64 overflow-y-auto pr-1">
                {voices.map((v) => {
                  const selected = v.id === voiceId;
                  return (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => setVoiceId(v.id)}
                      className={`text-left p-2.5 rounded-xl border transition ${
                        selected
                          ? 'bg-indigo-600/15 border-indigo-500 text-white'
                          : 'bg-slate-950/70 border-slate-800 hover:border-slate-700 text-slate-300'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-semibold truncate">{v.name}</span>
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${
                            v.gender === 'FEMALE'
                              ? 'bg-pink-500/15 text-pink-300'
                              : 'bg-sky-500/15 text-sky-300'
                          }`}
                        >
                          {v.gender === 'FEMALE' ? 'Nữ' : 'Nam'}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400 mt-1 line-clamp-2">{v.description}</p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Style Preset */}
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
                2. Phong cách đọc video
              </label>
              <select
                value={styleId}
                onChange={(e) => setStyleId(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-indigo-500"
              >
                {styles.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              <p className="text-[11px] text-slate-500 mt-1">
                {styles.find((s) => s.id === styleId)?.description}
              </p>

              <input
                type="text"
                value={customDirection}
                onChange={(e) => setCustomDirection(e.target.value)}
                placeholder="(Tùy chọn) Ghi chú thêm cho giọng đọc, vd: giọng hào hứng hơn ở câu mở đầu..."
                className="w-full mt-2 bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-white placeholder-slate-600 focus:outline-none focus:border-indigo-500"
              />
            </div>

            {/* Multi-Model Routing Strategy */}
            <div className="bg-slate-950/80 border border-slate-800 rounded-xl p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                  <RefreshCw className="w-3.5 h-3.5 text-indigo-400" />
                  3. Chiến lược Multi-Model Fallback
                </label>
                <button
                  type="button"
                  onClick={onGoToSettings}
                  className="text-[11px] text-indigo-400 hover:underline"
                >
                  Tùy chỉnh chuỗi
                </button>
              </div>
              <select
                value={routingStrategy}
                onChange={(e) => setRoutingStrategy(e.target.value)}
                className="w-full bg-slate-900 border border-slate-800 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
              >
                <option value="edge_first">Ưu tiên Edge Neural TTS (Miễn phí, không cần thẻ/key — Hợp hướng dẫn)</option>
                <option value="auto">Tự động kết hợp theo thứ tự ưu tiên</option>
                <option value="gemini_first">Ưu tiên Gemini TTS trước → Dự phòng Cloud / Edge</option>
                <option value="cloud_first">Ưu tiên Cloud TTS (Chirp3/Neural2) → Dự phòng Gemini / Edge</option>
              </select>
              <div className="flex flex-wrap items-center gap-1 pt-0.5">
                {activeFallbackPreview.slice(0, 4).map((m, idx) => (
                  <span
                    key={m.id}
                    className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-900 border border-slate-800 text-slate-300"
                  >
                    {idx + 1}. {m.model}
                  </span>
                ))}
                {activeFallbackPreview.length > 4 && (
                  <span className="text-[10px] text-slate-500">
                    +{activeFallbackPreview.length - 4} model dự phòng
                  </span>
                )}
              </div>
              <p className="text-[11px] text-emerald-400/90 pt-0.5">
                ✓ Khóa đồng nhất 1 giọng toàn bài: nếu model lỗi giữa chừng sẽ tự chuyển cả bài sang model dự phòng (không trộn giọng).
              </p>
            </div>

            {/* Audio Fine-Tuning */}
            <div className="space-y-3 border-t border-slate-800 pt-4">
              <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-400">
                <Sliders className="w-3.5 h-3.5" />
                4. Tinh chỉnh âm thanh MP3
              </div>

              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="text-slate-300">Tốc độ đọc</span>
                  <span className="font-mono text-indigo-400">{speed.toFixed(2)}x</span>
                </div>
                <input
                  type="range"
                  min="0.75"
                  max="1.45"
                  step="0.05"
                  value={speed}
                  onChange={(e) => setSpeed(Number(e.target.value))}
                  className="w-full accent-indigo-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Nghỉ giữa câu ({pauseMs}ms)
                  </label>
                  <input
                    type="range"
                    min="0"
                    max="800"
                    step="50"
                    value={pauseMs}
                    onChange={(e) => setPauseMs(Number(e.target.value))}
                    className="w-full accent-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Nghỉ xuống đoạn ({paragraphPauseMs}ms)
                  </label>
                  <input
                    type="range"
                    min="100"
                    max="1500"
                    step="50"
                    value={paragraphPauseMs}
                    onChange={(e) => setParagraphPauseMs(Number(e.target.value))}
                    className="w-full accent-indigo-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 items-center">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Chất lượng MP3</label>
                  <select
                    value={bitrate}
                    onChange={(e) => setBitrate(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-white"
                  >
                    <option value="128k">128 kbps (Nhẹ)</option>
                    <option value="192k">192 kbps (Chuẩn video)</option>
                    <option value="320k">320 kbps (Siêu nét)</option>
                  </select>
                </div>

                <div className="space-y-1.5 pt-3">
                  <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={normalizeAudio}
                      onChange={(e) => setNormalizeAudio(e.target.checked)}
                      className="rounded border-slate-700 bg-slate-950 text-indigo-500"
                    />
                    Chuẩn âm lượng -16 LUFS
                  </label>
                  <label className="flex items-center gap-2 text-xs text-slate-400 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={skipCache}
                      onChange={(e) => setSkipCache(e.target.checked)}
                      className="rounded border-slate-700 bg-slate-950 text-indigo-500"
                    />
                    Tạo mới (bỏ qua cache)
                  </label>
                </div>
              </div>
            </div>

            <button
              type="button"
              disabled={isBusy || !text.trim()}
              onClick={handleGenerateMp3}
              className="w-full flex items-center justify-center gap-2 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-semibold py-3 rounded-xl text-sm shadow-lg shadow-indigo-950/50 transition"
            >
              {isBusy ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Đang tạo file MP3...
                </>
              ) : (
                <>
                  <FileAudio className="w-4 h-4" />
                  Xuất File Giọng Đọc (.MP3)
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
