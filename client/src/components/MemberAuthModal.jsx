import { useState } from 'react';
import { KeyRound, LogIn, User, X } from 'lucide-react';
import {
  api,
  getLegacyWorkspaceId,
  getStoredMemberName,
  setStoredMember
} from '../api';

const USERNAME_RE = /^[a-zA-Z0-9._-]{2,32}$/;

export default function MemberAuthModal({
  currentMember = null,
  dismissible = false,
  onClose = () => {},
  onLoggedIn
}) {
  const saved = currentMember?.username || currentMember?.displayName || getStoredMemberName();
  const initialName = USERNAME_RE.test(saved || '') ? String(saved).toLowerCase() : '';
  const [name, setName] = useState(initialName);
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    const trimmedName = name.trim();
    if (!USERNAME_RE.test(trimmedName)) {
      setError('Tài khoản phải viết liền không dấu, không khoảng trắng (chỉ gồm a-z, 0-9, ., _, -).');
      return;
    }
    setLoading(true);
    try {
      const legacyWorkspaceId = currentMember ? '' : getLegacyWorkspaceId();
      const res = await api.memberLogin({
        name: trimmedName,
        pin: pin.trim(),
        legacyWorkspaceId
      });
      setStoredMember(res.member, res.token);
      onLoggedIn(res.member);
    } catch (err) {
      setError(err.message || 'Không thể đăng nhập tài khoản.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/90 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={() => {
        if (dismissible) onClose();
      }}
    >
      <div
        className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-2xl space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-500/20 text-indigo-400 flex items-center justify-center shrink-0">
              <User className="w-5 h-5" />
            </div>
            <h2 className="text-base font-semibold text-white">
              {currentMember ? 'Đổi Tài Khoản' : 'Đăng Nhập Tài Khoản'}
            </h2>
          </div>
          {dismissible && (
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white transition"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              Tài khoản (viết liền không dấu)
            </label>
            <div className="relative">
              <User className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                required
                autoFocus
                minLength={2}
                maxLength={32}
                value={name}
                onChange={(e) => setName(e.target.value.replace(/\s+/g, ''))}
                placeholder="Ví dụ: buitanh, lan01"
                className="w-full bg-slate-950 border border-slate-800 rounded-lg pl-9 pr-3 py-2 text-sm text-white focus:outline-none focus:border-indigo-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              Mã PIN (từ 4 ký tự)
            </label>
            <div className="relative">
              <KeyRound className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="password"
                required
                minLength={4}
                maxLength={32}
                value={pin}
                onChange={(e) => setPin(e.target.value)}
                placeholder="Nhập mã PIN"
                className="w-full bg-slate-950 border border-slate-800 rounded-lg pl-9 pr-3 py-2 text-sm text-white focus:outline-none focus:border-indigo-500"
              />
            </div>
          </div>

          {error && (
            <div className="text-xs text-rose-400 bg-rose-500/10 border border-rose-500/30 rounded-lg px-3 py-2">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full flex items-center justify-center gap-2 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-semibold py-2.5 rounded-xl text-sm transition"
          >
            <LogIn className="w-4 h-4" />
            {loading ? 'Đang đăng nhập...' : currentMember ? 'Chuyển tài khoản' : 'Vào làm việc'}
          </button>
        </form>
      </div>
    </div>
  );
}
