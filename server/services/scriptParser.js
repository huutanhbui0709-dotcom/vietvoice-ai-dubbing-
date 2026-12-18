import crypto from 'node:crypto';
import { executeWithFallback, getOrderedTextModels } from './keyRouter.js';
import { applyDictionary, normalizeVietnameseRules } from './textNormalizer.js';

/**
 * Convert flexible timestamp strings into seconds:
 * Supports "00:01:03,500", "00:01:03.5", "01:03", "1:03,200", "45s", "1m30s", or raw numbers.
 */
export function parseTimestampToSec(input) {
  if (typeof input === 'number' && Number.isFinite(input)) {
    return Math.max(0, Number(input.toFixed(3)));
  }
  const raw = String(input ?? '')
    .trim()
    .replace(/,/g, '.');
  if (!raw) return null;

  if (/^\d+(\.\d+)?\s*s(ec|ecs|econds|giây)?$/i.test(raw)) {
    return Number(Number.parseFloat(raw).toFixed(3));
  }

  const hmMatch = raw.match(/^(?:(\d+)\s*h)?\s*(?:(\d+)\s*(?:m|p|phút))?\s*(\d+(?:\.\d+)?)\s*(?:s|giây)?$/i);
  if (hmMatch && /[hmpsgiây]/i.test(raw)) {
    const h = Number(hmMatch[1] || 0);
    const m = Number(hmMatch[2] || 0);
    const s = Number(hmMatch[3] || 0);
    return Number((h * 3600 + m * 60 + s).toFixed(3));
  }

  const colonParts = raw.split(':').map((p) => p.trim());
  if (colonParts.length === 2 || colonParts.length === 3) {
    if (colonParts.every((p) => /^\d+(\.\d+)?$/.test(p))) {
      const nums = colonParts.map(Number);
      const sec =
        nums.length === 3
          ? nums[0] * 3600 + nums[1] * 60 + nums[2]
          : nums[0] * 60 + nums[1];
      return Number(sec.toFixed(3));
    }
  }

  if (/^\d+(\.\d+)?$/.test(raw)) {
    return Number(Number.parseFloat(raw).toFixed(3));
  }

  return null;
}

