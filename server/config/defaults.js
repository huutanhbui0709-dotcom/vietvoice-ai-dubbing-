export const VOICES = [
  {
    id: 'kore',
    name: 'Minh Anh (Kore)',
    gender: 'FEMALE',
    region: 'Miền Bắc / Trung tính',
    description: 'Giọng nữ sáng, rõ ràng, tự nhiên — hợp YouTube, review, thuyết minh.',
    geminiVoice: 'Kore',
    edgeVoice: 'vi-VN-HoaiMyNeural',
    cloudVoices: {
      'Chirp3-HD': 'vi-VN-Chirp3-HD-Kore',
      Neural2: 'vi-VN-Neural2-A',
      Wavenet: 'vi-VN-Wavenet-A',
      Standard: 'vi-VN-Standard-A'
    }
  },
  {
    id: 'aoede',
    name: 'Thảo Vy (Aoede)',
    gender: 'FEMALE',
    region: 'Miền Bắc / Truyền cảm',
    description: 'Giọng nữ mềm mại, ấm áp — hợp kể chuyện, podcast, nội dung đời sống.',
    geminiVoice: 'Aoede',
    edgeVoice: 'vi-VN-HoaiMyNeural',
    cloudVoices: {
      'Chirp3-HD': 'vi-VN-Chirp3-HD-Aoede',
      Neural2: 'vi-VN-Neural2-A',
      Wavenet: 'vi-VN-Wavenet-C',
      Standard: 'vi-VN-Standard-C'
    }
  },
  {
    id: 'leda',
    name: 'Khánh Linh (Leda)',
    gender: 'FEMALE',
    region: 'Trẻ trung / Năng động',
    description: 'Giọng nữ tươi tắn, nhịp nhanh nhẹn — hợp TikTok, Shorts, quảng cáo.',
    geminiVoice: 'Leda',
    edgeVoice: 'vi-VN-HoaiMyNeural',
    cloudVoices: {
      'Chirp3-HD': 'vi-VN-Chirp3-HD-Leda',
      Neural2: 'vi-VN-Neural2-A',
      Wavenet: 'vi-VN-Wavenet-A',
      Standard: 'vi-VN-Standard-C'
    }
  },
  {
    id: 'zephyr',
    name: 'Ngọc Hà (Zephyr)',
    gender: 'FEMALE',
    region: 'Nhẹ nhàng / Giáo dục',
    description: 'Giọng nữ điềm đạm, dễ nghe — hợp e-learning, hướng dẫn, đọc tài liệu.',
    geminiVoice: 'Zephyr',
    edgeVoice: 'vi-VN-HoaiMyNeural',
    cloudVoices: {
      'Chirp3-HD': 'vi-VN-Chirp3-HD-Zephyr',
      Neural2: 'vi-VN-Neural2-A',
      Wavenet: 'vi-VN-Wavenet-C',
      Standard: 'vi-VN-Standard-A'
    }
  },
  {
    id: 'charon',
    name: 'Hoàng Nam (Charon)',
    gender: 'MALE',
    region: 'Miền Bắc / Trầm ấm',
    description: 'Giọng nam trầm, đĩnh đạc — hợp tài liệu, phân tích, phóng sự, podcast.',
    geminiVoice: 'Charon',
    edgeVoice: 'vi-VN-NamMinhNeural',
    cloudVoices: {
      'Chirp3-HD': 'vi-VN-Chirp3-HD-Charon',
      Neural2: 'vi-VN-Neural2-D',
      Wavenet: 'vi-VN-Wavenet-D',
      Standard: 'vi-VN-Standard-D'
    }
  },
  {
    id: 'puck',
    name: 'Minh Khôi (Puck)',
    gender: 'MALE',
    region: 'Trẻ trung / Thân thiện',
    description: 'Giọng nam tự nhiên, gần gũi — hợp vlog, review công nghệ, video giải thích.',
    geminiVoice: 'Puck',
    edgeVoice: 'vi-VN-NamMinhNeural',
    cloudVoices: {
      'Chirp3-HD': 'vi-VN-Chirp3-HD-Puck',
      Neural2: 'vi-VN-Neural2-D',
      Wavenet: 'vi-VN-Wavenet-B',
      Standard: 'vi-VN-Standard-B'
    }
  },
  {
    id: 'orus',
    name: 'Quốc Bảo (Orus)',
    gender: 'MALE',
    region: 'Chuyên nghiệp / Tin tức',
    description: 'Giọng nam dứt khoát, rõ chữ — hợp bản tin, giới thiệu doanh nghiệp.',
    geminiVoice: 'Orus',
    edgeVoice: 'vi-VN-NamMinhNeural',
    cloudVoices: {
      'Chirp3-HD': 'vi-VN-Chirp3-HD-Orus',
      Neural2: 'vi-VN-Neural2-D',
      Wavenet: 'vi-VN-Wavenet-B',
      Standard: 'vi-VN-Standard-B'
    }
  },
  {
    id: 'fenrir',
    name: 'Anh Tuấn (Fenrir)',
    gender: 'MALE',
    region: 'Mạnh mẽ / Cuốn hút',
    description: 'Giọng nam nội lực, tạo điểm nhấn — hợp trailer, quảng cáo, storytelling.',
    geminiVoice: 'Fenrir',
    edgeVoice: 'vi-VN-NamMinhNeural',
    cloudVoices: {
      'Chirp3-HD': 'vi-VN-Chirp3-HD-Fenrir',
      Neural2: 'vi-VN-Neural2-D',
      Wavenet: 'vi-VN-Wavenet-D',
      Standard: 'vi-VN-Standard-D'
    }
  }
];

