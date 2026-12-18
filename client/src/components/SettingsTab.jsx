import { useEffect, useState } from 'react';
import {
  Activity,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Cpu,
  KeyRound,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Shield,
  Trash2,
  Zap
} from 'lucide-react';
import { api } from '../api';

function StatusBadge({ liveStatus }) {
  switch (liveStatus) {
    case 'available':
      return (
        <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 font-medium">
          Khả dụng
        </span>
      );
    case 'rate_limited':
      return (
        <span className="text-[11px] px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 font-medium">
          Tạm nghỉ (429/Quota)
        </span>
      );
    case 'unavailable':
    case 'invalid_key':
      return (
        <span className="text-[11px] px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-300 font-medium">
          Không khả dụng
        </span>
      );
    case 'disabled':
      return (
        <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-500 font-medium">
          Đã tắt
        </span>
      );
    default:
      return (
        <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 font-medium">
          Sẵn sàng thử
        </span>
      );
  }
}

export default function SettingsTab({ onBootstrapRefresh }) {
  const [settings, setSettings] = useState(null);
  const [loading, setLoading] = useState(true);
  const [keyLabel, setKeyLabel] = useState('');
  const [keysText, setKeysText] = useState('');
  const [probing, setProbing] = useState(false);
  const [probeReport, setProbeReport] = useState(null);

  const [customProvider, setCustomProvider] = useState('gemini');
  const [customModel, setCustomModel] = useState('');
  const [customLabel, setCustomLabel] = useState('');
  const [textModelsInput, setTextModelsInput] = useState('');
  const [accessCodeInput, setAccessCodeInput] = useState('');
  const [toast, setToast] = useState('');
  const [error, setError] = useState('');

  async function loadSettings() {
    setLoading(true);
    try {
      const data = await api.getSettings();
      setSettings(data);
      setTextModelsInput((data.textModels || []).join(', '));
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadSettings();
  }, []);

  function notify(msg) {
    setToast(msg);
    setTimeout(() => setToast(''), 4000);
  }

  async function handleAddKeys(e) {
    e.preventDefault();
    setError('');
    try {
      const res = await api.addApiKeys({ label: keyLabel, keysText });
      setKeyLabel('');
      setKeysText('');
      notify(`Đã thêm ${res.added} Google API Key mới.`);
      await loadSettings();
      onBootstrapRefresh?.();
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleToggleKey(k) {
    await api.patchApiKey(k.id, { enabled: !k.enabled });
    await loadSettings();
    onBootstrapRefresh?.();
  }

  async function handleDeleteKey(id) {
    if (!confirm('Xóa API Key này khỏi hệ thống?')) return;
    await api.deleteApiKey(id);
    await loadSettings();
    onBootstrapRefresh?.();
  }

  async function handleProbe() {
    setError('');
    setProbing(true);
    try {
      const res = await api.probeKeys();
      setProbeReport(res);
      notify(
        res.newlyAddedModels?.length
          ? `Đã dò xong và tự động bổ sung ${res.newlyAddedModels.length} model mới!`
          : 'Đã kiểm tra và cập nhật trạng thái các model khả dụng.'
      );
      await loadSettings();
      onBootstrapRefresh?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setProbing(false);
    }
  }

  async function saveModels(updatedList, strategy = settings.routingStrategy) {
    const res = await api.updateModels({
      ttsModels: updatedList,
      routingStrategy: strategy
    });
    setSettings((prev) => ({
      ...prev,
      ttsModels: res.ttsModels,
      routingStrategy: res.routingStrategy
    }));
    onBootstrapRefresh?.();
  }

  function moveModel(idx, dir) {
    const list = [...settings.ttsModels];
    const target = idx + dir;
    if (target < 0 || target >= list.length) return;
    [list[idx], list[target]] = [list[target], list[idx]];
    saveModels(list);
  }

  function toggleModel(idx) {
    const list = settings.ttsModels.map((m, i) =>
      i === idx ? { ...m, enabled: m.enabled === false } : m
    );
    saveModels(list);
  }

  async function handleAddCustomModel(e) {
    e.preventDefault();
    if (!customModel.trim()) return;
    await api.updateModels({
      addCustomModel: {
        provider: customProvider,
        model: customModel.trim(),
        label: customLabel.trim() || customModel.trim()
      }
    });
    setCustomModel('');
    setCustomLabel('');
    notify('Đã thêm model vào đầu chuỗi ưu tiên.');
    await loadSettings();
    onBootstrapRefresh?.();
  }

  async function handleSaveTextModels() {
    const list = textModelsInput
      .split(/[\n,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    await api.updateModels({ textModels: list });
    notify('Đã cập nhật chuỗi model chuẩn hóa văn bản.');
    await loadSettings();
  }

  async function handleResetModels() {
    await api.resetModels();
    notify('Đã khôi phục thứ tự model mặc định.');
    await loadSettings();
    onBootstrapRefresh?.();
  }

  async function handleClearCooldowns() {
    await api.clearCooldowns();
    notify('Đã xóa toàn bộ trạng thái tạm ngưng (cooldown) của các model.');
    await loadSettings();
    onBootstrapRefresh?.();
  }

  async function handleClearCache() {
    const res = await api.clearCache();
    notify(`Đã xóa ${res.cleared} file âm thanh trong cache.`);
    await loadSettings();
  }

  async function handleSaveAccessCode(clear = false) {
    await api.updateAccessCode(clear ? '' : accessCodeInput);
    setAccessCodeInput('');
    notify(clear ? 'Đã tắt yêu cầu mã truy cập nội bộ.' : 'Đã cập nhật mã truy cập nội bộ.');
    await loadSettings();
  }

  if (loading || !settings) {
    return (
      <div className="flex items-center justify-center py-16 text-slate-400 gap-2 text-sm">
        <Loader2 className="w-5 h-5 animate-spin" />
        Đang tải cấu hình...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {toast && (
        <div className="bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs rounded-xl px-4 py-2.5 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          {toast}
        </div>
      )}
      {error && (
        <div className="bg-rose-500/15 border border-rose-500/30 text-rose-300 text-xs rounded-xl px-4 py-2.5">
          {error}
        </div>
      )}

      {/* 1. Google API Keys Pool */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-indigo-500/15 text-indigo-400 flex items-center justify-center shrink-0">
              <KeyRound className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-white">
                Kho Google API Key (Xoay vòng & Bảo mật Server)
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Hỗ trợ cả <strong>Gemini API Key (AI Studio)</strong> và <strong>Google Cloud API Key (đã bật Cloud Text-to-Speech API)</strong>. Có thể thêm nhiều key để tự động xoay vòng khi key chính hết quota.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={probing || settings.apiKeys.length === 0}
            onClick={handleProbe}
            className="shrink-0 inline-flex items-center gap-2 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-semibold px-4 py-2.5 rounded-xl transition"
          >
            {probing ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Zap className="w-4 h-4" />
            )}
            Kiểm tra & Dò Model khả dụng
          </button>
        </div>

        <form onSubmit={handleAddKeys} className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="md:col-span-3">
            <input
              type="text"
              value={keyLabel}
              onChange={(e) => setKeyLabel(e.target.value)}
              placeholder="Nhãn gợi nhớ (vd: Key Team Video)"
              className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
            />
          </div>
          <div className="md:col-span-7">
            <input
              type="password"
              required
              value={keysText}
              onChange={(e) => setKeysText(e.target.value)}
              placeholder="Dán 1 hoặc nhiều Google API Key (phân cách bằng dấu phẩy)"
              className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
            />
          </div>
          <div className="md:col-span-2">
            <button
              type="submit"
              className="w-full inline-flex items-center justify-center gap-1.5 bg-slate-800 hover:bg-slate-700 text-white text-xs font-medium py-2 px-3 rounded-lg transition"
            >
              <Plus className="w-3.5 h-3.5" />
              Thêm Key
            </button>
          </div>
        </form>

        {settings.apiKeys.length > 0 && (
          <div className="divide-y divide-slate-800 border border-slate-800 rounded-xl overflow-hidden">
            {settings.apiKeys.map((k) => (
              <div
                key={k.id}
                className="bg-slate-950/60 px-4 py-2.5 flex items-center justify-between gap-3 text-xs"
              >
                <div className="flex items-center gap-3">
                  <input
                    type="checkbox"
                    checked={k.enabled}
                    onChange={() => handleToggleKey(k)}
                    className="rounded border-slate-700 bg-slate-900 text-indigo-500 cursor-pointer"
                  />
                  <div>
                    <span className="font-medium text-white">{k.label}</span>
                    <span className="ml-2 font-mono text-slate-400">{k.maskedKey}</span>
                    {k.source === 'env' && (
                      <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-400">
                        .env
                      </span>
                    )}
                  </div>
                </div>
                <button
                  onClick={() => handleDeleteKey(k.id)}
                  className="p-1.5 rounded-lg hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 transition"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Probe Result Details */}
        {probeReport && (
          <div className="bg-slate-950 border border-indigo-500/30 rounded-xl p-4 space-y-2 text-xs">
            <div className="font-semibold text-indigo-300">Kết quả dò API Key trực tiếp:</div>
            {probeReport.keyReports.map((r) => (
              <div key={r.id} className="border-t border-slate-800 pt-2 space-y-1">
                <div className="font-medium text-white">{r.label}</div>
                <div className="text-slate-300">
                  • Gemini API:{' '}
                  {r.geminiApi.ok ? (
                    <span className="text-emerald-400">
                      OK ({r.geminiApi.ttsModels.length} model TTS, {r.geminiApi.textModels.length} model Text)
                    </span>
                  ) : (
                    <span className="text-amber-400">{r.geminiApi.error}</span>
                  )}
                </div>
                <div className="text-slate-300">
                  • Cloud TTS API:{' '}
                  {r.cloudTtsApi.ok ? (
                    <span className="text-emerald-400">
                      OK ({r.cloudTtsApi.voicesCount} giọng vi-VN: {r.cloudTtsApi.tiers.join(', ')})
                    </span>
                  ) : (
                    <span className="text-slate-400">{r.cloudTtsApi.error}</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 2. Multi-Model Fallback Chain */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/15 text-emerald-400 flex items-center justify-center shrink-0">
              <Cpu className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-white">
                Chuỗi Kết Hợp & Chuyển Đổi Model Tự Động (Fallback Chain)
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Khi tạo giọng đọc, hệ thống thử từ trên xuống dưới. Nếu model bị lỗi 404, hết quota (429) hoặc key chưa bật dịch vụ, hệ thống tự động chuyển ngay sang model kế tiếp.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleClearCooldowns}
              className="inline-flex items-center gap-1.5 text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 px-3 py-1.5 rounded-lg transition"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Xóa Cooldown
            </button>
            <button
              type="button"
              onClick={handleResetModels}
              className="inline-flex items-center gap-1.5 text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 px-3 py-1.5 rounded-lg transition"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Mặc định
            </button>
          </div>
        </div>

        <div className="space-y-2">
          {settings.ttsModels.map((m, idx) => (
            <div
              key={m.id}
              className={`border rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition ${
                m.enabled === false
                  ? 'bg-slate-950/30 border-slate-800/60 opacity-60'
                  : 'bg-slate-950/80 border-slate-800'
              }`}
            >
              <div className="flex items-start gap-3">
                <input
                  type="checkbox"
                  checked={m.enabled !== false}
                  onChange={() => toggleModel(idx)}
                  className="mt-1 rounded border-slate-700 bg-slate-900 text-indigo-500 cursor-pointer"
                />
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-mono text-slate-500">#{idx + 1}</span>
                    <span className="text-sm font-semibold text-white">{m.label}</span>
                    <span
                      className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${
                        m.provider === 'gemini'
                          ? 'bg-indigo-500/15 text-indigo-300'
                          : m.provider === 'edge'
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : 'bg-cyan-500/15 text-cyan-300'
                      }`}
                    >
                      {m.provider === 'gemini'
                        ? 'Gemini TTS'
                        : m.provider === 'edge'
                          ? 'Edge Neural (Free)'
                          : 'Cloud TTS'}
                    </span>
                    <StatusBadge liveStatus={m.liveStatus} />
                  </div>
                  <p className="text-xs text-slate-400">
                    <span className="font-mono text-slate-500">{m.model}</span> — {m.detail || m.notes}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  disabled={idx === 0}
                  onClick={() => moveModel(idx, -1)}
                  className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-30 text-slate-300"
                  title="Ưu tiên cao hơn"
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={idx === settings.ttsModels.length - 1}
                  onClick={() => moveModel(idx, 1)}
                  className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-30 text-slate-300"
                  title="Ưu tiên thấp hơn"
                >
                  <ArrowDown className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>

        {/* Add Custom Model */}
        <form
          onSubmit={handleAddCustomModel}
          className="grid grid-cols-1 md:grid-cols-12 gap-2.5 pt-2 border-t border-slate-800"
        >
          <div className="md:col-span-2">
            <select
              value={customProvider}
              onChange={(e) => setCustomProvider(e.target.value)}
              className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-2 text-xs text-white"
            >
              <option value="gemini">Gemini TTS</option>
              <option value="cloud">Cloud TTS Tier</option>
            </select>
          </div>
          <div className="md:col-span-4">
            <input
              type="text"
              value={customModel}
              onChange={(e) => setCustomModel(e.target.value)}
              placeholder="ID model mới (vd: gemini-4.0-flash-tts)"
              className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-white"
            />
          </div>
          <div className="md:col-span-4">
            <input
              type="text"
              value={customLabel}
              onChange={(e) => setCustomLabel(e.target.value)}
              placeholder="Tên hiển thị (tùy chọn)"
              className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-white"
            />
          </div>
          <div className="md:col-span-2">
            <button
              type="submit"
              className="w-full bg-slate-800 hover:bg-slate-700 text-white text-xs font-medium py-2 px-3 rounded-lg transition"
            >
              + Thêm Model
            </button>
          </div>
        </form>
      </div>

      {/* 3. Text Normalizer Chain, Internal Access & Maintenance */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
          <h3 className="text-sm font-semibold text-white">
            Chuỗi Model Chuẩn Hóa Văn Bản (Fallback)
          </h3>
          <p className="text-xs text-slate-400">
            Thứ tự các model Gemini dùng để chuẩn hóa số/ngày/từ viết tắt trước khi đọc (nếu hết quota sẽ tự lùi về bộ quy tắc tiếng Việt offline).
          </p>
          <textarea
            rows={3}
            value={textModelsInput}
            onChange={(e) => setTextModelsInput(e.target.value)}
            className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2.5 text-xs font-mono text-slate-200"
          />
          <button
            type="button"
            onClick={handleSaveTextModels}
            className="bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium px-4 py-2 rounded-lg transition"
          >
            Lưu danh sách Text Model
          </button>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <Shield className="w-4 h-4 text-indigo-400" />
              Bảo Mật Nội Bộ & Bộ Nhớ Cache
            </h3>
            <span
              className={`text-[11px] px-2 py-0.5 rounded-full ${
                settings.teamAccessEnabled
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : 'bg-slate-800 text-slate-400'
              }`}
            >
              {settings.teamAccessEnabled ? 'Đang bật mã truy cập' : 'Đang mở không cần mã'}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <input
              type="password"
              value={accessCodeInput}
              onChange={(e) => setAccessCodeInput(e.target.value)}
              placeholder="Đặt mã PIN truy cập cho team..."
              className="flex-1 bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-white"
            />
            <button
              type="button"
              onClick={() => handleSaveAccessCode(false)}
              disabled={!accessCodeInput.trim()}
              className="bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-white text-xs px-3 py-2 rounded-lg"
            >
              Đặt mã
            </button>
            {settings.teamAccessEnabled && (
              <button
                type="button"
                onClick={() => handleSaveAccessCode(true)}
                className="bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 text-xs px-3 py-2 rounded-lg"
              >
                Tắt mã
              </button>
            )}
          </div>

          <div className="flex items-center justify-between border-t border-slate-800 pt-3 text-xs text-slate-400">
            <span>
              Đang lưu <strong>{settings.stats?.cacheCount || 0}</strong> đoạn audio trong cache &{' '}
              <strong>{settings.stats?.jobsCount || 0}</strong> bản ghi lịch sử.
            </span>
            <button
              type="button"
              onClick={handleClearCache}
              className="text-amber-400 hover:text-amber-300 font-medium"
            >
              Dọn Cache Audio
            </button>
          </div>
        </div>
      </div>

      {/* 4. Live Router Fallback Logs */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-white flex items-center gap-2">
            <Activity className="w-4 h-4 text-indigo-400" />
            Nhật Ký Điều Phối & Chuyển Đổi Model Gần Đây
          </h3>
          <button
            type="button"
            onClick={loadSettings}
            className="text-xs text-slate-400 hover:text-white flex items-center gap-1"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Làm mới
          </button>
        </div>

        <div className="max-h-64 overflow-y-auto border border-slate-800 rounded-xl">
          <table className="w-full text-left text-xs font-mono">
            <thead className="bg-slate-950 text-slate-400 sticky top-0">
              <tr>
                <th className="px-3 py-2">Thời gian</th>
                <th className="px-3 py-2">Loại</th>
                <th className="px-3 py-2">Key</th>
                <th className="px-3 py-2">Model</th>
                <th className="px-3 py-2">Trạng thái</th>
                <th className="px-3 py-2">Chi tiết</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80">
              {(settings.routerLogs || []).length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-6 text-center text-slate-500">
                    Chưa có nhật ký gọi API nào.
                  </td>
                </tr>
              ) : (
                settings.routerLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-800/30">
                    <td className="px-3 py-2 text-slate-500 whitespace-nowrap">
                      {new Date(log.timestamp).toLocaleTimeString('vi-VN')}
                    </td>
                    <td className="px-3 py-2 text-slate-300">{log.task_type}</td>
                    <td className="px-3 py-2 text-slate-300">{log.key_label}</td>
                    <td className="px-3 py-2 text-indigo-300">{log.model_id}</td>
                    <td className="px-3 py-2">
                      <span
                        className={
                          log.status === 'ok'
                            ? 'text-emerald-400'
                            : log.status === 'rate_limited'
                              ? 'text-amber-400'
                              : 'text-rose-400'
                        }
                      >
                        {log.status} ({log.latency_ms}ms)
                      </span>
                    </td>
                    <td className="px-3 py-2 text-slate-400 max-w-xs truncate" title={log.message}>
                      {log.message}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
