import { getDictionaryEntries } from './db.js';
import { executeWithFallback, getOrderedTextModels } from './keyRouter.js';

export function applyDictionary(text, entries = null) {
  const list = entries || getDictionaryEntries({ onlyEnabled: true });
  let output = String(text || '');

  for (const item of list) {
    if (!item.term || item.replacement === undefined) continue;
    try {
      if (item.is_regex) {
        const re = new RegExp(item.term, 'g');
        output = output.replace(re, item.replacement);
      } else {
        const escaped = item.term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        // Word-boundary aware replacement for Latin terms/acronyms so "AI" does not match inside "TRAI"
        const re = new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, 'g');
        output = output.replace(re, item.replacement);
      }
    } catch {
      // Ignore malformed user regex
    }
  }
  return output;
}

export function normalizeVietnameseRules(inputText, { useDictionary = true } = {}) {
  let text = String(inputText || '').replace(/\r\n/g, '\n');

  // Remove markdown headers/emphasis/links while keeping readable content
  text = text
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^\s*[-*•]\s+/gm, '');

  // Dates: dd/mm/yyyy or dd-mm-yyyy -> ngày dd tháng mm năm yyyy
  text = text.replace(
    /(?<!\d)(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})(?!\d)/g,
    (_, d, m, y) => `ngày ${Number(d)} tháng ${Number(m)} năm ${y}`
  );

  // Short dates: dd/mm (when plausible day/month)
  text = text.replace(
    /(?<!\d)(0?[1-9]|[12]\d|3[01])\/(0?[1-9]|1[0-2])(?!\d|\/)/g,
    (_, d, m) => `ngày ${Number(d)} tháng ${Number(m)}`
  );

  // Avoid duplicate "ngày ngày" if original text already wrote "Ngày 15/12/2026"
  text = text.replace(/\b(ngày)\s+ngày\b/gi, '$1');

  // Times: 14:30 or 14h30
  text = text.replace(/(?<!\d)(\d{1,2})[:h](\d{2})\b/gi, (_, h, min) => {
    const mins = Number(min);
    return mins === 0 ? `${Number(h)} giờ` : `${Number(h)} giờ ${mins} phút`;
  });

  // Percentages: 12.5% or 12,5% -> 12 phẩy 5 phần trăm
  text = text.replace(/(\d+)[.,](\d+)\s*%/g, '$1 phẩy $2 phần trăm');
  text = text.replace(/(\d+)\s*%/g, '$1 phần trăm');

  // Currency & Vietnamese shorthand
  text = text
    .replace(/(\d+(?:[.,]\d+)?)\s*(VNĐ|VND|đ)\b/gi, '$1 đồng')
    .replace(/\$\s*(\d+(?:[.,]\d+)?)/g, '$1 đô la')
    .replace(/(\d+(?:[.,]\d+)?)\s*(USD|\$)/gi, '$1 đô la')
    .replace(/(\d+(?:[.,]\d+)?)\s*k\b/gi, '$1 nghìn')
    .replace(/(\d+(?:[.,]\d+)?)\s*tr\b/gi, '$1 triệu');

  // Common units
  text = text
    .replace(/\bkm\/h\b/gi, 'ki lô mét trên giờ')
    .replace(/\bm2\b|m²/gi, 'mét vuông')
    .replace(/\bm3\b|m³/gi, 'mét khối')
    .replace(/(\d+)\s*kg\b/gi, '$1 ki lô gam')
    .replace(/(\d+)\s*km\b/gi, '$1 ki lô mét');

  // Ranges like 10-20 -> 10 đến 20
  text = text.replace(/(?<!\d)(\d+)\s*[-–]\s*(\d+)(?!\d)/g, '$1 đến $2');

  // Remove thousand separators in numbers like 100.000 or 1.250.000 so TTS reads the full number cleanly
  text = text.replace(/\b(\d{1,3}(?:\.\d{3})+)\b/g, (m) => m.replace(/\./g, ''));

  // Decimal commas/dots between numbers
  text = text.replace(/(\d+),(\d+)/g, '$1 phẩy $2');

  // Apply internal team pronunciation dictionary
  if (useDictionary) {
    text = applyDictionary(text);
  }

  // Tidy spaces & punctuation
  text = text
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return text;
}