export function formatSecToTimestamp(sec, { includeMs = false } = {}) {
  const safe = Math.max(0, Number(sec || 0));
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const ms = Math.round((safe - Math.floor(safe)) * 1000);

  if (includeMs) {
    return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
  }
  if (hours > 0) {
    return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function finalizeSegments(rawItems, { videoDurationSec = 0, useDictionary = true } = {}) {
  const cleaned = [];
  for (const item of rawItems) {
    const subtitleText = String(item.subtitleText ?? item.text ?? '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!subtitleText) continue;

    let startSec = parseTimestampToSec(item.startSec ?? item.start);
    let endSec = parseTimestampToSec(item.endSec ?? item.end);

    if (startSec === null) startSec = 0;
    cleaned.push({
      id: item.id || crypto.randomUUID(),
      startSec,
      endSec,
      subtitleText,
      spokenText: item.spokenText
        ? (useDictionary ? applyDictionary(String(item.spokenText).trim()) : String(item.spokenText).trim())
        : normalizeVietnameseRules(subtitleText, { useDictionary })
    });
  }

  // Sort strictly by startSec preserving relative order on ties
  cleaned.sort((a, b) => a.startSec - b.startSec);

  // Fill missing or invalid endSec values cleanly
  for (let i = 0; i < cleaned.length; i++) {
    const cur = cleaned[i];
    const next = cleaned[i + 1];
    if (cur.endSec === null || cur.endSec <= cur.startSec) {
      const words = cur.subtitleText.split(/\s+/).length;
      const estDur = Math.max(2.0, Number((words / 2.6).toFixed(1)));
      if (next && next.startSec > cur.startSec) {
        cur.endSec = Number(Math.min(next.startSec, cur.startSec + estDur + 0.5).toFixed(3));
      } else if (videoDurationSec > cur.startSec) {
        cur.endSec = Number(Math.min(videoDurationSec, cur.startSec + estDur + 0.8).toFixed(3));
      } else {
        cur.endSec = Number((cur.startSec + estDur).toFixed(3));
      }
    }
    cur.index = i + 1;
  }

  return cleaned;
}

const TIME_TOKEN_RE = String.raw`(?:\d{1,2}:\d{2}(?::\d{2})?(?:[,.]\d{1,3})?|\d+(?:[,.]\d+)?\s*(?:s|giây))`;
const RANGE_SEP_RE = String.raw`(?:\s*(?:-->|->|=>|–|—|-|~|đến|tới|to)\s*)`;

/**
 * Deterministic multi-format parser supporting SRT, VTT, Markdown tables, JSON arrays,
 * bracketed/inline ranges (00:00 - 00:30: text), single start-time cues, and untimed fallback.
 */
export function parseTimelineScriptHeuristic(
  scriptText,
  { videoDurationSec = 0, useDictionary = true } = {}
) {
  const raw = String(scriptText || '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .trim();

  if (!raw) return { segments: [], detectedFormat: 'empty' };

  // 1. JSON format
  if (raw.startsWith('[') || raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw);
      const arr = Array.isArray(parsed) ? parsed : parsed.segments || parsed.items || [];
      if (Array.isArray(arr) && arr.length > 0) {
        return {
          segments: finalizeSegments(arr, { videoDurationSec, useDictionary }),
          detectedFormat: 'json'
        };
      }
    } catch {}
  }

  // 2. SRT / WebVTT block format
  const srtRangeRe = new RegExp(`^\\s*(${TIME_TOKEN_RE})${RANGE_SEP_RE}(${TIME_TOKEN_RE})\\s*$`, 'i');
  const blocks = raw.replace(/^WEBVTT[^\n]*\n+/i, '').split(/\n{2,}/);
  const srtItems = [];
  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length < 2) continue;

    let timeLineIdx = -1;
    let timeMatch = null;
    for (let i = 0; i < Math.min(3, lines.length); i++) {
      // Allow optional index prefix on previous line like "1" or "Đoạn 1"
      const m = lines[i].match(srtRangeRe);
      if (m) {
        timeLineIdx = i;
        timeMatch = m;
        break;
      }
    }
    if (timeMatch && timeLineIdx < lines.length - 1) {
      const textBody = lines.slice(timeLineIdx + 1).join(' ');
      srtItems.push({
        startSec: timeMatch[1],
        endSec: timeMatch[2],
        subtitleText: textBody
      });
    }
  }
  if (srtItems.length >= 2 || (srtItems.length === 1 && blocks.length === 1)) {
    return {
      segments: finalizeSegments(srtItems, { videoDurationSec, useDictionary }),
      detectedFormat: 'srt'
    };
  }

  // 3. Markdown Table rows: | 1 | 00:00 - 00:15 | Text | or | 00:00 | 00:15 | Text |
  const lines = raw.split('\n').map((l) => l.trim()).filter(Boolean);
  const tableRows = lines.filter((l) => l.includes('|') && !/^\|?[\s:-]+\|[\s|:-]*$/.test(l));
  if (tableRows.length >= 2) {
    const tableItems = [];
    const cellRangeRe = new RegExp(`(${TIME_TOKEN_RE})${RANGE_SEP_RE}(${TIME_TOKEN_RE})`, 'i');
    const cellSingleRe = new RegExp(`^(${TIME_TOKEN_RE})$`, 'i');

    for (const row of tableRows) {
      const cells = row
        .replace(/^\|/, '')
        .replace(/\|$/, '')
        .split('|')
        .map((c) => c.trim());
      if (cells.length < 2) continue;

      let start = null;
      let end = null;
      const textCells = [];

      for (const cell of cells) {
        const rm = cell.match(cellRangeRe);
        if (rm && start === null) {
          start = rm[1];
          end = rm[2];
          continue;
        }
        const sm = cell.match(cellSingleRe);
        if (sm) {
          if (start === null) start = sm[1];
          else if (end === null) end = sm[1];
          continue;
        }
        if (/^(#|stt|đoạn|no\.?|index|\d+)$/i.test(cell)) continue;
        textCells.push(cell);
      }
      if (start !== null && textCells.length > 0) {
        tableItems.push({ startSec: start, endSec: end, subtitleText: textCells.join(' ') });
      }
    }
    if (tableItems.length > 0) {
      return {
        segments: finalizeSegments(tableItems, { videoDurationSec, useDictionary }),
        detectedFormat: 'markdown-table'
      };
    }
  }

  // 4. Inline or Header Range / Single Timestamp lines:
  // Examples:
  // "Đoạn 1 (00:00 đến 00:30): Nội dung..."
  // "[00:00 - 00:15] Nội dung..."
  // "00:00 - 00:15 | Nội dung..."
  // "00:00: Nội dung..."
  const inlineRangeRe = new RegExp(
    `^(?:[-*•]|\\d+[.)]|(?:đoạn|cảnh|phần|scene|segment)\\s*\\d+[:.)\\s-]*)?\\s*[\\[(\\s]*(?:từ\\s*)?(${TIME_TOKEN_RE})${RANGE_SEP_RE}(${TIME_TOKEN_RE})[\\])]?\\s*[:|\\-–—]?\\s*(.*)$`,
    'i'
  );
  const inlineSingleRe = new RegExp(
    `^(?:[-*•]|\\d+[.)])?\\s*[\\[(\\s]*(${TIME_TOKEN_RE})[\\])]?\\s*[:|\\-–—]+\\s*(.+)$`,
    'i'
  );

  const lineItems = [];
  let currentItem = null;

  for (const line of lines) {
    if (/^\d+$/.test(line)) continue; // Standalone block number

    const rm = line.match(inlineRangeRe);
    if (rm) {
      if (currentItem && currentItem.subtitleText.trim()) {
        lineItems.push(currentItem);
      }
      currentItem = {
        startSec: rm[1],
        endSec: rm[2],
        subtitleText: (rm[3] || '').trim()
      };
      continue;
    }

    const sm = line.match(inlineSingleRe);
    if (sm) {
      if (currentItem && currentItem.subtitleText.trim()) {
        lineItems.push(currentItem);
      }
      currentItem = {
        startSec: sm[1],
        endSec: null,
        subtitleText: (sm[2] || '').trim()
      };
      continue;
    }

    if (currentItem) {
      currentItem.subtitleText = currentItem.subtitleText
        ? `${currentItem.subtitleText} ${line}`
        : line;
    }
  }
  if (currentItem && currentItem.subtitleText.trim()) {
    lineItems.push(currentItem);
  }

  if (lineItems.length > 0) {
    return {
      segments: finalizeSegments(lineItems, { videoDurationSec, useDictionary }),
      detectedFormat: 'inline-timestamps'
    };
  }

  // 5. Untimed plain paragraphs fallback: auto-assign sequential time slots across videoDurationSec
  const paragraphs = raw
    .split(/\n{2,}|\n/)
    .map((p) => p.trim())
    .filter(Boolean);

  const weights = paragraphs.map((p) => Math.max(4, p.split(/\s+/).length));
  const totalWeight = weights.reduce((acc, w) => acc + w, 0);
  const totalDur =
    videoDurationSec > 2 ? videoDurationSec : Math.max(5, Number((totalWeight / 2.5).toFixed(1)));

  let cursor = 0;
  const untimedItems = paragraphs.map((p, idx) => {
    const share = (weights[idx] / totalWeight) * totalDur;
    const start = Number(cursor.toFixed(2));
    const end = Number(Math.min(totalDur, cursor + share).toFixed(2));
    cursor = end;
    return { startSec: start, endSec: end, subtitleText: p };
  });

  return {
    segments: finalizeSegments(untimedItems, { videoDurationSec, useDictionary }),
    detectedFormat: 'auto-timed-paragraphs'
  };
}

/**
 * Split long raw scripts into safe ~3800-char batches on blank-line boundaries
 * so Gemini AI parses EVERY SINGLE segment of 30..100+ segment scripts without output truncation.
 */
function splitScriptIntoSafeBatches(rawScript, maxBatchChars = 3800) {
  const blocks = String(rawScript || '')
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);

  if (blocks.length <= 1) {
    // Split on newline groups if script has no double-newlines
    const singleLines = String(rawScript || '').replace(/\r\n/g, '\n').split('\n');
    const out = [];
    let buf = '';
    for (const ln of singleLines) {
      const next = buf ? `${buf}\n${ln}` : ln;
      if (next.length > maxBatchChars && buf) {
        out.push(buf);
        buf = ln;
      } else {
        buf = next;
      }
    }
    if (buf.trim()) out.push(buf);
    return out;
  }

  const batches = [];
  let current = '';
  for (const blk of blocks) {
    const next = current ? `${current}\n\n${blk}` : blk;
    if (next.length > maxBatchChars && current) {
      batches.push(current);
      current = blk;
    } else {
      current = next;
    }
  }
  if (current) batches.push(current);
  return batches;
}

async function callGeminiScriptParserBatch({ modelName, apiKey, batchText, videoDurationSec }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelName)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const systemPrompt = [
    'Bạn là bộ phân tích kịch bản lồng tiếng video chuyên nghiệp.',
    'Người dùng sẽ đưa vào một kịch bản video (có thể ở dạng SRT, bảng, gạch đầu dòng, mốc giờ tự do, JSON hoặc văn xuôi).',
    'YÊU CẦU BẮT BUỘC:',
    '1. Trích xuất ĐẦY ĐỦ 100% TẤT CẢ các đoạn có trong kịch bản theo đúng thứ tự. TUYỆT ĐỐI KHÔNG bỏ sót, KHÔNG gộp đoạn, KHÔNG tóm tắt bất kỳ đoạn nào.',
    '2. Chuyển đổi mốc thời gian sang số giây thực (float), ví dụ "00:01:03,500" -> 63.5, "00:29,200" -> 29.2. Nếu đoạn không ghi endSec thì đặt endSec = null.',
    `3. Nếu kịch bản hoàn toàn không có mốc giờ nào, hãy chia đều hợp lý trong khoảng tổng thời lượng video (${videoDurationSec > 0 ? `${videoDurationSec} giây` : 'ước lượng theo độ dài câu ~2.5 từ/giây'}).`,
    '4. Trả về đúng JSON Array (không bọc markdown), mỗi phần tử gồm:',
    '   - "startSec": số giây bắt đầu (number)',
    '   - "endSec": số giây kết thúc (number hoặc null)',
    '   - "subtitleText": nguyên văn lời thoại sạch để hiển thị phụ đề (giữ nguyên tên riêng/số gọn gàng, bỏ số thứ tự/ký hiệu thừa)',
    '   - "spokenText": lời thoại đã chuẩn hóa chữ số/ký hiệu/% sang chữ tiếng Việt tự nhiên để AI TTS đọc trôi chảy (giữ nguyên 100% ý và câu chữ gốc).'
  ].join('\n');

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(90000),
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: 'user', parts: [{ text: batchText }] }],
      generationConfig: {
        temperature: 0.05,
        responseMimeType: 'application/json'
      }
    })
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.error?.message || `Gemini Parser HTTP ${res.status}`);
    err.httpStatus = res.status;
    err.errorCode = data?.error?.status || '';
    throw err;
  }

  const rawOut =
    data?.candidates?.[0]?.content?.parts
      ?.map((p) => p.text || '')
      .join('')
      .trim() || '';

  const cleanedJson = rawOut
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  let parsed;
  try {
    parsed = JSON.parse(cleanedJson);
  } catch {
    const err = new Error('AI trả về JSON không hợp lệ khi phân tích kịch bản');
    err.httpStatus = 500;
    throw err;
  }

  const arr = Array.isArray(parsed) ? parsed : parsed?.segments || [];
  if (!Array.isArray(arr) || arr.length === 0) {
    const err = new Error('AI không trích xuất được phân đoạn nào');
    err.httpStatus = 500;
    throw err;
  }
  return arr;
}

