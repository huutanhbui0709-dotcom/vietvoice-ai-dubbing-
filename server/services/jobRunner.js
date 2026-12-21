import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { CACHE_DIR, OUTPUTS_DIR, db } from './db.js';
import { splitTextIntoChunks } from './chunker.js';
import {
  clearCooldownsForModel,
  getOrderedTtsModels,
  isModelFullyCoolingDown
} from './keyRouter.js';
import { synthesizeChunkWithFallback } from './ttsService.js';
import {
  convertBufferToStandardWav,
  exportChunksToZip,
  mergeChunksToMp3
} from './audioProcessor.js';

export const jobEvents = new EventEmitter();
jobEvents.setMaxListeners(100);

// Clean up stale jobs left from abrupt restarts
db.prepare(`
  UPDATE jobs
  SET status = 'failed',
      error_message = 'Tiến trình bị gián đoạn do server khởi động lại.',
      updated_at = ?
  WHERE status IN ('queued', 'processing')
`).run(new Date().toISOString());

function nowIso() {
  return new Date().toISOString();
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function buildChunkCacheKey({
  modelId,
  text,
  voiceId,
  styleId,
  customDirection,
  speed
}) {
  const payload = JSON.stringify({
    v: 3,
    modelId: modelId || 'unknown',
    text,
    voiceId,
    styleId,
    customDirection: (customDirection || '').trim(),
    speed: Number(speed || 1.0).toFixed(2)
  });
  return crypto.createHash('sha256').update(payload).digest('hex');
}

function getCachedChunk(cacheKey) {
  const row = db.prepare('SELECT * FROM chunk_cache WHERE cache_key = ?').get(cacheKey);
  if (!row) return null;
  if (!fs.existsSync(row.file_path)) {
    db.prepare('DELETE FROM chunk_cache WHERE cache_key = ?').run(cacheKey);
    return null;
  }
  db.prepare('UPDATE chunk_cache SET last_used_at = ? WHERE cache_key = ?').run(nowIso(), cacheKey);
  return row;
}

function saveCachedChunk({ cacheKey, filePath, modelId, provider, durationSec }) {
  const now = nowIso();
  db.prepare(`
    INSERT INTO chunk_cache (cache_key, file_path, model_id, provider, duration_sec, created_at, last_used_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(cache_key) DO UPDATE SET
      file_path = excluded.file_path,
      model_id = excluded.model_id,
      provider = excluded.provider,
      duration_sec = excluded.duration_sec,
      last_used_at = excluded.last_used_at
  `).run(cacheKey, filePath, modelId, provider, durationSec, now, now);
}

export function buildChunksForProvider(finalText, _provider, customChunks = null) {
  if (Array.isArray(customChunks) && customChunks.length > 0) {
    return customChunks
      .map((c, idx) => ({
        index: idx,
        text: String(c.text || '').trim(),
        isParagraphEnd: Boolean(c.isParagraphEnd)
      }))
      .filter((c) => c.text.length > 0);
  }

  // Keep paragraph-aligned chunks consistent across preview, synthesis, and ZIP export
  // so every paragraph in the user's video script maps 1-to-1 to a segment MP3.
  return splitTextIntoChunks(finalText, { maxChars: 1200 });
}

function isNonRetryableModelFailure(err) {
  const text = `${err?.message || ''} ${JSON.stringify(err?.attempts || [])}`.toLowerCase();
  return (
    err?.code === 'NO_API_KEYS' ||
    text.includes('limit: 0') ||
    text.includes('per day') ||
    text.includes('daily quota') ||
    text.includes('not found') ||
    text.includes('api_key_invalid') ||
    text.includes('api key not valid') ||
    text.includes('api keys are not supported') ||
    text.includes('expected oauth2') ||
    text.includes('service_disabled') ||
    text.includes('permission_denied') ||
    text.includes('has not been used')
  );
}

export function createAndStartJob({
  workspaceId = '',
  title,
  createdBy = 'Thành viên nội bộ',
  rawText,
  normalizedText,
  voiceId = 'kore',
  styleId = 'natural',
  customDirection = '',
  speed = 1.0,
  pauseMs = 250,
  paragraphPauseMs = 550,
  bitrate = '192k',
  normalizeAudio = true,
  routingStrategy = 'auto',
  skipCache = false,
  customChunks = null
}) {
  const finalText = (normalizedText || rawText || '').trim();
  const initialOrdered = getOrderedTtsModels(routingStrategy);
  const firstProvider = initialOrdered[0]?.provider || 'gemini';
  const chunks = buildChunksForProvider(finalText, firstProvider, customChunks);

  if (chunks.length === 0) {
    throw new Error('Nội dung văn bản trống, không thể tạo giọng đọc.');
  }

  const jobId = crypto.randomUUID();
  const now = nowIso();
  const safeTitle = (title || '').trim() || finalText.slice(0, 50).replace(/\s+/g, ' ') || 'Voiceover';

  db.prepare(`
    INSERT INTO jobs (
      id, workspace_id, title, created_by, status, progress, total_chunks, completed_chunks, cache_hits,
      voice_id, style_id, speed, pause_ms, paragraph_pause_ms, bitrate, normalize_audio,
      routing_strategy, raw_text, normalized_text, chunks_json, char_count, created_at, updated_at
    ) VALUES (?, ?, ?, ?, 'queued', 0, ?, 0, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    jobId,
    String(workspaceId || '').slice(0, 80),
    safeTitle,
    createdBy || 'Thành viên nội bộ',
    chunks.length,
    voiceId,
    styleId,
    Number(speed),
    Number(pauseMs),
    Number(paragraphPauseMs),
    bitrate,
    normalizeAudio ? 1 : 0,
    routingStrategy,
    rawText || finalText,
    finalText,
    JSON.stringify(chunks),
    finalText.length,
    now,
    now
  );

  // Fire async processing without blocking HTTP response
  setImmediate(() => {
    runJob(jobId, { customChunks, customDirection, skipCache }).catch((err) => {
      console.error(`[Job ${jobId}] unhandled error:`, err);
    });
  });

  emitJobsListChanged(jobId);
  return getJobById(jobId);
}

export function emitJobsListChanged(jobId = '') {
  jobEvents.emit('list', { jobId, at: Date.now() });
}

function emitJobUpdate(jobId) {
  const job = getJobById(jobId);
  if (job) {
    jobEvents.emit(`job:${jobId}`, job);
    if (job.status === 'completed' || job.status === 'failed') {
      emitJobsListChanged(jobId);
    }
  }
}

/**
 * Synthesize an entire job with STRICT SINGLE-MODEL CONSISTENCY:
 * Every chunk in the final MP3 is guaranteed to come from the SAME model and voice.
 * If a model fails mid-job (e.g., daily quota exhausted or permanent error), the router
 * cleanly switches the ENTIRE job to the next available model from Chunk 1 instead of
 * stitching mismatched voices together.
 */
export async function runJobWithSingleModelLock({
  job,
  customChunks = null,
  customDirection = '',
  skipCache = false,
  orderedModels = null,
  synthesizeFn = synthesizeChunkWithFallback,
  convertFn = convertBufferToStandardWav,
  onProgress = () => {}
}) {
  const allCandidates = orderedModels || getOrderedTtsModels(job.routing_strategy);
  if (allCandidates.length === 0) {
    throw new Error('Không có model TTS nào được bật trong cấu hình.');
  }

  // Try healthy models first; keep cooling-down ones at the tail as last resort
  const healthy = allCandidates.filter((m) => !isModelFullyCoolingDown(m));
  const cooling = allCandidates.filter((m) => isModelFullyCoolingDown(m));
  const modelQueue = healthy.length > 0 ? [...healthy, ...cooling] : allCandidates;

  const fallbackTrace = [];
  const modelErrors = [];

  for (const candidateModel of modelQueue) {
    const providerChunks = buildChunksForProvider(
      job.normalized_text,
      candidateModel.provider,
      customChunks
    );
    const chunkItems = [];
    let cacheHits = 0;
    let modelSucceeded = true;

    onProgress({
      totalChunks: providerChunks.length,
      completedChunks: 0,
      cacheHits: 0,
      progress: 4,
      modelUsed: `${candidateModel.id} (đang khóa 1 giọng)`,
      fallbackTrace,
      chunkItems
    });

    for (let i = 0; i < providerChunks.length; i++) {
      const chunk = providerChunks[i];
      const cacheKey = buildChunkCacheKey({
        modelId: candidateModel.id,
        text: chunk.text,
        voiceId: job.voice_id,
        styleId: job.style_id,
        customDirection,
        speed: job.speed
      });

      const cached = !skipCache ? getCachedChunk(cacheKey) : null;
      if (cached) {
        cacheHits++;
        chunkItems.push({
          index: i,
          text: chunk.text,
          isParagraphEnd: chunk.isParagraphEnd,
          wavPath: cached.file_path,
          modelId: candidateModel.id,
          durationSec: cached.duration_sec,
          fromCache: true
        });
        fallbackTrace.push({
          chunkIndex: i + 1,
          fromCache: true,
          usedModel: candidateModel.id,
          attempts: []
        });
      } else {
        // Retry transient errors on the SAME locked model before giving up on this model
        let synth = null;
        let lastErr = null;
        const maxSameModelTries = 3;

        for (let tryNum = 0; tryNum < maxSameModelTries; tryNum++) {
          try {
            if (tryNum > 0) {
              clearCooldownsForModel(candidateModel.id);
              await sleep(1500 * tryNum);
            }
            synth = await synthesizeFn({
              text: chunk.text,
              voiceId: job.voice_id,
              styleId: job.style_id,
              customDirection,
              speed: job.speed,
              routingStrategy: job.routing_strategy,
              explicitCandidates: [candidateModel]
            });
            break;
          } catch (err) {
            lastErr = err;
            if (isNonRetryableModelFailure(err)) {
              break;
            }
          }
        }

        if (!synth) {
          modelSucceeded = false;
          const reason = lastErr?.message || 'Model không khả dụng';
          modelErrors.push(`${candidateModel.id}: ${reason}`);
          fallbackTrace.push({
            chunkIndex: i + 1,
            fromCache: false,
            usedModel: candidateModel.id,
            switchedEntireJob: true,
            reason,
            attempts: lastErr?.attempts || []
          });
          break;
        }

        const wavPath = path.join(CACHE_DIR, `${cacheKey}.wav`);
        const speedFactor = synth.result.applyExternalSpeed ? job.speed : 1.0;

        const { durationSec } = await convertFn({
          audioBuffer: synth.result.audioBuffer,
          mimeType: synth.result.mimeType,
          outWavPath: wavPath,
          speedFactor
        });

        saveCachedChunk({
          cacheKey,
          filePath: wavPath,
          modelId: candidateModel.id,
          provider: candidateModel.provider,
          durationSec
        });

        chunkItems.push({
          index: i,
          text: chunk.text,
          isParagraphEnd: chunk.isParagraphEnd,
          wavPath,
          modelId: candidateModel.id,
          durationSec,
          fromCache: false
        });

        fallbackTrace.push({
          chunkIndex: i + 1,
          fromCache: false,
          usedModel: candidateModel.id,
          usedKey: synth.usedKey.label,
          attempts: synth.attempts
        });
      }

      const progress = Math.min(88, Math.round(((i + 1) / providerChunks.length) * 84) + 4);
      onProgress({
        totalChunks: providerChunks.length,
        completedChunks: i + 1,
        cacheHits,
        progress,
        modelUsed: `${candidateModel.id} (${i + 1}/${providerChunks.length})`,
        fallbackTrace,
        chunkItems
      });
    }

    if (modelSucceeded && chunkItems.length === providerChunks.length) {
      return {
        lockedModel: candidateModel,
        chunkItems,
        cacheHits,
        totalChunks: providerChunks.length,
        fallbackTrace
      };
    }
  }

  const err = new Error(
    `Không tìm được model nào hoàn tất trọn vẹn toàn bộ kịch bản với 1 giọng đồng nhất. Chi tiết: ${modelErrors.slice(0, 5).join(' | ')}`
  );
  err.fallbackTrace = fallbackTrace;
  throw err;
}

async function runJob(jobId, { customChunks, customDirection, skipCache }) {
  const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(jobId);
  if (!job) return;

  db.prepare(`UPDATE jobs SET status = 'processing', progress = 2, updated_at = ? WHERE id = ?`).run(
    nowIso(),
    jobId
  );
  emitJobUpdate(jobId);

  let latestTrace = [];

  try {
    const synthesisResult = await runJobWithSingleModelLock({
      job,
      customChunks,
      customDirection,
      skipCache,
      onProgress: ({
        totalChunks,
        completedChunks,
        cacheHits,
        progress,
        modelUsed,
        fallbackTrace,
        chunkItems
      }) => {
        latestTrace = fallbackTrace;
        db.prepare(`
          UPDATE jobs
          SET total_chunks = ?, completed_chunks = ?, cache_hits = ?, progress = ?,
              model_used = ?, fallback_trace_json = ?, chunks_json = ?, updated_at = ?
          WHERE id = ?
        `).run(
          totalChunks,
          completedChunks,
          cacheHits,
          progress,
          modelUsed,
          JSON.stringify(fallbackTrace),
          JSON.stringify(chunkItems),
          nowIso(),
          jobId
        );
        emitJobUpdate(jobId);
      }
    });

    // Merge chunks into final MP3
    db.prepare(`UPDATE jobs SET progress = 92, updated_at = ? WHERE id = ?`).run(nowIso(), jobId);
    emitJobUpdate(jobId);

    const outMp3Path = path.join(OUTPUTS_DIR, `${jobId}.mp3`);
    const merged = await mergeChunksToMp3({
      chunkItems: synthesisResult.chunkItems,
      outMp3Path,
      workDir: OUTPUTS_DIR,
      pauseMs: job.pause_ms,
      paragraphPauseMs: job.paragraph_pause_ms,
      bitrate: job.bitrate,
      normalizeAudio: Boolean(job.normalize_audio)
    });

    const modelSummary = `${synthesisResult.lockedModel.id} (${synthesisResult.totalChunks} đoạn — đồng nhất 1 giọng)`;

    db.prepare(`
      UPDATE jobs
      SET status = 'completed', progress = 100, output_mp3 = ?,
          total_chunks = ?, completed_chunks = ?, cache_hits = ?,
          duration_sec = ?, file_size_bytes = ?, model_used = ?,
          fallback_trace_json = ?, chunks_json = ?, updated_at = ?
      WHERE id = ?
    `).run(
      outMp3Path,
      synthesisResult.totalChunks,
      synthesisResult.totalChunks,
      synthesisResult.cacheHits,
      merged.durationSec,
      merged.fileSizeBytes,
      modelSummary,
      JSON.stringify(synthesisResult.fallbackTrace),
      JSON.stringify(synthesisResult.chunkItems),
      nowIso(),
      jobId
    );
    emitJobUpdate(jobId);
  } catch (err) {
    db.prepare(`
      UPDATE jobs
      SET status = 'failed', error_message = ?, fallback_trace_json = ?, updated_at = ?
      WHERE id = ?
    `).run(
      err.message || 'Lỗi không xác định',
      JSON.stringify(err.fallbackTrace || latestTrace),
      nowIso(),
      jobId
    );
    emitJobUpdate(jobId);
  }
}

export async function ensureJobZip(jobId) {
  const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(jobId);
  if (!job) throw new Error('Không tìm thấy tác vụ.');

  if (job.output_zip && fs.existsSync(job.output_zip)) {
    return job.output_zip;
  }

  const chunkItems = JSON.parse(job.chunks_json || '[]').filter(
    (c) => c.wavPath && fs.existsSync(c.wavPath)
  );
  if (chunkItems.length === 0) {
    throw new Error('Các đoạn âm thanh thành phần không còn trong cache để xuất ZIP.');
  }

  const outZipPath = path.join(OUTPUTS_DIR, `${jobId}.zip`);
  await exportChunksToZip({
    chunkItems,
    outZipPath,
    workDir: OUTPUTS_DIR,
    bitrate: job.bitrate || '192k',
    normalizeAudio: Boolean(job.normalize_audio)
  });

  db.prepare('UPDATE jobs SET output_zip = ?, updated_at = ? WHERE id = ?').run(
    outZipPath,
    nowIso(),
    jobId
  );
  return outZipPath;
}

export function formatJobRow(row) {
  if (!row) return null;
  let chunks = [];
  let fallbackTrace = [];
  try {
    chunks = JSON.parse(row.chunks_json || '[]');
  } catch {}
  try {
    fallbackTrace = JSON.parse(row.fallback_trace_json || '[]');
  } catch {}

  return {
    id: row.id,
    workspaceId: row.workspace_id || '',
    isShared: Boolean(row.is_shared),
    title: row.title,
    createdBy: row.created_by,
    status: row.status,
    progress: row.progress,
    totalChunks: row.total_chunks,
    completedChunks: row.completed_chunks,
    cacheHits: row.cache_hits,
    voiceId: row.voice_id,
    styleId: row.style_id,
    speed: row.speed,
    pauseMs: row.pause_ms,
    paragraphPauseMs: row.paragraph_pause_ms,
    bitrate: row.bitrate,
    normalizeAudio: Boolean(row.normalize_audio),
    routingStrategy: row.routing_strategy,
    rawText: row.raw_text,
    normalizedText: row.normalized_text,
    chunks: chunks.map((c) => ({
      index: c.index,
      text: c.text,
      isParagraphEnd: c.isParagraphEnd,
      modelId: c.modelId || null,
      durationSec: c.durationSec || 0,
      fromCache: Boolean(c.fromCache)
    })),
    modelUsed: row.model_used,
    fallbackTrace,
    hasMp3: Boolean(row.output_mp3 && fs.existsSync(row.output_mp3)),
    durationSec: row.duration_sec,
    fileSizeBytes: row.file_size_bytes,
    charCount: row.char_count,
    errorMessage: row.error_message,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

export function getJobById(jobId) {
  const row = db.prepare('SELECT * FROM jobs WHERE id = ?').get(jobId);
  return formatJobRow(row);
}

const SUMMARY_JOB_COLS = `
  id, workspace_id, is_shared, title, created_by, status, progress,
  total_chunks, completed_chunks, cache_hits, voice_id, style_id, speed,
  pause_ms, paragraph_pause_ms, bitrate, normalize_audio, routing_strategy,
  raw_text, normalized_text, model_used, output_mp3, duration_sec,
  file_size_bytes, char_count, error_message, created_at, updated_at
`;

export function listJobs({ search = '', limit = 40, workspaceId = '' } = {}) {
  const q = `%${search.trim()}%`;
  if (workspaceId) {
    if (search.trim()) {
      const rows = db
        .prepare(
          `SELECT ${SUMMARY_JOB_COLS} FROM jobs WHERE (workspace_id = ? OR is_shared = 1) AND (title LIKE ? OR raw_text LIKE ? OR created_by LIKE ?) ORDER BY created_at DESC LIMIT ?`
        )
        .all(workspaceId, q, q, q, limit);
      return rows.map(formatJobRow);
    }
    const rows = db
      .prepare(
        `SELECT ${SUMMARY_JOB_COLS} FROM jobs WHERE (workspace_id = ? OR is_shared = 1) ORDER BY created_at DESC LIMIT ?`
      )
      .all(workspaceId, limit);
    return rows.map(formatJobRow);
  }
  if (search.trim()) {
    const rows = db
      .prepare(
        `SELECT ${SUMMARY_JOB_COLS} FROM jobs WHERE title LIKE ? OR raw_text LIKE ? OR created_by LIKE ? ORDER BY created_at DESC LIMIT ?`
      )
      .all(q, q, q, limit);
    return rows.map(formatJobRow);
  }
  const rows = db
    .prepare(`SELECT ${SUMMARY_JOB_COLS} FROM jobs ORDER BY created_at DESC LIMIT ?`)
    .all(limit);
  return rows.map(formatJobRow);
}

export function deleteJob(jobId) {
  const row = db.prepare('SELECT * FROM jobs WHERE id = ?').get(jobId);
  if (!row) return false;
  if (row.output_mp3 && fs.existsSync(row.output_mp3)) {
    fs.promises.unlink(row.output_mp3).catch(() => {});
  }
  if (row.output_zip && fs.existsSync(row.output_zip)) {
    fs.promises.unlink(row.output_zip).catch(() => {});
  }
  db.prepare('DELETE FROM jobs WHERE id = ?').run(jobId);
  emitJobsListChanged(jobId);
  return true;
}

export function clearAudioCache() {
  const rows = db.prepare('SELECT file_path FROM chunk_cache').all();
  for (const r of rows) {
    if (r.file_path && fs.existsSync(r.file_path)) {
      fs.promises.unlink(r.file_path).catch(() => {});
    }
  }
  db.prepare('DELETE FROM chunk_cache').run();
  return rows.length;
}
