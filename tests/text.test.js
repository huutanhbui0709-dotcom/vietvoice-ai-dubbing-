import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = path.join(os.tmpdir(), `vietvoice-test-text-${Date.now()}`);

const {
  buildVietnameseSsml,
  groupParagraphsIntoChunks,
  parseSrtToText,
  splitTextIntoChunks
} = await import('../server/services/chunker.js');
const {
  applyDictionary,
  normalizeVietnameseRules
} = await import('../server/services/textNormalizer.js');
const {
  buildGeminiTtsRequestBody,
  resolveStyle,
  resolveVoice
} = await import('../server/services/ttsService.js');
const {
  buildAttachmentHeader,
  decodeMulterFilename,
  sanitizeDownloadFilename
} = await import('../server/services/filenameUtils.js');

describe('Vietnamese Text Normalization & Chunking', () => {
  it('normalizes dates, times, percentages, currency, and protects Vietnamese words from acronym collisions', () => {
    const input = 'Ngày 15/12/2026 lúc 14:30, doanh thu tăng 12,5% đạt 500k nhờ AI và bạn trai.';
    const out = normalizeVietnameseRules(input, { useDictionary: false });
    const withDict = applyDictionary(out, [
      { term: 'AI', replacement: 'ây ai', is_regex: 0, enabled: 1 }
    ]);

    assert.match(withDict, /Ngày 15 tháng 12 năm 2026/);
    assert.doesNotMatch(withDict, /Ngày ngày/i);
    assert.match(withDict, /14 giờ 30 phút/);
    assert.match(withDict, /12 phẩy 5 phần trăm/);
    assert.match(withDict, /500 nghìn/);
    assert.match(withDict, /nhờ ây ai/);
    assert.match(withDict, /bạn trai/); // Must NOT touch "trai"
  });

  it('strips timestamps and indices cleanly from SRT subtitle files', () => {
    const srt = `1
00:00:01,000 --> 00:00:03,500
Xin chào các bạn.

2
00:00:04,000 --> 00:00:07,200
Hôm nay chúng ta làm video.`;
    const parsed = parseSrtToText(srt);
    assert.equal(parsed, 'Xin chào các bạn.\n\nHôm nay chúng ta làm video.');
  });

  it('splits multi-paragraph scripts on sentence boundaries and marks paragraph ends', () => {
    const text =
      'Câu một ngắn gọn. Câu hai cũng rất rõ ràng.\n\nĐoạn hai bắt đầu ở đây! Và kết thúc tại đây.';
    const chunks = splitTextIntoChunks(text, { maxChars: 45 });

    assert.ok(chunks.length >= 2);
    assert.equal(chunks.at(-1).isParagraphEnd, true);
    for (const c of chunks) {
      assert.ok(c.text.length <= 45, `Chunk exceeded maxChars: ${c.text}`);
    }
  });

  it('builds valid SSML with XML escaping and break tags', () => {
    const ssml = buildVietnameseSsml('Giá < 100 & chất lượng tốt, rất đáng thử.');
    assert.ok(ssml.startsWith('<speak>'));
    assert.ok(ssml.endsWith('</speak>'));
    assert.ok(ssml.includes('&lt;'));
    assert.ok(ssml.includes('&amp;'));
    assert.ok(ssml.includes('<break time="160ms"/>'));
  });

  it('sends strictly verbatim Vietnamese text to Gemini TTS with zero prompt instructions leaked in text', () => {
    const script = 'Chào mừng bạn đến với hệ thống quản trị năm ét phiêu vi dừn.';
    const voice = resolveVoice('charon');
    const style = resolveStyle('natural');

    const body38 = buildGeminiTtsRequestBody({
      modelName: 'gemini-3.8-flash-tts',
      text: script,
      voice,
      style
    });
    assert.equal(body38.contents[0].parts[0].text, script);
    assert.equal(body38.contents[0].parts[0].speechMetadata.style, style.styleCue);
    assert.equal(body38.generationConfig.speechConfig.languageCode, 'vi-VN');

    const body31 = buildGeminiTtsRequestBody({
      modelName: 'gemini-3.1-flash-tts-preview',
      text: script,
      voice,
      style
    });
    assert.equal(body31.contents[0].parts[0].text, script);
    assert.equal(body31.contents[0].parts[0].speechMetadata, undefined);
    assert.equal(body31.generationConfig.speechConfig.languageCode, undefined);
  });

  it('groups adjacent paragraphs up to maxChars for fewer Gemini calls while keeping paragraph breaks', () => {
    const p1 = 'Đoạn một có nội dung hướng dẫn đăng nhập hệ thống rất rõ ràng.';
    const p2 = 'Đoạn hai hướng dẫn xử lý đơn hàng và in hóa đơn bán hàng.';
    const p3 = 'Đoạn ba hướng dẫn quản lý khách hàng và danh sách sản phẩm.';
    const full = `${p1}\n\n${p2}\n\n${p3}`;

    const grouped = groupParagraphsIntoChunks(full, { maxChars: 160 });
    assert.equal(grouped.length, 2);
    assert.ok(grouped[0].text.includes('\n\n'));
    assert.ok(grouped[0].text.includes(p1));
    assert.ok(grouped[0].text.includes(p2));
    assert.equal(grouped[1].text, p3);
  });

  it('repairs Multer latin1-mojibake Vietnamese filenames and builds UTF-8 Content-Disposition headers', () => {
    const original = 'Hướng dẫn với phân quyền quản lý.mp4';
    const mojibake = Buffer.from(original, 'utf8').toString('latin1');

    assert.equal(decodeMulterFilename(mojibake), original);
    assert.equal(decodeMulterFilename(original), original);

    const safe = sanitizeDownloadFilename(mojibake.replace(/\.mp4$/, ''), '.mp4');
    assert.equal(safe, 'Hướng_dẫn_với_phân_quyền_quản_lý.mp4');

    const header = buildAttachmentHeader(safe);
    assert.ok(header.includes('filename="Huong_dan_voi_phan_quyen_quan_ly.mp4"'));
    assert.ok(header.includes(`filename*=UTF-8''${encodeURIComponent(safe)}`));
  });
});