async function callGeminiTextNormalizer(modelName, apiKey, text) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelName)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const systemPrompt = [
    'Bạn là chuyên gia biên tập kịch bản lời bình (voiceover) tiếng Việt cho video.',
    'Nhiệm vụ: Chuẩn hóa đoạn văn bản dưới đây để AI Text-to-Speech đọc tự nhiên nhất như người Việt nói.',
    'Quy tắc BẮT BUỘC:',
    '1. Giữ nguyên 100% nội dung, ý nghĩa, cấu trúc câu và thứ tự các đoạn văn (giữ nguyên các dòng trống chia đoạn).',
    '2. KHÔNG thêm lời chào, KHÔNG giải thích, KHÔNG tóm tắt, KHÔNG bình luận, KHÔNG đánh dấu markdown.',
    '3. Chuyển toàn bộ chữ số, ngày tháng, giờ, phần trăm, đơn vị tiền tệ/đo lường, ký hiệu (&, /, +, ->, %) sang dạng chữ tiếng Việt dễ đọc thành tiếng (ví dụ: 15/12/2026 -> ngày mười lăm tháng mười hai năm hai nghìn không trăm hai mươi sáu, 85% -> tám mươi lăm phần trăm).',
    '4. Giữ nguyên các thuật ngữ tiếng Anh phổ biến hoặc phiên âm nhẹ nếu cần để đọc trôi chảy; giữ dấu phẩy/chấm hợp lý để giọng đọc có nhịp ngắt tự nhiên.',
    '5. Chỉ trả về đúng phần văn bản đã chuẩn hóa.'
  ].join('\n');

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(90000),
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: 'user', parts: [{ text }] }],
      generationConfig: {
        temperature: 0.1
      }
    })
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.error?.message || `Gemini HTTP ${res.status}`);
    err.httpStatus = res.status;
    err.errorCode = data?.error?.status || '';
    throw err;
  }

  const outText =
    data?.candidates?.[0]?.content?.parts
      ?.map((p) => p.text || '')
      .join('')
      .trim() || '';

  if (!outText) {
    const err = new Error('Model trả về nội dung rỗng');
    err.httpStatus = 500;
    throw err;
  }
  return outText;
}

/**
 * Normalize Vietnamese text using Gemini Text model fallback chain,
 * then apply internal dictionary and rule cleanup.
 * Falls back gracefully to offline Vietnamese rule normalizer if all AI models fail.
 */
export async function normalizeTextSmart(rawText, { mode = 'ai', useDictionary = true } = {}) {
  const preCleaned = String(rawText || '').trim();
  if (!preCleaned) {
    return { normalizedText: '', usedModel: 'none', attempts: [], fallbackUsed: false };
  }

  if (mode === 'rules') {
    const ruleOut = normalizeVietnameseRules(preCleaned, { useDictionary });
    return {
      normalizedText: ruleOut,
      usedModel: 'local-vietnamese-rules',
      attempts: [],
      fallbackUsed: false
    };
  }

  const dictAppliedInput = useDictionary ? applyDictionary(preCleaned) : preCleaned;
  const textModelNames = getOrderedTextModels();
  const candidates = textModelNames.map((m) => ({
    id: `text:${m}`,
    provider: 'gemini',
    model: m,
    label: m
  }));

  try {
    const { result, usedModel, usedKey, attempts } = await executeWithFallback({
      taskType: 'normalize',
      candidates,
      invokeFn: async (candidate, keyObj) => {
        return callGeminiTextNormalizer(candidate.model, keyObj.key, dictAppliedInput);
      }
    });

    const finalOut = useDictionary ? applyDictionary(result) : result;
    return {
      normalizedText: finalOut,
      usedModel: usedModel.model,
      usedKeyLabel: usedKey.label,
      attempts,
      fallbackUsed: attempts.length > 1
    };
  } catch (err) {
    // Offline rule fallback ensures script normalization NEVER blocks the user
    const ruleOut = normalizeVietnameseRules(preCleaned, { useDictionary });
    return {
      normalizedText: ruleOut,
      usedModel: 'local-vietnamese-rules (AI fallback)',
      attempts: err.attempts || [],
      fallbackUsed: true,
      warning: err.message
    };
  }
}
