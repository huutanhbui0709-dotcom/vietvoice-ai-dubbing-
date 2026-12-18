import { useEffect, useState } from 'react';
import {
  Captions,
  Clapperboard,
  Download,
  FileText,
  Film,
  FolderArchive,
  HelpCircle,
  Layers,
  Mic,
  MousePointerClick,
  Scissors,
  Shapes,
  Share2,
  SlidersHorizontal,
  Snowflake,
  Sparkles,
  Undo2,
  Upload,
  Volume2,
  X,
  ZoomIn
} from 'lucide-react';

const GUIDE_ZONES = [
  {
    id: 'header',
    num: '1',
    shortLabel: 'Thanh dự án & Chia sẻ',
    title: '① Thanh điều khiển dự án, Bước dựng & Chia sẻ nhóm',
    badgeClass: 'bg-sky-500/20 text-sky-200 border-sky-500/40',
    accentBorder: 'border-sky-400 bg-sky-500/15 ring-2 ring-sky-400/50',
    summary:
      'Quản lý video đang dựng, chia sẻ cho đồng nghiệp cùng sửa trực tiếp (real-time) và tùy biến không gian làm việc.',
    actions: [
      {
        icon: Upload,
        tag: 'Tải Video Mới / Dropdown',
        tagColor: 'bg-indigo-600 text-white',
        desc: 'Tải lên video màn hình/quay sẵn (.mp4, .mov, .webm) hoặc chọn chuyển giữa các dự án đã tạo.'
      },
      {
        icon: Share2,
        tag: 'Chia sẻ team / Đang chia sẻ chung',
        tagColor: 'bg-sky-500/25 text-sky-200 border border-sky-500/40',
        desc: 'Mặc định dự án chỉ riêng bạn thấy. Bấm để mở chung cho cả team cùng vào sửa sticker, lời bình và đồng bộ tức thì giữa các máy (chỉ chủ dự án mới tắt chia sẻ hoặc xóa).'
      },
      {
        icon: Layers,
        tag: 'Sticker & Khoanh / Công cụ dựng / Kịch bản & Đoạn',
        tagColor: 'bg-slate-800 text-slate-200 border border-slate-700',
        desc: 'Bấm để ẩn/hiện từng khu vực cho gọn màn hình; hoặc kéo mép ngăn giữa các cột (và kéo mép dưới Timeline) để nới rộng tùy ý.'
      },
      {
        icon: Undo2,
        tag: 'Hoàn tác (Ctrl + Z) / Làm lại (Ctrl + Y)',
        tagColor: 'bg-slate-800 text-slate-200 border border-slate-700',
        desc: 'Quay lại hoặc tiến tới sau khi lỡ xóa sticker, đổi đoạn kịch bản hay đóng băng.'
      }
    ],
    tips: [
      'Mỗi lần bạn chỉnh trên máy này, đồng nghiệp đang mở chung dự án [Chung] sẽ nhìn thấy cập nhật ngay lập tức mà không cần tải lại trang.',
      'Bấm "Bước trước" để lùi lại giữa 4 bước: Chọn Video → Nhập Kịch Bản → Dựng Timeline & Giọng → Video Thành Phẩm.'
    ]
  },
  {
    id: 'script',
    num: '2',
    shortLabel: 'Kịch bản & Phân đoạn',
    title: '② Cột phải: Nhập kịch bản & Chỉnh từng phân đoạn lời bình',
    badgeClass: 'bg-violet-500/20 text-violet-200 border-violet-500/40',
    accentBorder: 'border-violet-400 bg-violet-500/15 ring-2 ring-violet-400/50',
    summary:
      'Dán kịch bản mọi định dạng (SRT, mốc giờ tự do, bảng hoặc văn bản thường) để AI tự tách thành từng đoạn khớp thời gian video.',
    actions: [
      {
        icon: FileText,
        tag: 'Nhập từ file (.srt/.txt/.docx)',
        tagColor: 'bg-slate-800 text-slate-200 border border-slate-700',
        desc: 'Nạp nhanh file phụ đề SRT hoặc kịch bản Word/Text có sẵn vào khung nhập liệu.'
      },
      {
        icon: Sparkles,
        tag: 'Phân tích bằng AI',
        tagColor: 'bg-indigo-600 text-white',
        desc: 'Tự đọc hiểu mọi kiểu kịch bản, tách từng đoạn đúng mốc giờ Start → End và giữ nguyên toàn bộ nội dung.'
      },
      {
        icon: MousePointerClick,
        tag: 'Danh sách phân đoạn + Theo dõi video',
        tagColor: 'bg-emerald-500/20 text-emerald-200 border border-emerald-500/40',
        desc: 'Bấm vào một đoạn để video nhảy tới đúng vị trí đó; bật "Theo dõi video" để danh sách tự cuộn theo khung hình đang phát. Sửa nội dung, mốc giờ hoặc bấm icon tạo lại giọng riêng 1 đoạn.'
      }
    ],
    tips: [
      'Bạn có thể bấm "+ Thêm đoạn tại đây" ngay dưới khung video để chèn nhanh một câu thuyết minh mới ngay tại vị trí con trỏ đỏ.',
      'Chưa có kịch bản vẫn có thể chèn Sticker & Hình khoanh thoải mái ở cột trái.'
    ]
  },
  {
    id: 'stickers',
    num: '3',
    shortLabel: 'Sticker & Hình khoanh',
    title: '③ Cột trái: Kéo thả Sticker, Hình khoanh, Mũi tên & Chỉnh cỡ chữ',
    badgeClass: 'bg-amber-500/20 text-amber-200 border-amber-500/40',
    accentBorder: 'border-amber-400 bg-amber-500/15 ring-2 ring-amber-400/50',
    summary:
      'Chèn khung khoanh đỏ, vùng tô sáng, khung che mờ thông tin nhạy cảm, mũi tên chỉ dẫn, thẻ chữ và icon bước làm trực tiếp lên video.',
    actions: [
      {
        icon: Shapes,
        tag: 'Kéo vào video hoặc bấm',
        tagColor: 'bg-amber-500/20 text-amber-200 border border-amber-500/40',
        desc: 'Kéo thẳng biểu tượng thả lên vị trí cần đánh dấu trên màn hình video, hoặc bấm trực tiếp để chèn ngay vào giây hiện tại.'
      },
      {
        icon: SlidersHorizontal,
        tag: 'Bảng Tùy chỉnh Sticker đang chọn',
        tagColor: 'bg-slate-800 text-slate-200 border border-slate-700',
        desc: 'Đổi màu chính, màu chữ, nhập chữ hiển thị (hoặc bấm đúp trực tiếp lên sticker trên video), kéo thanh Cỡ chữ sticker (8px–48px), Độ dày viền, Độ mờ nền, góc Xoay.'
      },
      {
        icon: Layers,
        tag: 'Hiện từ (giây) → Ẩn lúc (giây) & Khớp đoạn',
        tagColor: 'bg-indigo-600/80 text-white',
        desc: 'Đặt đúng khoảng thời gian xuất hiện. Bấm nút "Khớp đoạn #..." để khớp khít đúng thời lượng câu thuyết minh đang chọn.'
      }
    ],
    tips: [
      'Kéo 8 ô vuông ở góc/cạnh sticker trực tiếp trên video để thay đổi kích thước lớn nhỏ.',
      'Hết thời gian "Ẩn lúc", sticker sẽ tự biến mất khỏi màn hình cả khi xem trước lẫn lúc xuất MP4.'
    ]
  },
  {
    id: 'preview',
    num: '4',
    shortLabel: 'Xem trước & Phóng to',
    title: '④ Giữa trên: Màn hình Video, Bản dựng vs Thành phẩm & Phóng to',
    badgeClass: 'bg-indigo-500/20 text-indigo-200 border-indigo-500/40',
    accentBorder: 'border-indigo-400 bg-indigo-500/15 ring-2 ring-indigo-400/50',
    summary:
      'Xem trước trực tiếp hiệu ứng Đóng băng, Zoom In/Out, Sticker và Phụ đề tiếng Việt đồng bộ theo thời gian thực.',
    actions: [
      {
        icon: Clapperboard,
        tag: 'Bản Dựng Timeline / Video Thành Phẩm (.MP4)',
        tagColor: 'bg-indigo-600 text-white',
        desc: 'Chuyển nhanh giữa bản dựng đang chỉnh sửa (có tương tác kéo thả sticker) và file MP4 thành phẩm sau khi render.'
      },
      {
        icon: ZoomIn,
        tag: 'Nút Phóng to (Fullscreen Review)',
        tagColor: 'bg-slate-800 text-slate-200 border border-slate-700',
        desc: 'Mở khung xem lớn toàn màn hình mà vẫn giữ nguyên Sticker, hiệu ứng Zoom, Đóng băng và Phụ đề để rà lỗi dễ dàng.'
      }
    ],
    tips: [
      'Nếu đang đặt Trim đầu/cuối, hãy tua tới điểm muốn cắt rồi bấm "[ Đặt Trim Đầu ]" và "[ Đặt Trim Cuối ]" ngay bên dưới video.'
    ]
  },
  {
    id: 'timeline',
    num: '5',
    shortLabel: 'Timeline trực quan',
    title: '⑤ Giữa: Timeline Trực Quan đa track (Phân đoạn • Sticker • Đóng băng • Zoom)',
    badgeClass: 'bg-emerald-500/20 text-emerald-200 border-emerald-500/40',
    accentBorder: 'border-emerald-400 bg-emerald-500/15 ring-2 ring-emerald-400/50',
    summary:
      'Quan sát toàn bộ nhịp điệu video trên một trục thời gian thống nhất, dễ phát hiện đoạn bị tràn giờ hoặc chồng chéo.',
    actions: [
      {
        icon: Mic,
        tag: 'Chấm Xanh / Vàng / Đỏ',
        tagColor: 'bg-emerald-500/20 text-emerald-200 border border-emerald-500/40',
        desc: 'Xanh = giọng đọc vừa khít khung giờ; Vàng = AI tự co tốc độ nhẹ cho khớp; Đỏ = lời quá dài so với khung giờ, nên rút gọn chữ hoặc tăng Đóng băng.'
      },
      {
        icon: Layers,
        tag: 'Nhiều track tách riêng',
        tagColor: 'bg-slate-800 text-slate-200 border border-slate-700',
        desc: 'Các sticker trùng thời gian tự động xếp xuống hàng riêng để dễ nhìn và bấm chọn. Kéo thanh Zoom Timeline (1x–8x) để căn chỉnh chính xác từng 0.1 giây.'
      }
    ],
    tips: [
      'Bấm vào thanh màu trên Timeline để nhảy nhanh tới phân đoạn, sticker, đoạn đóng băng hoặc hiệu ứng zoom tương ứng.'
    ]
  },
  {
    id: 'tools',
    num: '6',
    shortLabel: 'Công cụ Dựng & Đóng băng/Zoom',
    title: '⑥ Giữa dưới: 6 tab Công cụ Dựng (Giọng đọc, Trim, Đóng băng, Zoom, Âm lượng, Phụ đề)',
    badgeClass: 'bg-cyan-500/20 text-cyan-200 border-cyan-500/40',
    accentBorder: 'border-cyan-400 bg-cyan-500/15 ring-2 ring-cyan-400/50',
    summary:
      'Tinh chỉnh âm thanh, tốc độ, kéo dài khung hình giải thích, phóng to vùng thao tác và làm đẹp phụ đề tiếng Việt.',
    actions: [
      {
        icon: Snowflake,
        tag: 'Đóng Băng (Tạo thêm đoạn giải thích)',
        tagColor: 'bg-sky-500/20 text-sky-200 border border-sky-500/40',
        desc: 'Dừng đứng khung hình tại vị trí đang xem trong X giây (vd +3s). Video thành phẩm dài thêm đúng số giây đó và các phân đoạn/sticker phía sau tự động dời theo.'
      },
      {
        icon: ZoomIn,
        tag: 'Zoom In / Out',
        tagColor: 'bg-purple-500/20 text-purple-200 border border-purple-500/40',
        desc: 'Phóng to mượt vào nút bấm hoặc bảng biểu cần hướng dẫn rồi thu nhỏ lại khi kết thúc đoạn (bấm "Chọn tâm trên video" để chấm đúng điểm phóng to).'
      },
      {
        icon: Scissors,
        tag: 'Cắt Trim & Âm lượng / Nhạc nền',
        tagColor: 'bg-slate-800 text-slate-200 border border-slate-700',
        desc: 'Cắt bớt đầu/đuôi video thừa; điều chỉnh âm lượng video gốc, giọng đọc AI và chèn file nhạc nền (.mp3/.wav) tự nhỏ tiếng khi có giọng nói.'
      },
      {
        icon: Captions,
        tag: 'Phụ Đề Tiếng Việt',
        tagColor: 'bg-slate-800 text-slate-200 border border-slate-700',
        desc: 'Bật/tắt phụ đề gắn cứng vào MP4, đổi màu chữ, màu nền, độ mờ nền, cỡ chữ và vị trí hiển thị trực quan.'
      }
    ],
    tips: [
      'Phân biệt nhanh: Cần thêm thời gian nói khi màn hình thao tác quá nhanh → dùng Đóng Băng. Cần nhìn rõ chi tiết nhỏ mà vẫn giữ nguyên nhịp video → dùng Zoom In/Out.'
    ]
  },
  {
    id: 'export',
    num: '7',
    shortLabel: 'Tạo giọng & Xuất MP4/CapCut',
    title: '⑦ Tạo Giọng Đọc Đồng Nhất & Xuất Thành Phẩm (.MP4 / CapCut .ZIP)',
    badgeClass: 'bg-emerald-500/20 text-emerald-200 border-emerald-500/40',
    accentBorder: 'border-emerald-400 bg-emerald-500/15 ring-2 ring-emerald-400/50',
    summary:
      'Chốt giọng đọc AI thống nhất 1 chất giọng xuyên suốt rồi xuất ngay video MP4 hoàn chỉnh hoặc gói dự án CapCut.',
    actions: [
      {
        icon: Mic,
        tag: '1. Tạo & Đồng Bộ Giọng Đọc',
        tagColor: 'bg-indigo-600 text-white',
        desc: 'Hệ thống khóa chặt 1 model/giọng đọc cho tất cả phân đoạn (nếu 1 model lỗi sẽ tự đổi model dự phòng cho cả bài để không bị lẫn giọng), rồi ghép trục thời gian khớp khung.'
      },
      {
        icon: Film,
        tag: '2. Xuất Video Thành Phẩm (.MP4)',
        tagColor: 'bg-emerald-600 text-white',
        desc: 'Render hoàn chỉnh gồm hình video + đóng băng + zoom + toàn bộ sticker + phụ đề tiếng Việt + giọng AI + nhạc nền thành 1 file MP4 tải về dùng ngay.'
      },
      {
        icon: FolderArchive,
        tag: 'Xuất CapCut Draft (.ZIP)',
        tagColor: 'bg-violet-600 text-white',
        desc: 'Đóng gói Video gốc + từng file giọng đọc theo đoạn + Nhạc nền + Phụ đề chữ rời để mở chỉnh tiếp trong CapCut Desktop nếu muốn hậu kỳ nâng cao.'
      },
      {
        icon: Download,
        tag: 'Tải về MP4 / SRT / Voiceover MP3',
        tagColor: 'bg-slate-800 text-slate-200 border border-slate-700',
        desc: 'Sau khi xuất xong, các nút tải từng file thành phần sẽ hiện ngay cạnh bên.'
      }
    ],
    tips: [
      'Luôn chạy nút "1. Tạo & Đồng Bộ Giọng Đọc" trước, nghe thử nhanh trên "Bản Dựng Timeline", ưng ý rồi mới bấm "2. Xuất Video Thành Phẩm (.MP4)".'
    ]
  }
];