export const STYLE_PRESETS = [
  {
    id: 'natural',
    name: 'Tự nhiên (YouTube / Vlog)',
    description: 'Nhịp đọc tự nhiên như người Việt nói chuyện, ngắt nghỉ hợp lý, không bị đọc đều đều.',
    promptDirection:
      'Đọc bằng giọng tiếng Việt chuẩn, tự nhiên như người bản xứ đang trò chuyện chia sẻ trên video YouTube, phát âm rõ ràng, ngắt nghỉ đúng dấu câu, không lên giọng giả tạo.',
    styleCue: 'natural, warm, conversational Vietnamese',
    cloudRateOffset: 0,
    cloudPitch: 0
  },
  {
    id: 'review',
    name: 'Review / Kể chuyện cuốn hút',
    description: 'Giọng kể có nhịp điệu, tạo sự tò mò và nhấn nhá ở các ý chính.',
    promptDirection:
      'Đọc bằng giọng kể chuyện tiếng Việt cuốn hút, có nhấn nhá tự nhiên vào các từ khóa quan trọng, giữ nhịp điệu mạch lạc và truyền cảm như người làm video review chuyên nghiệp.',
    styleCue: 'engaging, expressive storytelling',
    cloudRateOffset: 0.03,
    cloudPitch: 0.5
  },
  {
    id: 'news',
    name: 'Tin tức / Thuyết minh chuyên nghiệp',
    description: 'Rõ ràng, nghiêm túc, dứt khoát, phù hợp bản tin hoặc video giới thiệu.',
    promptDirection:
      'Đọc bằng giọng phát thanh viên tiếng Việt chuyên nghiệp, phát âm chuẩn xác, dứt khoát, trang trọng và đáng tin cậy.',
    styleCue: 'clear, professional news anchor',
    cloudRateOffset: 0,
    cloudPitch: -0.5
  },
  {
    id: 'ads',
    name: 'Quảng cáo / TikTok / Năng lượng',
    description: 'Nhịp nhanh gọn, tươi sáng, tạo cảm giác hào hứng thu hút 3 giây đầu.',
    promptDirection:
      'Đọc bằng giọng tiếng Việt giàu năng lượng, tươi tắn, lôi cuốn và gọn gàng, phù hợp video ngắn và quảng cáo sản phẩm.',
    styleCue: 'energetic, bright, upbeat',
    cloudRateOffset: 0.08,
    cloudPitch: 1.0
  },
  {
    id: 'education',
    name: 'Giảng dạy / E-learning',
    description: 'Chậm rãi vừa phải, rành mạch từng ý, giúp người nghe dễ tiếp thu.',
    promptDirection:
      'Đọc bằng giọng giảng viên tiếng Việt tận tâm, tốc độ vừa phải, rành mạch từng câu chữ và nhấn rõ các khái niệm chính để người xem dễ hiểu.',
    styleCue: 'calm, clear, steady instructor',
    cloudRateOffset: -0.06,
    cloudPitch: 0
  },
  {
    id: 'podcast',
    name: 'Podcast / Tâm sự trầm ấm',
    description: 'Thư thái, ấm áp, khoảng lặng sâu lắng.',
    promptDirection:
      'Đọc bằng giọng tiếng Việt trầm ấm, nhẹ nhàng và thư thái như đang tâm sự trong một buổi podcast buổi tối, nhịp thở tự nhiên.',
    styleCue: 'warm, relaxed, intimate podcast host',
    cloudRateOffset: -0.05,
    cloudPitch: -1.0
  }
];

