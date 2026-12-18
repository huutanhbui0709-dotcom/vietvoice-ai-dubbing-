import { useEffect, useRef, useState } from 'react';
import {
  Archive,
  Clock,
  Copy,
  Download,
  Loader2,
  RefreshCw,
  Search,
  Share2,
  Trash2,
  User,
  Users
} from 'lucide-react';
import { api, getWorkspaceId, withAuthCode } from '../api';

function formatDuration(sec) {
  if (!sec || sec <= 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatDate(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString('vi-VN');
  } catch {
    return iso;
  }
}

export default function HistoryTab({ refreshSignal, onLoadToStudio }) {
  const myWorkspaceId = getWorkspaceId();
  const [jobs, setJobs] = useState([]);
  const [search, setSearch] = useState('');
  const [filterScope, setFilterScope] = useState('all');
  const [togglingId, setTogglingId] = useState(null);
  const [loading, setLoading] = useState(true);
  const searchRef = useRef('');

  useEffect(() => {
    searchRef.current = search;
  }, [search]);

  async function fetchJobs(q = search, { silent = false } = {}) {
    if (!silent) setLoading(true);
    try {
      const res = await api.listJobs(q);
      setJobs(res.jobs || []);
    } catch {
      if (!silent) setJobs([]);
    } finally {
      if (!silent) setLoading(false);
    }
  }

  useEffect(() => {
    fetchJobs('');
  }, [refreshSignal]);

  useEffect(() => {
    const es = new EventSource(withAuthCode('/api/jobs/events'));
    es.onmessage = (evt) => {
      try {
        const data = JSON.parse(evt.data);
        if (data?.type === 'list') {
          fetchJobs(searchRef.current, { silent: true });
        }
      } catch {}
    };
    return () => es.close();
  }, []);

  async function handleDelete(id) {
    if (!confirm('Xóa bản ghi và file MP3 này khỏi máy chủ nội bộ?')) return;
    await api.deleteJob(id);
    setJobs((prev) => prev.filter((j) => j.id !== id));
  }

  async function handleToggleShare(job) {
    setTogglingId(job.id);
    try {
      const res = await api.shareJob(job.id, !job.isShared);
      if (res?.job) {
        setJobs((prev) => prev.map((j) => (j.id === job.id ? res.job : j)));
      }
    } finally {
      setTogglingId(null);
    }
  }

  const visibleJobs = jobs.filter((job) => {
    const isMine = job.canManage ?? (!job.workspaceId || job.workspaceId === myWorkspaceId);
    if (filterScope === 'mine') return isMine;
    if (filterScope === 'shared') return Boolean(job.isShared);
    return true;
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-900 border border-slate-800 rounded-2xl p-4">
        <div>
          <h2 className="text-base font-semibold text-white">Kho Audio & Lịch Sử Nội Bộ</h2>
          <p className="text-xs text-slate-400">
            Mỗi máy giữ kho riêng tư mặc định. Bấm &quot;Chia sẻ chung&quot; trên từng mục để mở cho cả team cùng xem, tải MP3 hoặc nạp lại kịch bản.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg bg-slate-950 border border-slate-800 p-0.5 text-[11px]">
            {[
              { id: 'all', label: 'Tất cả' },
              { id: 'mine', label: 'Của tôi' },
              { id: 'shared', label: 'Chia sẻ chung' }
            ].map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setFilterScope(opt.id)}
                className={`px-2.5 py-1 rounded-md transition ${
                  filterScope === opt.id
                    ? 'bg-indigo-600 text-white font-medium'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <div className="relative">
            <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') fetchJobs(search);
              }}
              placeholder="Tìm tiêu đề, lời bình, người tạo..."
              className="bg-slate-950 border border-slate-800 rounded-lg pl-9 pr-3 py-1.5 text-xs text-white w-56 focus:outline-none focus:border-indigo-500"
            />
          </div>
          <button
            onClick={() => fetchJobs(search)}
            className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 transition"
            title="Làm mới"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-16 text-slate-400 gap-2 text-sm">
          <Loader2 className="w-5 h-5 animate-spin" />
          Đang tải lịch sử...
        </div>
      ) : visibleJobs.length === 0 ? (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-10 text-center text-sm text-slate-500">
          {filterScope === 'shared'
            ? 'Chưa có mục nào được chia sẻ chung.'
            : 'Chưa có file giọng đọc nào được tạo.'}
        </div>
      ) : (
        <div className="space-y-3">
          {visibleJobs.map((job) => {
            const isMine = job.canManage ?? (!job.workspaceId || job.workspaceId === myWorkspaceId);
            return (
            <div
              key={job.id}
              className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3"
            >
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-2">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-semibold text-white">{job.title}</h3>
                    <span
                      className={`text-[11px] px-2 py-0.5 rounded-full font-medium ${
                        job.status === 'completed'
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : job.status === 'failed'
                            ? 'bg-rose-500/15 text-rose-300'
                            : 'bg-indigo-500/15 text-indigo-300'
                      }`}
                    >
                      {job.status === 'completed'
                        ? 'Hoàn tất'
                        : job.status === 'failed'
                          ? 'Thất bại'
                          : `${job.progress}%`}
                    </span>
                    {job.modelUsed && (
                      <span className="text-[11px] font-mono bg-slate-950 border border-slate-800 text-slate-300 px-2 py-0.5 rounded">
                        {job.modelUsed}
                      </span>
                    )}
                    {job.isShared && (
                      <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full font-medium bg-sky-500/15 text-sky-300 border border-sky-500/30">
                        <Users className="w-3 h-3" />
                        {isMine ? 'Đang chia sẻ chung' : 'Được chia sẻ'}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400">
                    <span className="inline-flex items-center gap-1">
                      <User className="w-3.5 h-3.5" />
                      {job.createdBy}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5" />
                      {formatDate(job.createdAt)}
                    </span>
                    <span>• Giọng: {job.voiceId} ({job.speed}x)</span>
                    {job.durationSec > 0 && <span>• Thời lượng: {formatDuration(job.durationSec)}</span>}
                    {job.cacheHits > 0 && (
                      <span className="text-emerald-400">• Cache hit: {job.cacheHits}/{job.totalChunks}</span>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {isMine && (
                    <button
                      type="button"
                      disabled={togglingId === job.id}
                      onClick={() => handleToggleShare(job)}
                      className={`inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border transition ${
                        job.isShared
                          ? 'bg-sky-500/20 hover:bg-sky-500/30 border-sky-500/40 text-sky-200'
                          : 'bg-slate-800/80 hover:bg-slate-700 border-slate-700 text-slate-300'
                      }`}
                      title={job.isShared ? 'Đang mở cho cả team. Nhấn để chuyển về riêng tư.' : 'Chỉ mình bạn thấy. Nhấn để chia sẻ chung cho cả team.'}
                    >
                      <Share2 className="w-3.5 h-3.5" />
                      {job.isShared ? 'Đang chia sẻ' : 'Chia sẻ chung'}
                    </button>
                  )}
                  <button
                    onClick={() => onLoadToStudio(job)}
                    className="inline-flex items-center gap-1.5 text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 px-3 py-1.5 rounded-lg transition"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    Nạp lại kịch bản
                  </button>

                  {job.hasMp3 && (
                    <>
                      <a
                        href={withAuthCode(`/api/jobs/${job.id}/mp3?download=1`)}
                        className="inline-flex items-center gap-1.5 text-xs bg-indigo-600 hover:bg-indigo-500 text-white px-3 py-1.5 rounded-lg font-medium transition"
                      >
                        <Download className="w-3.5 h-3.5" />
                        MP3
                      </a>
                      {job.totalChunks > 1 && (
                        <a
                          href={withAuthCode(`/api/jobs/${job.id}/zip`)}
                          className="inline-flex items-center gap-1.5 text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 px-3 py-1.5 rounded-lg transition"
                        >
                          <Archive className="w-3.5 h-3.5" />
                          ZIP
                        </a>
                      )}
                    </>
                  )}

                  {isMine && (
                    <button
                      onClick={() => handleDelete(job.id)}
                      className="p-1.5 rounded-lg bg-slate-800/60 hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 transition"
                      title="Xóa"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>

              <p className="text-xs text-slate-400 line-clamp-2 bg-slate-950/60 rounded-lg px-3 py-2 border border-slate-800/80">
                {job.normalizedText || job.rawText}
              </p>

              {job.status === 'failed' && job.errorMessage && (
                <p className="text-xs text-rose-400">{job.errorMessage}</p>
              )}

              {job.hasMp3 && (
                <audio
                  controls
                  preload="none"
                  src={withAuthCode(`/api/jobs/${job.id}/mp3`)}
                  className="w-full h-9"
                />
              )}
            </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
