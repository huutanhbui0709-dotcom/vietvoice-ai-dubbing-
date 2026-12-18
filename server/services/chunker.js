import mammoth from 'mammoth';

/**
 * Parse .srt subtitle text by stripping sequence indices and timestamp lines,
 * merging adjacent lines cleanly into readable paragraphs.
 */
export function parseSrtToText(srtContent) {
  const blocks = String(srtContent || '')
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/);

  const linesOut = [];
  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) continue;

    const filtered = lines.filter((line, idx) => {
      if (idx === 0 && /^\d+$/.test(line)) return false;
      if (/^\d{2}:\d{2}:\d{2}[,.]\d{3}\s*-->\s*\d{2}:\d{2}:\d{2}[,.]\d{3}/.test(line)) {
        return false;
      }
      return true;
    });

    if (filtered.length > 0) {
      linesOut.push(filtered.join(' '));
    }
  }
  return linesOut.join('\n\n');
}

export async function extractTextFromUploadedFile(file) {
  if (!file || !file.buffer) {
    throw new Error('Không tìm thấy dữ liệu file tải lên.');
  }
  const originalName = (file.originalname || '').toLowerCase();

  if (originalName.endsWith('.docx')) {
    const result = await mammoth.extractRawText({ buffer: file.buffer });
    return (result.value || '').trim();
  }

  const text = file.buffer.toString('utf8').replace(/^\uFEFF/, '');
  if (originalName.endsWith('.srt')) {
    return parseSrtToText(text);
  }
  return text.trim();
}

/**
 * Split Vietnamese text into natural speaking chunks respecting paragraph and sentence boundaries.
 * Each chunk stays small enough for steady prosody on Gemini TTS and within Cloud TTS limits.
 */
export function splitTextIntoChunks(text, { maxChars = 1200 } = {}) {
  const normalized = String(text || '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .trim();

  if (!normalized) return [];

  const paragraphs = normalized
    .split(/\n{2,}/)
    .map((p) => p.replace(/\n+/g, ' ').trim())
    .filter(Boolean);

  const chunks = [];

  for (let pIdx = 0; pIdx < paragraphs.length; pIdx++) {
    const paragraph = paragraphs[pIdx];
    const sentences = splitIntoSentences(paragraph);
    let current = '';

    for (const sentence of sentences) {
      if (sentence.length > maxChars) {
        if (current) {
          chunks.push({ text: current.trim(), isParagraphEnd: false });
          current = '';
        }
        const subParts = splitLongSentence(sentence, maxChars);
        for (let i = 0; i < subParts.length; i++) {
          const isLastSub = i === subParts.length - 1;
          chunks.push({
            text: subParts[i].trim(),
            isParagraphEnd: false,
            _pendingParaEnd: isLastSub
          });
        }
        continue;
      }

      const candidate = current ? `${current} ${sentence}` : sentence;
      if (candidate.length <= maxChars) {
        current = candidate;
      } else {
        if (current) {
          chunks.push({ text: current.trim(), isParagraphEnd: false });
        }
        current = sentence;
      }
    }

    if (current) {
      chunks.push({ text: current.trim(), isParagraphEnd: true });
    } else if (chunks.length > 0 && chunks[chunks.length - 1]._pendingParaEnd) {
      chunks[chunks.length - 1].isParagraphEnd = true;
    }
  }

  return chunks.map((c, idx) => ({
    index: idx,
    text: c.text,
    isParagraphEnd: Boolean(c.isParagraphEnd)
  }));
}

/**
 * Group adjacent paragraphs together up to `maxChars` while preserving `\n\n` breaks inside chunks.
 * Ideal for generative TTS models (Gemini TTS) so a long script requires far fewer API calls
 * and maintains much steadier voice tone/accent across consecutive paragraphs.
 */
export function groupParagraphsIntoChunks(text, { maxChars = 1500 } = {}) {
  const baseChunks = splitTextIntoChunks(text, { maxChars });
  if (baseChunks.length <= 1) return baseChunks;

  const grouped = [];
  let current = null;

  for (const ch of baseChunks) {
    if (!current) {
      current = { text: ch.text, isParagraphEnd: ch.isParagraphEnd };
      continue;
    }

    const sep = current.isParagraphEnd ? '\n\n' : ' ';
    const candidate = `${current.text}${sep}${ch.text}`;
    if (candidate.length <= maxChars) {
      current = {
        text: candidate,
        isParagraphEnd: ch.isParagraphEnd
      };
    } else {
      grouped.push(current);
      current = { text: ch.text, isParagraphEnd: ch.isParagraphEnd };
    }
  }

  if (current) grouped.push(current);

  return grouped.map((c, idx) => ({
    index: idx,
    text: c.text,
    isParagraphEnd: Boolean(c.isParagraphEnd)
  }));
}

function splitIntoSentences(paragraph) {
  // Split after . ! ? … ; followed by space, while avoiding splitting decimal numbers or common abbreviations
  const raw = paragraph.split(/(?<=[.!?…;])\s+(?=[\p{L}\p{N}"“(\[])/u);
  return raw.map((s) => s.trim()).filter(Boolean);
}

function splitLongSentence(sentence, maxChars) {
  const clauses = sentence.split(/(?<=[,:—–-])\s+/);
  const out = [];
  let current = '';

  for (const clause of clauses) {
    const next = current ? `${current} ${clause}` : clause;
    if (next.length <= maxChars) {
      current = next;
    } else {
      if (current) out.push(current);
      if (clause.length <= maxChars) {
        current = clause;
      } else {
        // Fallback word-level split
        const words = clause.split(/\s+/);
        let wordBuf = '';
        for (const w of words) {
          const wNext = wordBuf ? `${wordBuf} ${w}` : w;
          if (wNext.length <= maxChars) {
            wordBuf = wNext;
          } else {
            if (wordBuf) out.push(wordBuf);
            wordBuf = w;
          }
        }
        current = wordBuf;
      }
    }
  }
  if (current) out.push(current);
  return out;
}

export function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Convert plain text into natural-paced SSML for Google Cloud Neural2 / Wavenet / Standard voices.
 */
export function buildVietnameseSsml(text) {
  const escaped = escapeXml(text.trim());
  const withBreaks = escaped
    .replace(/\.\.\.|…/g, '<break time="420ms"/>')
    .replace(/([.!?])\s+/g, '$1<break time="300ms"/> ')
    .replace(/([,;:])\s+/g, '$1<break time="160ms"/> ');

  return `<speak>${withBreaks}</speak>`;
}