/**
 * Universal AI + Heuristic Timeline Script Parser.
 * Guarantees 100% of segments are extracted regardless of script format or API quota.
 */
export async function parseTimelineScriptSmart(
  rawScript,
  { mode = 'ai', videoDurationSec = 0, useDictionary = true } = {}
) {
  const heuristic = parseTimelineScriptHeuristic(rawScript, {
    videoDurationSec,
    useDictionary
  });

  if (!String(rawScript || '').trim()) {
    return {
      segments: [],
      detectedFormat: 'empty',
      usedModel: 'none',
      fallbackUsed: false
    };
  }

  if (mode === 'heuristic') {
    return {
      segments: heuristic.segments,
      detectedFormat: heuristic.detectedFormat,
      usedModel: `heuristic:${heuristic.detectedFormat}`,
      fallbackUsed: false
    };
  }

  const batches = splitScriptIntoSafeBatches(rawScript, 3800);
  const candidates = getOrderedTextModels().map((m) => ({
    id: `text:${m}`,
    provider: 'gemini',
    model: m,
    label: m
  }));

  try {
    const allAiItems = [];
    let primaryModel = '';
    const allAttempts = [];

    for (const batchText of batches) {
      const { result, usedModel, attempts } = await executeWithFallback({
        taskType: 'parse_script',
        candidates,
        invokeFn: async (candidate, keyObj) =>
          callGeminiScriptParserBatch({
            modelName: candidate.model,
            apiKey: keyObj.key,
            batchText,
            videoDurationSec
          })
      });
      if (!primaryModel) primaryModel = usedModel.model;
      allAttempts.push(...attempts);
      allAiItems.push(...result);
    }

    const aiSegments = finalizeSegments(allAiItems, { videoDurationSec, useDictionary });

    // Completeness safeguard: if the script was a structured timestamped format (e.g. 37 SRT blocks)
    // and AI somehow dropped segments (< 95% of deterministic count), preserve 100% completeness!
    const structuredFormats = new Set(['srt', 'markdown-table', 'inline-timestamps', 'json']);
    if (
      structuredFormats.has(heuristic.detectedFormat) &&
      heuristic.segments.length >= 3 &&
      aiSegments.length < heuristic.segments.length
    ) {
      // Map AI spokenText improvements onto the complete heuristic timeline by matching startSec
      const merged = heuristic.segments.map((hSeg) => {
        const match = aiSegments.find((a) => Math.abs(a.startSec - hSeg.startSec) < 0.35);
        return match
          ? {
              ...hSeg,
              spokenText: match.spokenText || hSeg.spokenText
            }
          : hSeg;
      });

      return {
        segments: merged,
        detectedFormat: heuristic.detectedFormat,
        usedModel: `${primaryModel} + kiểm toàn vẹn (${merged.length} đoạn)`,
        attempts: allAttempts,
        fallbackUsed: allAttempts.length > batches.length
      };
    }

    return {
      segments: aiSegments,
      detectedFormat: heuristic.detectedFormat || 'ai-parsed',
      usedModel: primaryModel,
      attempts: allAttempts,
      fallbackUsed: allAttempts.length > batches.length
    };
  } catch (err) {
    // Fallback cleanly to deterministic universal parser so parsing NEVER fails
    return {
      segments: heuristic.segments,
      detectedFormat: heuristic.detectedFormat,
      usedModel: `Bộ phân tích đa định dạng (${heuristic.detectedFormat})`,
      attempts: err.attempts || [],
      fallbackUsed: true,
      warning: err.message
    };
  }
}

export function exportSegmentsToSrt(segments = []) {
  return segments
    .map((seg, idx) => {
      const start = formatSecToTimestamp(seg.startSec, { includeMs: true });
      const end = formatSecToTimestamp(seg.endSec, { includeMs: true });
      return `${idx + 1}\n${start} --> ${end}\n${seg.subtitleText || seg.spokenText || ''}`;
    })
    .join('\n\n');
}
