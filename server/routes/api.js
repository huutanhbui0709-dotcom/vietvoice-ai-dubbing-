import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';
import multer from 'multer';
import {
  DEFAULT_TEXT_MODELS,
  DEFAULT_TTS_MODELS,
  STYLE_PRESETS,
  VOICES
} from '../config/defaults.js';
import {
  CACHE_DIR,
  canManageWorkspaceItem,
  db,
  getApiKeys,
  getDictionaryEntries,
  getRequestMember,
  getRequestWorkspaceId,
  getRouterLogs,
  getSetting,
  isWorkspaceOwner,
  loginOrRegisterMember,
  setSetting
} from '../services/db.js';
import {
  clearCooldownsForKey,
  clearRouterState,
  getModelHealthSnapshot,
  probeConfiguredKeys
} from '../services/keyRouter.js';
import {
  buildAttachmentHeader,
  decodeMulterFilename,
  sanitizeDownloadFilename
} from '../services/filenameUtils.js';
import { extractTextFromUploadedFile, splitTextIntoChunks } from '../services/chunker.js';
import { normalizeTextSmart } from '../services/textNormalizer.js';
import { synthesizeChunkWithFallback } from '../services/ttsService.js';
import { convertBufferToStandardWav, convertWavToMp3 } from '../services/audioProcessor.js';
import {
  clearAudioCache,
  createAndStartJob,
  deleteJob,
  emitJobsListChanged,
  ensureJobZip,
  getJobById,
  jobEvents,
  listJobs
} from '../services/jobRunner.js';
import videoRoutes from './videoRoutes.js';

const router = express.Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }
});

function getEffectiveAccessCode() {
  const dbCode = getSetting('team_access_code', '');
  if (typeof dbCode === 'string' && dbCode.trim()) return dbCode.trim();
  return (process.env.TEAM_ACCESS_CODE || '').trim();
}

function requireTeamAccess(req, res, next) {
  const expected = getEffectiveAccessCode();
  if (!expected) return next();

  const provided =
    req.headers['x-team-code'] ||
    (typeof req.query.code === 'string' ? req.query.code : '');

  if (provided === expected) return next();

  return res.status(401).json({
    error: 'Yêu cầu mã truy cập nội bộ hợp lệ.',
    requireAuth: true
  });
}

router.get('/health', (_req, res) => {
  res.json({ ok: true, time: new Date().toISOString() });
});

router.get('/auth/status', (req, res) => {
  const expected = getEffectiveAccessCode();
  if (!expected) {
    return res.json({ required: false, authenticated: true });
  }
  const provided = req.headers['x-team-code'] || '';
  return res.json({
    required: true,
    authenticated: provided === expected
  });
});

router.post('/auth/verify', (req, res) => {
  const expected = getEffectiveAccessCode();
  if (!expected) {
    return res.json({ ok: true, required: false });
  }
  const provided = String(req.body?.code || '').trim();
  if (provided === expected) {
    return res.json({ ok: true });
  }
  return res.status(401).json({ ok: false, error: 'Mã truy cập nội bộ không đúng.' });
});

function buildBootstrapPayload() {
  const keys = getApiKeys({ includeRaw: false });
  const enabledKeysCount = keys.filter((k) => k.enabled).length;
  const models = getModelHealthSnapshot();

  return {
    voices: VOICES,
    styles: STYLE_PRESETS,
    routingStrategy: getSetting('routing_strategy', 'auto'),
    models,
    keysCount: keys.length,
    enabledKeysCount,
    discoveredModels: getSetting('discovered_models', {
      geminiTts: [],
      geminiText: [],
      cloudVoices: [],
      lastProbedAt: null
    })
  };
}

// Single-roundtrip startup endpoint combining auth/status + member/me + bootstrap
router.get('/init', (req, res) => {
  const expected = getEffectiveAccessCode();
  const provided =
    req.headers['x-team-code'] ||
    (typeof req.query.code === 'string' ? req.query.code : '');
  const authenticated = !expected || provided === expected;
  if (!authenticated) {
    return res.json({
      auth: { required: true, authenticated: false },
      member: null,
      bootstrap: null
    });
  }
  return res.json({
    auth: { required: Boolean(expected), authenticated: true },
    member: getRequestMember(req),
    bootstrap: buildBootstrapPayload()
  });
});