const QUICK_FLOW = [
  { step: 'Bước 1', title: 'Tải Video lên', zoneId: 'header', desc: 'Chọn file .mp4/.mov/.webm hoặc mở dự án [Chung] của team' },
  { step: 'Bước 2', title: 'Phân tích Kịch bản', zoneId: 'script', desc: 'Dán kịch bản (SRT/text bất kỳ) → Phân tích bằng AI' },
  { step: 'Bước 3', title: 'Khoanh Sticker • Đóng băng • Giọng', zoneId: 'stickers', desc: 'Kéo thả sticker, chèn đóng băng/zoom, sửa chữ & tạo giọng' },
  { step: 'Bước 4', title: 'Xuất MP4 Thành Phẩm', zoneId: 'export', desc: 'Kiểm tra trên Timeline rồi xuất .MP4 hoặc CapCut .ZIP' }
];

export default function VideoGuideModal({ open, onClose }) {
  const [activeZoneId, setActiveZoneId] = useState('header');

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const activeZone = GUIDE_ZONES.find((z) => z.id === activeZoneId) || GUIDE_ZONES[0];

  const zoneBoxClass = (id, baseColor) => {
    const selected = activeZoneId === id;
    return `rounded-xl border p-2.5 text-left transition cursor-pointer ${
      selected
        ? GUIDE_ZONES.find((z) => z.id === id)?.accentBorder
        : `${baseColor} hover:border-slate-500 hover:bg-slate-800/70`
    }`;
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5"
      onClick={onClose}
    >
      <div
        className="bg-slate-900 border border-slate-700/80 rounded-2xl w-full max-w-6xl max-h-[92vh] flex flex-col shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-3 bg-slate-900/95">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-indigo-500/20 border border-indigo-500/40 text-indigo-300 flex items-center justify-center shrink-0">
              <HelpCircle className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-bold text-white">
                Hướng Dẫn Dựng Video Trực Quan Theo Giao Diện
              </h2>
              <p className="text-xs text-slate-400">
                Bấm trực tiếp vào từng khung trên sơ đồ giao diện mô phỏng bên trái để xem cách dùng từng khu vực.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition"
            title="Đóng hướng dẫn (Esc)"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 4-Step Quick Flow Banner */}
        <div className="px-5 py-3 bg-slate-950/70 border-b border-slate-800 grid grid-cols-2 lg:grid-cols-4 gap-2">
          {QUICK_FLOW.map((item) => {
            const isActive = activeZoneId === item.zoneId;
            return (
              <button
                key={item.step}
                type="button"
                onClick={() => setActiveZoneId(item.zoneId)}
                className={`text-left rounded-xl px-3 py-2 border transition ${
                  isActive
                    ? 'bg-indigo-600/20 border-indigo-400/70'
                    : 'bg-slate-900/80 border-slate-800 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-300">
                    {item.step}
                  </span>
                  <span className="text-[10px] text-slate-500">Bấm xem</span>
                </div>
                <div className="text-xs font-semibold text-white truncate">{item.title}</div>
                <div className="text-[11px] text-slate-400 line-clamp-1">{item.desc}</div>
              </button>
            );
          })}
        </div>

        {/* Body: Interactive Visual Layout Map (Left) + Detailed Visual Explanation (Right) */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* LEFT: Visual Miniature Map of the Studio UI */}
          <div className="lg:col-span-6 space-y-2.5">
            <div className="flex items-center justify-between text-xs text-slate-300 font-medium">
              <span>Sơ đồ giao diện thực tế (bấm vào từng vùng):</span>
              <span className="text-[11px] text-indigo-300">Đang xem vùng #{activeZone.num}</span>
            </div>

            <div className="bg-slate-950 border border-slate-800 rounded-2xl p-3 space-y-2.5 select-none">
              {/* Zone 1: Top Header & Controls */}
              <button
                type="button"
                onClick={() => setActiveZoneId('header')}
                className={`w-full ${zoneBoxClass('header', 'bg-slate-900/90 border-slate-800')}`}
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-white">
                    <span className="w-5 h-5 rounded-full bg-sky-500 text-slate-950 font-bold inline-flex items-center justify-center text-[11px]">
                      1
                    </span>
                    Thanh Dự án &amp; Chia sẻ nhóm
                  </span>
                  <div className="flex items-center gap-1 text-[10px]">
                    <span className="px-1.5 py-0.5 rounded bg-indigo-600 text-white">Tải Video</span>
                    <span className="px-1.5 py-0.5 rounded bg-sky-500/25 text-sky-200 border border-sky-500/40">
                      Chia sẻ team
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">Ẩn/hiện tab</span>
                  </div>
                </div>
              </button>

              {/* Main 3-column Studio Layout Mockup */}
              <div className="grid grid-cols-12 gap-2 items-stretch">
                {/* Zone 3: Left Sticker Sidebar */}
                <button
                  type="button"
                  onClick={() => setActiveZoneId('stickers')}
                  className={`col-span-3 flex flex-col justify-between min-h-[210px] ${zoneBoxClass(
                    'stickers',
                    'bg-slate-900/80 border-slate-800'
                  )}`}
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-1 text-[11px] font-semibold text-amber-300">
                      <span className="w-5 h-5 rounded-full bg-amber-400 text-slate-950 font-bold inline-flex items-center justify-center text-[11px] shrink-0">
                        3
                      </span>
                      <span className="leading-tight">Sticker &amp; Khoanh</span>
                    </div>
                    <div className="grid grid-cols-2 gap-1 pt-1">
                      <div className="h-6 rounded border border-rose-500/70 bg-rose-500/10" />
                      <div className="h-6 rounded border border-sky-400/70 bg-sky-400/10" />
                      <div className="h-6 rounded border border-dashed border-amber-400/70" />
                      <div className="h-6 rounded bg-emerald-500/20 border border-emerald-400/60 flex items-center justify-center text-[9px] text-emerald-200">
                        Mũi tên
                      </div>
                    </div>
                  </div>
                  <div className="mt-2 pt-2 border-t border-slate-800/80 text-[10px] text-slate-400 space-y-0.5">
                    <div>• Màu &amp; Chữ</div>
                    <div>• Cỡ chữ (8-48px)</div>
                    <div>• Hiện từ → Ẩn lúc</div>
                  </div>
                </button>

                {/* Center Column: Zone 4 (Video), Zone 5 (Timeline), Zone 6 (Tools), Zone 7 (Export) */}
                <div className="col-span-6 flex flex-col gap-2">
                  {/* Zone 4: Video Player */}
                  <button
                    type="button"
                    onClick={() => setActiveZoneId('preview')}
                    className={`w-full ${zoneBoxClass('preview', 'bg-slate-900/80 border-slate-800')}`}
                  >
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-indigo-300">
                        <span className="w-5 h-5 rounded-full bg-indigo-500 text-white font-bold inline-flex items-center justify-center text-[11px]">
                          4
                        </span>
                        Khung Video xem trước
                      </span>
                      <span className="text-[9px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">
                        Phóng to
                      </span>
                    </div>
                    <div className="h-16 rounded-lg bg-slate-950 border border-slate-800 flex items-center justify-center relative overflow-hidden">
                      <div className="w-20 h-9 rounded border-2 border-rose-500/80 bg-rose-500/10 flex items-center justify-center text-[9px] text-white font-semibold">
                        Sticker trên hình
                      </div>
                      <span className="absolute bottom-1 px-2 py-0.5 rounded bg-black/75 text-[8px] text-white">
                        Phụ đề tiếng Việt
                      </span>
                    </div>
                  </button>

                  {/* Zone 5: Timeline */}
                  <button
                    type="button"
                    onClick={() => setActiveZoneId('timeline')}
                    className={`w-full ${zoneBoxClass('timeline', 'bg-slate-900/80 border-slate-800')}`}
                  >
                    <div className="flex items-center justify-between mb-1">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-300">
                        <span className="w-5 h-5 rounded-full bg-emerald-500 text-slate-950 font-bold inline-flex items-center justify-center text-[11px]">
                          5
                        </span>
                        Timeline Trực Quan
                      </span>
                      <span className="text-[9px] text-slate-400">Zoom 1x-8x</span>
                    </div>
                    <div className="space-y-1">
                      <div className="flex gap-1">
                        <span className="flex-1 h-3 rounded bg-indigo-500/50 text-[8px] text-white px-1 truncate">
                          #1 Đoạn lời
                        </span>
                        <span className="flex-1 h-3 rounded bg-indigo-500/35 text-[8px] text-white px-1 truncate">
                          #2 Đoạn lời
                        </span>
                      </div>
                      <div className="flex gap-1">
                        <span className="w-1/2 h-2.5 rounded bg-amber-500/40" />
                        <span className="w-1/3 h-2.5 rounded bg-sky-500/50" />
                      </div>
                    </div>
                  </button>

                  {/* Zone 6: Editor Tools */}
                  <button
                    type="button"
                    onClick={() => setActiveZoneId('tools')}
                    className={`w-full ${zoneBoxClass('tools', 'bg-slate-900/80 border-slate-800')}`}
                  >
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-cyan-300 mb-1">
                      <span className="w-5 h-5 rounded-full bg-cyan-400 text-slate-950 font-bold inline-flex items-center justify-center text-[11px]">
                        6
                      </span>
                      Công cụ Dựng &amp; Hiệu ứng
                    </div>
                    <div className="flex flex-wrap gap-1 text-[9px] text-slate-300">
                      <span className="px-1.5 py-0.5 rounded bg-slate-800">Giọng</span>
                      <span className="px-1.5 py-0.5 rounded bg-slate-800">Trim</span>
                      <span className="px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-200">❄ Đóng băng</span>
                      <span className="px-1.5 py-0.5 rounded bg-purple-500/20 text-purple-200">Zoom</span>
                      <span className="px-1.5 py-0.5 rounded bg-slate-800">Phụ đề</span>
                    </div>
                  </button>

                  {/* Zone 7: Render & Export */}
                  <button
                    type="button"
                    onClick={() => setActiveZoneId('export')}
                    className={`w-full ${zoneBoxClass('export', 'bg-slate-900/80 border-slate-800')}`}
                  >
                    <div className="flex items-center justify-between gap-1 flex-wrap">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-300">
                        <span className="w-5 h-5 rounded-full bg-emerald-400 text-slate-950 font-bold inline-flex items-center justify-center text-[11px]">
                          7
                        </span>
                        Tạo giọng &amp; Xuất MP4
                      </span>
                      <div className="flex gap-1 text-[9px]">
                        <span className="px-1.5 py-0.5 rounded bg-indigo-600 text-white">1. Tạo giọng</span>
                        <span className="px-1.5 py-0.5 rounded bg-emerald-600 text-white">2. Xuất MP4</span>
                      </div>
                    </div>
                  </button>
                </div>

                {/* Zone 2: Right Script & Segments */}
                <button
                  type="button"
                  onClick={() => setActiveZoneId('script')}
                  className={`col-span-3 flex flex-col justify-between min-h-[210px] ${zoneBoxClass(
                    'script',
                    'bg-slate-900/80 border-slate-800'
                  )}`}
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-1 text-[11px] font-semibold text-violet-300">
                      <span className="w-5 h-5 rounded-full bg-violet-400 text-slate-950 font-bold inline-flex items-center justify-center text-[11px] shrink-0">
                        2
                      </span>
                      <span className="leading-tight">Kịch bản &amp; Đoạn</span>
                    </div>
                    <div className="h-9 rounded bg-slate-950 border border-slate-800 p-1 text-[9px] text-slate-400">
                      Dán SRT / Text → Phân tích AI
                    </div>
                    <div className="space-y-1 pt-0.5">
                      <div className="p-1 rounded bg-indigo-600/20 border border-indigo-500/40 text-[9px] text-slate-200">
                        #1 00:00 → 00:03
                      </div>
                      <div className="p-1 rounded bg-slate-950 border border-slate-800 text-[9px] text-slate-400">
                        #2 00:03 → 00:07
                      </div>
                    </div>
                  </div>
                  <div className="text-[10px] text-slate-400 pt-2 border-t border-slate-800/80">
                    Bấm đoạn nào → video nhảy &amp; cuộn theo đoạn đó
                  </div>
                </button>
              </div>
            </div>

            {/* Numbered Zone Pills */}
            <div className="flex flex-wrap gap-1.5 pt-1">
              {GUIDE_ZONES.map((z) => (
                <button
                  key={z.id}
                  type="button"
                  onClick={() => setActiveZoneId(z.id)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] border transition ${
                    activeZoneId === z.id
                      ? 'bg-indigo-600 text-white border-indigo-500 font-medium'
                      : 'bg-slate-950 text-slate-400 border-slate-800 hover:text-slate-200'
                  }`}
                >
                  {z.num}. {z.shortLabel}
                </button>
              ))}
            </div>
          </div>

          {/* RIGHT: Detailed Visual Guide for Selected Zone */}
          <div className="lg:col-span-6 flex flex-col justify-between bg-slate-950/70 border border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4">
            <div className="space-y-4">
              <div className="space-y-1.5">
                <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${activeZone.badgeClass}`}>
                  Vùng {activeZone.num} / {GUIDE_ZONES.length}
                </span>
                <h3 className="text-base font-bold text-white">{activeZone.title}</h3>
                <p className="text-xs text-slate-300 leading-relaxed">{activeZone.summary}</p>
              </div>

              <div className="space-y-2.5">
                {activeZone.actions.map((act) => {
                  const Icon = act.icon;
                  return (
                    <div
                      key={act.tag}
                      className="bg-slate-900/90 border border-slate-800 rounded-xl p-3 space-y-1.5"
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className={`inline-flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-1 rounded-lg ${act.tagColor}`}
                        >
                          <Icon className="w-3.5 h-3.5" />
                          {act.tag}
                        </span>
                      </div>
                      <p className="text-xs text-slate-300 leading-relaxed">{act.desc}</p>
                    </div>
                  );
                })}
              </div>

              {activeZone.tips?.length > 0 && (
                <div className="bg-amber-500/10 border border-amber-500/25 rounded-xl p-3 space-y-1">
                  <div className="text-[11px] font-semibold text-amber-300">Mẹo sử dụng nhanh</div>
                  <ul className="space-y-1 text-xs text-amber-100/90 list-disc pl-4">
                    {activeZone.tips.map((tip, idx) => (
                      <li key={idx}>{tip}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            <div className="pt-3 border-t border-slate-800 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const idx = GUIDE_ZONES.findIndex((z) => z.id === activeZoneId);
                    const prevIdx = (idx - 1 + GUIDE_ZONES.length) % GUIDE_ZONES.length;
                    setActiveZoneId(GUIDE_ZONES[prevIdx].id);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 transition"
                >
                  ← Vùng trước
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const idx = GUIDE_ZONES.findIndex((z) => z.id === activeZoneId);
                    const nextIdx = (idx + 1) % GUIDE_ZONES.length;
                    setActiveZoneId(GUIDE_ZONES[nextIdx].id);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 transition"
                >
                  Vùng tiếp →
                </button>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white transition"
              >
                Đã hiểu, quay lại dựng video
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