export const DEFAULT_TTS_MODELS = [
  {
    id: 'gemini:gemini-3.8-flash-tts',
    provider: 'gemini',
    model: 'gemini-3.8-flash-tts',
    label: 'Gemini 3.8 Flash TTS',
    tier: 'Mới nhất / Biểu cảm cao',
    enabled: true,
    notes: 'Ưu tiên số 1 cho Gemini API Key: biểu cảm tự nhiên, hỗ trợ điều hướng phong cách tiếng Việt.'
  },
  {
    id: 'gemini:gemini-3.8-flash-lite-tts',
    provider: 'gemini',
    model: 'gemini-3.8-flash-lite-tts',
    label: 'Gemini 3.8 Flash-Lite TTS',
    tier: 'Nhanh / Tiết kiệm',
    enabled: true,
    notes: 'Bản nhẹ tốc độ cao, dự phòng ngay khi bản Flash chính bận hoặc hết quota.'
  },
  {
    id: 'gemini:gemini-3.1-flash-tts-preview',
    provider: 'gemini',
    model: 'gemini-3.1-flash-tts-preview',
    label: 'Gemini 3.1 Flash TTS Preview',
    tier: 'Preview 3.1',
    enabled: true,
    notes: 'Model Gemini 3.1 TTS ổn định ngữ điệu tiếng Việt tốt.'
  },
  {
    id: 'gemini:gemini-3.1-flash-tts',
    provider: 'gemini',
    model: 'gemini-3.1-flash-tts',
    label: 'Gemini 3.1 Flash TTS',
    tier: 'Ổn định 3.1',
    enabled: true,
    notes: 'Bản GA của Gemini 3.1 Flash TTS.'
  },
  {
    id: 'gemini:gemini-2.5-flash-preview-tts',
    provider: 'gemini',
    model: 'gemini-2.5-flash-preview-tts',
    label: 'Gemini 2.5 Flash Preview TTS',
    tier: 'Phổ biến (AI Studio)',
    enabled: true,
    notes: 'Model TTS phổ biến trên hầu hết Gemini API Key miễn phí & trả phí.'
  },
  {
    id: 'gemini:gemini-2.5-pro-preview-tts',
    provider: 'gemini',
    model: 'gemini-2.5-pro-preview-tts',
    label: 'Gemini 2.5 Pro Preview TTS',
    tier: 'Chất lượng cao 2.5',
    enabled: true,
    notes: 'Đọc sâu sắc và nhấn nhá tốt cho đoạn kể chuyện dài.'
  },
  {
    id: 'gemini:gemini-2.5-flash-lite-preview-tts',
    provider: 'gemini',
    model: 'gemini-2.5-flash-lite-preview-tts',
    label: 'Gemini 2.5 Flash-Lite Preview TTS',
    tier: 'Dự phòng nhanh 2.5',
    enabled: true,
    notes: 'Dự phòng nhẹ trong dòng Gemini 2.5.'
  },
  {
    id: 'cloud:Chirp3-HD',
    provider: 'cloud',
    model: 'Chirp3-HD',
    label: 'Google Cloud Chirp 3 HD',
    tier: 'Cloud HD Tự nhiên',
    enabled: true,
    notes: 'Dùng Cloud TTS API Key: giọng siêu tự nhiên, hỗ trợ SSML ngắt nghỉ chính xác.'
  },
  {
    id: 'cloud:Neural2',
    provider: 'cloud',
    model: 'Neural2',
    label: 'Google Cloud Neural2',
    tier: 'Cloud Neural',
    enabled: true,
    notes: 'Giọng Neural2 tiếng Việt rõ nét, tốc độ ổn định rất cao.'
  },
  {
    id: 'cloud:Wavenet',
    provider: 'cloud',
    model: 'Wavenet',
    label: 'Google Cloud WaveNet',
    tier: 'Cloud WaveNet',
    enabled: true,
    notes: 'Giọng WaveNet cổ điển, độ ổn định cao và hỗ trợ đầy đủ SSML.'
  },
  {
    id: 'cloud:Standard',
    provider: 'cloud',
    model: 'Standard',
    label: 'Google Cloud Standard',
    tier: 'Dự phòng cuối',
    enabled: true,
    notes: 'Tầng dự phòng cuối cùng nếu tất cả model cao cấp hơn đều không khả dụng.'
  },
  {
    id: 'edge:Edge-Neural',
    provider: 'edge',
    model: 'Edge-Neural',
    label: 'Microsoft Edge Neural TTS (Miễn phí)',
    tier: 'Không cần Key / Ổn định',
    enabled: true,
    notes: 'Giọng HoaiMyNeural (Nữ) & NamMinhNeural (Nam) miễn phí 100%, không cần thẻ/API key, đọc đều và rõ rất hợp video hướng dẫn.'
  }
];

export const DEFAULT_TEXT_MODELS = [
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-2.0-flash',
  'gemini-3-flash-preview',
  'gemini-3.1-flash-lite-preview'
];

export const DEFAULT_DICTIONARY = [
  { term: 'AI', replacement: 'ây ai', is_regex: 0, enabled: 1, note: 'Tránh đọc thành chữ "ai"' },
  { term: 'KPI', replacement: 'cây pi ai', is_regex: 0, enabled: 1, note: 'Đọc đúng âm tiếng Anh phổ biến' },
  { term: 'CEO', replacement: 'xi i ô', is_regex: 0, enabled: 1, note: 'Chức danh CEO' },
  { term: 'ROI', replacement: 'a o ai', is_regex: 0, enabled: 0, note: 'Bật nếu video dùng thuật ngữ ROI' },
  { term: 'UI/UX', replacement: 'iu ai iu ích', is_regex: 0, enabled: 1, note: 'Thuật ngữ thiết kế' },
  { term: 'API', replacement: 'ây pi ai', is_regex: 0, enabled: 1, note: 'Thuật ngữ kỹ thuật' }
];