// All endpoints below require team access if configured
router.use(requireTeamAccess);

router.get('/member/me', (req, res) => {
  res.json({ member: getRequestMember(req) });
});

router.post('/member/login', (req, res) => {
  try {
    const result = loginOrRegisterMember({
      name: req.body?.name,
      pin: req.body?.pin,
      legacyWorkspaceId: req.body?.legacyWorkspaceId || ''
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message || 'Không thể đăng nhập tài khoản nội bộ.' });
  }
});

router.get('/bootstrap', (_req, res) => {
  res.json(buildBootstrapPayload());
});

router.post('/upload-text', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'Vui lòng chọn file (.txt, .md, .docx, .srt).' });
    }
    const decodedName = decodeMulterFilename(req.file.originalname);
    const text = await extractTextFromUploadedFile({ ...req.file, originalname: decodedName });
    if (!text) {
      return res.status(400).json({ error: 'Không trích xuất được nội dung chữ từ file này.' });
    }
    const baseName = path.basename(decodedName, path.extname(decodedName));
    const chunks = splitTextIntoChunks(text);
    res.json({
      title: baseName,
      filename: decodedName,
      text,
      charCount: text.length,
      chunks
    });
  } catch (err) {
    res.status(400).json({ error: err.message || 'Không thể đọc file tải lên.' });
  }
});

router.post('/preview-chunks', (req, res) => {
  const text = String(req.body?.text || '');
  const maxChars = Math.max(200, Math.min(2400, Number(req.body?.maxChars || 1200)));
  const chunks = splitTextIntoChunks(text, { maxChars });
  res.json({ chunks, totalChunks: chunks.length });
});

router.post('/normalize', async (req, res) => {
  try {
    const rawText = String(req.body?.text || '');
    const mode = req.body?.mode === 'rules' ? 'rules' : 'ai';
    const useDictionary = req.body?.useDictionary !== false;

    if (!rawText.trim()) {
      return res.status(400).json({ error: 'Văn bản trống.' });
    }

    const result = await normalizeTextSmart(rawText, { mode, useDictionary });
    const chunks = splitTextIntoChunks(result.normalizedText);
    res.json({ ...result, chunks });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Lỗi chuẩn hóa văn bản.' });
  }
});

router.post('/preview-voice', async (req, res) => {
  const tmpId = crypto.randomUUID();
  const tmpWav = path.join(CACHE_DIR, `preview_${tmpId}.wav`);
  const tmpMp3 = path.join(CACHE_DIR, `preview_${tmpId}.mp3`);

  try {
    const sampleText = String(
      req.body?.text ||
        'Xin chào, đây là bản nghe thử giọng đọc tiếng Việt tự nhiên từ hệ thống nội bộ.'
    )
      .trim()
      .slice(0, 500);

    const voiceId = req.body?.voiceId || 'kore';
    const styleId = req.body?.styleId || 'natural';
    const customDirection = req.body?.customDirection || '';
    const speed = Number(req.body?.speed || 1.0);
    const routingStrategy = req.body?.routingStrategy || null;

    let explicitCandidates = null;
    if (req.body?.forceModelId) {
      const all = getSetting('tts_models', DEFAULT_TTS_MODELS);
      const match = all.find((m) => m.id === req.body.forceModelId);
      if (match) explicitCandidates = [match];
    }

    const synth = await synthesizeChunkWithFallback({
      text: sampleText,
      voiceId,
      styleId,
      customDirection,
      speed,
      routingStrategy,
      explicitCandidates
    });

    const speedFactor = synth.result.applyExternalSpeed ? speed : 1.0;
    await convertBufferToStandardWav({
      audioBuffer: synth.result.audioBuffer,
      mimeType: synth.result.mimeType,
      outWavPath: tmpWav,
      speedFactor
    });
    await convertWavToMp3({
      wavPath: tmpWav,
      outMp3Path: tmpMp3,
      bitrate: '192k',
      normalizeAudio: true
    });

    const mp3Bytes = await fs.promises.readFile(tmpMp3);
    res.json({
      audioBase64: mp3Bytes.toString('base64'),
      mimeType: 'audio/mpeg',
      usedModel: synth.usedModel.id,
      usedModelLabel: synth.usedModel.label,
      usedKeyLabel: synth.usedKey.label,
      attempts: synth.attempts
    });
  } catch (err) {
    res.status(err.code === 'NO_API_KEYS' ? 400 : 502).json({
      error: err.message,
      attempts: err.attempts || []
    });
  } finally {
    fs.promises.unlink(tmpWav).catch(() => {});
    fs.promises.unlink(tmpMp3).catch(() => {});
  }
});

