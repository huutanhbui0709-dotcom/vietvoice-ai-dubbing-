import { useCallback, useEffect, useState } from 'react';
import {
  AudioWaveform,
  BookOpen,
  Clapperboard,
  HelpCircle,
  History,
  KeyRound,
  Loader2,
  LogOut,
  Mic,
  User
} from 'lucide-react';
import { api, clearStoredMember } from './api';
import TeamGateModal from './components/TeamGateModal';
import MemberAuthModal from './components/MemberAuthModal';
import VideoGuideModal from './components/VideoGuideModal';
import StudioTab from './components/StudioTab';
import VideoStudioTab from './components/VideoStudioTab';
import HistoryTab from './components/HistoryTab';
import DictionaryTab from './components/DictionaryTab';
import SettingsTab from './components/SettingsTab';

const TABS = [
  { id: 'studio', label: 'Tạo Giọng Đọc', icon: Mic },
  { id: 'video', label: 'Dựng Video', icon: Clapperboard },
  { id: 'history', label: 'Kho Audio', icon: History },
  { id: 'dictionary', label: 'Từ Điển', icon: BookOpen },
  { id: 'settings', label: 'API Key & Model', icon: KeyRound }
];

export default function App() {
  const [authChecked, setAuthChecked] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [member, setMember] = useState(null);
  const [switchAccountOpen, setSwitchAccountOpen] = useState(false);
  const [activeTab, setActiveTab] = useState('studio');
  const [videoTabMounted, setVideoTabMounted] = useState(false);
  const [bootstrap, setBootstrap] = useState(null);
  const [loadedDraft, setLoadedDraft] = useState(null);
  const [historyRefresh, setHistoryRefresh] = useState(0);
  const [videoGuideOpen, setVideoGuideOpen] = useState(false);

  const loadBootstrap = useCallback(async () => {
    try {
      const [data, me] = await Promise.all([
        api.bootstrap(),
        api.memberMe().catch(() => ({ member: null }))
      ]);
      setBootstrap(data);
      setMember(me?.member || null);
    } catch (err) {
      if (err.requireAuth) {
        setAuthenticated(false);
      }
    }
  }, []);

  useEffect(() => {
    async function init() {
      try {
        const res = await api.initApp();
        if (!res?.auth?.required || res?.auth?.authenticated) {
          setAuthenticated(true);
          if (res?.bootstrap) setBootstrap(res.bootstrap);
          if (res?.member !== undefined) setMember(res.member);
        } else {
          setAuthenticated(false);
        }
      } catch {
        // Fallback for older servers without /api/init
        try {
          const auth = await api.authStatus();
          if (!auth.required || auth.authenticated) {
            setAuthenticated(true);
            await loadBootstrap();
          } else {
            setAuthenticated(false);
          }
        } catch {
          setAuthenticated(true);
        }
      } finally {
        setAuthChecked(true);
      }
    }
    init();
  }, [loadBootstrap]);

  if (!authChecked) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center text-slate-400 gap-2 text-sm">
        <Loader2 className="w-5 h-5 animate-spin text-indigo-400" />
        Đang khởi động VietVoice Studio...
      </div>
    );
  }

  if (!authenticated) {
    return (
      <TeamGateModal
        onAuthenticated={async () => {
          setAuthenticated(true);
          await loadBootstrap();
        }}
      />
    );
  }

  if (!member) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100">
        <MemberAuthModal
          onLoggedIn={(loggedMember) => {
            setMember(loggedMember);
            setHistoryRefresh((n) => n + 1);
          }}
        />
      </div>
    );
  }

  return (
    <div
      className={`bg-slate-950 text-slate-100 flex flex-col ${
        activeTab === 'video' ? 'min-h-screen xl:h-screen xl:overflow-hidden' : 'min-h-screen'
      }`}
    >
      {/* Top Navbar — unified width & height across all tabs */}
      <header className="border-b border-slate-800/80 bg-slate-950/90 backdrop-blur sticky top-0 z-20 shrink-0">
        <div className="max-w-[1680px] mx-auto px-4 sm:px-6 py-2.5 flex flex-wrap lg:flex-nowrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 shrink-0">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 flex items-center justify-center shadow-lg shadow-indigo-950 shrink-0">
              <AudioWaveform className="w-5 h-5 text-white" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-sm sm:text-base font-bold tracking-tight text-white whitespace-nowrap">
                  VietVoice Studio
                </h1>
                <span className="hidden xl:inline-flex text-[10px] font-medium px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-300 border border-indigo-500/25 whitespace-nowrap">
                  Nội bộ • Multi-Model
                </span>
              </div>
              <p className="text-[11px] text-slate-400 whitespace-nowrap">
                Giọng đọc AI Tiếng Việt • {bootstrap?.enabledKeysCount || 0} API Key đang bật
              </p>
            </div>
          </div>

          <nav className="flex flex-wrap sm:flex-nowrap items-center gap-1 bg-slate-900 p-1 rounded-xl border border-slate-800">
            {TABS.map((t) => {
              const Icon = t.icon;
              const active = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    if (t.id === 'video') setVideoTabMounted(true);
                    setActiveTab(t.id);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition ${
                    active
                      ? 'bg-indigo-600 text-white shadow'
                      : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/70'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  {t.label}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setVideoGuideOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-400/40 text-indigo-200 hover:text-white transition"
              title="Mở hướng dẫn dựng video trực quan theo giao diện"
            >
              <HelpCircle className="w-4 h-4 text-indigo-300 shrink-0" />
              Hướng dẫn
            </button>

            <div className="inline-flex items-center gap-1 bg-slate-900 border border-slate-800 rounded-xl p-1">
              <button
                type="button"
                onClick={() => setSwitchAccountOpen(true)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium text-slate-200 hover:bg-slate-800 transition whitespace-nowrap"
                title="Đổi tài khoản làm việc"
              >
                <User className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span className="max-w-[110px] truncate">{member.displayName}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  clearStoredMember();
                  setMember(null);
                  setLoadedDraft(null);
                }}
                className="p-1.5 rounded-lg text-slate-400 hover:text-rose-300 hover:bg-rose-500/15 transition"
                title="Đăng xuất tài khoản"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main
        className={`flex-1 w-full mx-auto ${
          activeTab === 'video'
            ? 'max-w-[1680px] px-3 sm:px-4 py-2 xl:min-h-0 xl:flex xl:flex-col'
            : 'max-w-7xl px-4 sm:px-6 py-6'
        }`}
      >
        <div className={activeTab === 'studio' ? '' : 'hidden'}>
          <StudioTab
            key={`studio-${member.id}`}
            bootstrap={bootstrap}
            loadedDraft={loadedDraft}
            onClearLoadedDraft={() => setLoadedDraft(null)}
            onGoToSettings={() => setActiveTab('settings')}
            onJobCompleted={() => setHistoryRefresh((n) => n + 1)}
          />
        </div>

        {videoTabMounted && (
          <div
            className={
              activeTab === 'video' ? 'xl:flex-1 xl:min-h-0 xl:flex xl:flex-col' : 'hidden'
            }
          >
            <VideoStudioTab
              key={`video-${member.id}`}
              bootstrap={bootstrap}
              isActive={activeTab === 'video'}
            />
          </div>
        )}

        {activeTab === 'history' && (
          <HistoryTab
            key={`history-${member.id}`}
            refreshSignal={historyRefresh}
            onLoadToStudio={(job) => {
              setLoadedDraft(job);
              setActiveTab('studio');
            }}
          />
        )}

        {activeTab === 'dictionary' && <DictionaryTab />}

        {activeTab === 'settings' && <SettingsTab onBootstrapRefresh={loadBootstrap} />}
      </main>

      {switchAccountOpen && (
        <MemberAuthModal
          currentMember={member}
          dismissible
          onClose={() => setSwitchAccountOpen(false)}
          onLoggedIn={(loggedMember) => {
            setMember(loggedMember);
            setLoadedDraft(null);
            setSwitchAccountOpen(false);
            setHistoryRefresh((n) => n + 1);
          }}
        />
      )}

      <VideoGuideModal open={videoGuideOpen} onClose={() => setVideoGuideOpen(false)} />
    </div>
  );
}
