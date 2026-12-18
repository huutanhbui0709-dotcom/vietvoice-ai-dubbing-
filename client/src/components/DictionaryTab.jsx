import { useEffect, useState } from 'react';
import { BookOpen, Plus, Trash2 } from 'lucide-react';
import { api } from '../api';

export default function DictionaryTab() {
  const [entries, setEntries] = useState([]);
  const [term, setTerm] = useState('');
  const [replacement, setReplacement] = useState('');
  const [note, setNote] = useState('');
  const [isRegex, setIsRegex] = useState(false);
  const [error, setError] = useState('');

  async function load() {
    const res = await api.listDictionary();
    setEntries(res.entries || []);
  }

  useEffect(() => {
    load();
  }, []);

  async function handleAdd(e) {
    e.preventDefault();
    setError('');
    try {
      const res = await api.addDictionary({ term, replacement, note, is_regex: isRegex });
      setEntries((prev) => [...prev, res.entry]);
      setTerm('');
      setReplacement('');
      setNote('');
      setIsRegex(false);
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleToggle(entry) {
    const res = await api.updateDictionary(entry.id, { enabled: !entry.enabled });
    setEntries((prev) => prev.map((item) => (item.id === entry.id ? res.entry : item)));
  }

  async function handleDelete(id) {
    await api.deleteDictionary(id);
    setEntries((prev) => prev.filter((item) => item.id !== id));
  }

  return (
    <div className="space-y-6">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl bg-indigo-500/15 text-indigo-400 flex items-center justify-center shrink-0">
            <BookOpen className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-white">Từ Điển Phát Âm Nội Bộ</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Giúp AI đọc chuẩn các từ viết tắt, tên thương hiệu hoặc thuật ngữ tiếng Anh xen kẽ trong kịch bản tiếng Việt (ví dụ: <code className="text-indigo-300">AI → ây ai</code>, <code className="text-indigo-300">KPI → cây pi ai</code>).
            </p>
          </div>
        </div>

        <form onSubmit={handleAdd} className="grid grid-cols-1 md:grid-cols-12 gap-3 pt-2">
          <div className="md:col-span-3">
            <input
              type="text"
              required
              value={term}
              onChange={(e) => setTerm(e.target.value)}
              placeholder="Từ gốc (vd: ChatGPT)"
              className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
            />
          </div>
          <div className="md:col-span-4">
            <input
              type="text"
              required
              value={replacement}
              onChange={(e) => setReplacement(e.target.value)}
              placeholder="Cách đọc tiếng Việt (vd: chát gi pi ti)"
              className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
            />
          </div>
          <div className="md:col-span-3">
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Ghi chú (tùy chọn)"
              className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
            />
          </div>
          <div className="md:col-span-2 flex items-center gap-2">
            <label className="flex items-center gap-1.5 text-xs text-slate-400 cursor-pointer shrink-0">
              <input
                type="checkbox"
                checked={isRegex}
                onChange={(e) => setIsRegex(e.target.checked)}
                className="rounded border-slate-700 bg-slate-950 text-indigo-500"
              />
              Regex
            </label>
            <button
              type="submit"
              className="flex-1 inline-flex items-center justify-center gap-1 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium py-2 px-3 rounded-lg transition"
            >
              <Plus className="w-3.5 h-3.5" />
              Thêm
            </button>
          </div>
        </form>

        {error && <p className="text-xs text-rose-400">{error}</p>}
      </div>

      <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-950 text-slate-400 uppercase tracking-wider">
            <tr>
              <th className="px-4 py-3">Kích hoạt</th>
              <th className="px-4 py-3">Từ gốc</th>
              <th className="px-4 py-3">Đọc thành</th>
              <th className="px-4 py-3">Ghi chú</th>
              <th className="px-4 py-3 text-right">Thao tác</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800">
            {entries.map((entry) => (
              <tr key={entry.id} className="hover:bg-slate-800/30">
                <td className="px-4 py-3">
                  <input
                    type="checkbox"
                    checked={Boolean(entry.enabled)}
                    onChange={() => handleToggle(entry)}
                    className="rounded border-slate-700 bg-slate-950 text-indigo-500 cursor-pointer"
                  />
                </td>
                <td className="px-4 py-3 font-mono text-indigo-300">
                  {entry.term}
                  {Boolean(entry.is_regex) && (
                    <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-400">
                      regex
                    </span>
                  )}
                </td>
                <td className="px-4 py-3 text-slate-100">{entry.replacement}</td>
                <td className="px-4 py-3 text-slate-400">{entry.note || '—'}</td>
                <td className="px-4 py-3 text-right">
                  <button
                    onClick={() => handleDelete(entry.id)}
                    className="p-1.5 rounded-lg hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 transition"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