// --- Jobs (scoped per browser workspace_id; shared jobs are visible & collaborative) ---
function withJobManage(job, req) {
  if (!job) return job;
  return {
    ...job,
    canManage: canManageWorkspaceItem(
      { workspace_id: job.workspaceId, is_shared: job.isShared ? 1 : 0 },
      req
    )
  };
}

router.param('jobId', (req, res, next, jobId) => {
  const row = db.prepare('SELECT id, workspace_id, is_shared FROM jobs WHERE id = ?').get(jobId);
  const allowed =
    req.method === 'DELETE'
      ? canManageWorkspaceItem(row, req)
      : isWorkspaceOwner(row, req, { allowShared: true });
  if (row && !allowed) {
    return res.status(404).json({ error: 'Không tìm thấy tác vụ.' });
  }
  next();
});

router.post('/jobs', (req, res) => {
  try {
    const body = req.body || {};
    const member = getRequestMember(req);
    const workspaceId = getRequestWorkspaceId(req);
    const job = createAndStartJob({
      workspaceId,
      title: body.title,
      createdBy: member?.displayName || body.createdBy || 'Thành viên nội bộ',
      rawText: body.rawText || body.text || '',
      normalizedText: body.normalizedText || body.text || '',
      voiceId: body.voiceId || 'kore',
      styleId: body.styleId || 'natural',
      customDirection: body.customDirection || '',
      speed: Number(body.speed || 1.0),
      pauseMs: Number(body.pauseMs ?? 250),
      paragraphPauseMs: Number(body.paragraphPauseMs ?? 550),
      bitrate: ['128k', '192k', '320k'].includes(body.bitrate) ? body.bitrate : '192k',
      normalizeAudio: body.normalizeAudio !== false,
      routingStrategy: body.routingStrategy || getSetting('routing_strategy', 'auto'),
      skipCache: Boolean(body.skipCache),
      customChunks: Array.isArray(body.customChunks) ? body.customChunks : null
    });

    res.status(201).json({ job: withJobManage(job, req) });
  } catch (err) {
    res.status(400).json({ error: err.message || 'Không thể tạo tác vụ.' });
  }
});

router.get('/jobs', (req, res) => {
  const workspaceId = getRequestWorkspaceId(req);
  const search = String(req.query.q || '');
  const limit = Math.min(100, Math.max(1, Number(req.query.limit || 40)));
  res.json({ jobs: listJobs({ search, limit, workspaceId }).map((j) => withJobManage(j, req)) });
});

router.get('/jobs/events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  res.write(`data: ${JSON.stringify({ type: 'connected', at: Date.now() })}\n\n`);

  const listener = (payload) => {
    res.write(`data: ${JSON.stringify({ type: 'list', ...payload })}\n\n`);
  };
  const heartbeat = setInterval(() => {
    res.write(': ping\n\n');
  }, 15000);

  jobEvents.on('list', listener);
  req.on('close', () => {
    clearInterval(heartbeat);
    jobEvents.off('list', listener);
  });
});

router.get('/jobs/:jobId', (req, res) => {
  const job = getJobById(req.params.jobId);
  if (!job) return res.status(404).json({ error: 'Không tìm thấy tác vụ.' });
  res.json({ job: withJobManage(job, req) });
});

router.get('/jobs/:jobId/stream', (req, res) => {
  const jobId = req.params.jobId;
  const current = getJobById(jobId);
  if (!current) return res.status(404).json({ error: 'Không tìm thấy tác vụ.' });

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const send = (payload) => {
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  };

  send(current);
  if (current.status === 'completed' || current.status === 'failed') {
    res.end();
    return;
  }

  const listener = (updated) => {
    send(updated);
    if (updated.status === 'completed' || updated.status === 'failed') {
      cleanup();
      res.end();
    }
  };

  const heartbeat = setInterval(() => {
    res.write(': ping\n\n');
  }, 15000);

  const cleanup = () => {
    clearInterval(heartbeat);
    jobEvents.off(`job:${jobId}`, listener);
  };

  jobEvents.on(`job:${jobId}`, listener);
  req.on('close', cleanup);
});

router.get('/jobs/:jobId/mp3', (req, res) => {
  const row = db.prepare('SELECT title, output_mp3 FROM jobs WHERE id = ?').get(req.params.jobId);
  if (!row || !row.output_mp3 || !fs.existsSync(row.output_mp3)) {
    return res.status(404).json({ error: 'File MP3 chưa sẵn sàng hoặc đã bị xóa.' });
  }

  const download = req.query.download === '1';
  res.setHeader('Content-Type', 'audio/mpeg');
  if (!download) {
    res.setHeader('Cache-Control', 'private, max-age=3600');
  }
  if (download) {
    res.setHeader(
      'Content-Disposition',
      buildAttachmentHeader(sanitizeDownloadFilename(row.title, '.mp3'))
    );
  }
  res.sendFile(path.resolve(row.output_mp3));
});

router.get('/jobs/:jobId/zip', async (req, res) => {
  try {
    const row = db.prepare('SELECT title FROM jobs WHERE id = ?').get(req.params.jobId);
    if (!row) return res.status(404).json({ error: 'Không tìm thấy tác vụ.' });

    const zipPath = await ensureJobZip(req.params.jobId);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader(
      'Content-Disposition',
      buildAttachmentHeader(sanitizeDownloadFilename(row.title, '_doan_tach_roi.zip'))
    );
    res.sendFile(path.resolve(zipPath));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.patch('/jobs/:jobId/share', (req, res) => {
  const row = db
    .prepare('SELECT id, workspace_id, is_shared FROM jobs WHERE id = ?')
    .get(req.params.jobId);
  if (!row) return res.status(404).json({ error: 'Không tìm thấy tác vụ.' });
  if (!canManageWorkspaceItem(row, req)) {
    return res.status(403).json({ error: 'Chỉ người tạo mới có thể bật/tắt chia sẻ mục này.' });
  }
  const isShared = req.body?.isShared ? 1 : 0;
  db.prepare('UPDATE jobs SET is_shared = ?, updated_at = ? WHERE id = ?').run(
    isShared,
    new Date().toISOString(),
    req.params.jobId
  );
  emitJobsListChanged(req.params.jobId);
  res.json({ job: withJobManage(getJobById(req.params.jobId), req) });
});

router.delete('/jobs/:jobId', (req, res) => {
  const ok = deleteJob(req.params.jobId);
  if (!ok) return res.status(404).json({ error: 'Không tìm thấy tác vụ.' });
  res.json({ ok: true });
});

// --- Dictionary ---
router.get('/dictionary', (_req, res) => {
  res.json({ entries: getDictionaryEntries() });
});

router.post('/dictionary', (req, res) => {
  const term = String(req.body?.term || '').trim();
  const replacement = String(req.body?.replacement ?? '').trim();
  const isRegex = req.body?.is_regex ? 1 : 0;
  const enabled = req.body?.enabled === false ? 0 : 1;
  const note = String(req.body?.note || '').trim();

  if (!term || !replacement) {
    return res.status(400).json({ error: 'Cần nhập đầy đủ từ gốc và cách đọc thay thế.' });
  }

  const info = db
    .prepare(
      'INSERT INTO dictionary_entries (term, replacement, is_regex, enabled, note, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    )
    .run(term, replacement, isRegex, enabled, note, new Date().toISOString());

  const created = db.prepare('SELECT * FROM dictionary_entries WHERE id = ?').get(info.lastInsertRowid);
  res.status(201).json({ entry: created });
});

router.put('/dictionary/:id', (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM dictionary_entries WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Không tìm thấy mục từ điển.' });

  const term = req.body?.term !== undefined ? String(req.body.term).trim() : existing.term;
  const replacement =
    req.body?.replacement !== undefined ? String(req.body.replacement).trim() : existing.replacement;
  const isRegex = req.body?.is_regex !== undefined ? (req.body.is_regex ? 1 : 0) : existing.is_regex;
  const enabled = req.body?.enabled !== undefined ? (req.body.enabled ? 1 : 0) : existing.enabled;
  const note = req.body?.note !== undefined ? String(req.body.note).trim() : existing.note;

  db.prepare(
    'UPDATE dictionary_entries SET term = ?, replacement = ?, is_regex = ?, enabled = ?, note = ? WHERE id = ?'
  ).run(term, replacement, isRegex, enabled, note, id);

  const updated = db.prepare('SELECT * FROM dictionary_entries WHERE id = ?').get(id);
  res.json({ entry: updated });
});

router.delete('/dictionary/:id', (req, res) => {
  db.prepare('DELETE FROM dictionary_entries WHERE id = ?').run(Number(req.params.id));
  res.json({ ok: true });
});

// --- Settings, API Keys & Multi-Model Router ---
router.get('/settings', (_req, res) => {
  const cacheCount = db.prepare('SELECT COUNT(*) AS cnt FROM chunk_cache').get().cnt;
  const jobsCount = db.prepare('SELECT COUNT(*) AS cnt FROM jobs').get().cnt;

  res.json({
    apiKeys: getApiKeys({ includeRaw: false }),
    ttsModels: getModelHealthSnapshot(),
    textModels: getSetting('text_models', DEFAULT_TEXT_MODELS),
    routingStrategy: getSetting('routing_strategy', 'auto'),
    discoveredModels: getSetting('discovered_models', {
      geminiTts: [],
      geminiText: [],
      cloudVoices: [],
      lastProbedAt: null
    }),
    teamAccessEnabled: Boolean(getEffectiveAccessCode()),
    stats: { cacheCount, jobsCount },
    routerLogs: getRouterLogs(60)
  });
});

router.post('/settings/keys', (req, res) => {
  const current = getApiKeys({ includeRaw: true });
  const labelPrefix = String(req.body?.label || '').trim();
  const rawInput = String(req.body?.key || req.body?.keysText || '');

  const parsedKeys = rawInput
    .split(/[\n,;]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 10);

  if (parsedKeys.length === 0) {
    return res.status(400).json({ error: 'API Key không hợp lệ hoặc quá ngắn.' });
  }

  let added = 0;
  for (const rawKey of parsedKeys) {
    if (current.some((k) => k.key === rawKey)) continue;
    const idx = current.length + 1;
    current.push({
      id: crypto.randomUUID(),
      label:
        parsedKeys.length === 1 && labelPrefix
          ? labelPrefix
          : `${labelPrefix || 'Google Key'} #${idx}`,
      key: rawKey,
      enabled: true,
      source: 'ui',
      addedAt: new Date().toISOString()
    });
    added++;
  }

  setSetting('api_keys', current);
  clearRouterState();
  res.json({ added, apiKeys: getApiKeys({ includeRaw: false }) });
});

router.patch('/settings/keys/:id', (req, res) => {
  const current = getApiKeys({ includeRaw: true });
  const target = current.find((k) => k.id === req.params.id);
  if (!target) return res.status(404).json({ error: 'Không tìm thấy API Key.' });

  if (req.body?.label !== undefined) {
    target.label = String(req.body.label).trim() || target.label;
  }
  if (req.body?.enabled !== undefined) {
    target.enabled = Boolean(req.body.enabled);
  }

  setSetting('api_keys', current);
  clearCooldownsForKey(target.id);
  res.json({ apiKeys: getApiKeys({ includeRaw: false }) });
});

router.delete('/settings/keys/:id', (req, res) => {
  const current = getApiKeys({ includeRaw: true });
  const filtered = current.filter((k) => k.id !== req.params.id);
  setSetting('api_keys', filtered);
  clearCooldownsForKey(req.params.id);
  res.json({ apiKeys: getApiKeys({ includeRaw: false }) });
});

router.post('/settings/probe', async (_req, res) => {
  try {
    const report = await probeConfiguredKeys({ autoMergeNewModels: true });
    res.json({
      ...report,
      ttsModels: getModelHealthSnapshot(),
      textModels: getSetting('text_models', DEFAULT_TEXT_MODELS)
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.put('/settings/models', (req, res) => {
  if (Array.isArray(req.body?.ttsModels)) {
    const cleaned = req.body.ttsModels
      .filter((m) => m && m.id && m.provider && m.model)
      .map((m) => ({
        id: String(m.id),
        provider: ['cloud', 'edge'].includes(m.provider) ? m.provider : 'gemini',
        model: String(m.model).trim(),
        label: String(m.label || m.model).trim(),
        tier: String(m.tier || 'Tùy chỉnh'),
        enabled: m.enabled !== false,
        notes: String(m.notes || '')
      }));
    if (cleaned.length > 0) {
      setSetting('tts_models', cleaned);
    }
  }

  if (req.body?.addCustomModel?.model) {
    const custom = req.body.addCustomModel;
    const provider = custom.provider === 'cloud' ? 'cloud' : 'gemini';
    const modelName = String(custom.model).trim();
    const id = `${provider}:${modelName}`;
    const existing = getSetting('tts_models', DEFAULT_TTS_MODELS);
    if (!existing.some((m) => m.id === id)) {
      existing.unshift({
        id,
        provider,
        model: modelName,
        label: String(custom.label || modelName).trim(),
        tier: 'Tùy chỉnh',
        enabled: true,
        notes: 'Model do quản trị viên thêm thủ công.'
      });
      setSetting('tts_models', existing);
    }
  }

  if (Array.isArray(req.body?.textModels)) {
    const textModels = req.body.textModels.map((s) => String(s).trim()).filter(Boolean);
    if (textModels.length > 0) setSetting('text_models', textModels);
  }

  if (req.body?.routingStrategy) {
    const valid = ['auto', 'edge_first', 'gemini_first', 'cloud_first'];
    if (valid.includes(req.body.routingStrategy)) {
      setSetting('routing_strategy', req.body.routingStrategy);
    }
  }

  res.json({
    ttsModels: getModelHealthSnapshot(),
    textModels: getSetting('text_models', DEFAULT_TEXT_MODELS),
    routingStrategy: getSetting('routing_strategy', 'auto')
  });
});

router.post('/settings/models/reset', (_req, res) => {
  setSetting('tts_models', DEFAULT_TTS_MODELS);
  setSetting('text_models', DEFAULT_TEXT_MODELS);
  setSetting('routing_strategy', 'auto');
  clearRouterState();
  res.json({
    ttsModels: getModelHealthSnapshot(),
    textModels: DEFAULT_TEXT_MODELS,
    routingStrategy: 'auto'
  });
});

router.post('/settings/clear-cooldowns', (_req, res) => {
  clearRouterState();
  res.json({ ok: true, ttsModels: getModelHealthSnapshot() });
});

router.post('/settings/clear-cache', (_req, res) => {
  const cleared = clearAudioCache();
  res.json({ ok: true, cleared });
});

router.put('/settings/access-code', (req, res) => {
  const code = String(req.body?.code || '').trim();
  setSetting('team_access_code', code);
  res.json({ ok: true, teamAccessEnabled: Boolean(getEffectiveAccessCode()) });
});

router.use('/video-projects', videoRoutes);

export default router;
