import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';
import multer from 'multer';
import {
  OUTPUTS_DIR,
  UPLOADS_DIR,
  canManageWorkspaceItem,
  db,
  getRequestMember,
  getRequestWorkspaceId,
  isWorkspaceOwner
} from '../services/db.js';
import {
  buildAttachmentHeader,
  decodeMulterFilename,
  sanitizeDownloadFilename
} from '../services/filenameUtils.js';
import { exportSegmentsToSrt, parseTimelineScriptSmart } from '../services/scriptParser.js';
import {
  DEFAULT_EDITOR_CONFIG,
  computeTimelineSchedule,
  deleteVideoProject,
  emitProjectUpdate,
  emitVideoListChanged,
  enqueueVideoSynthesis,
  exportVideoProjectCapCutZip,
  getEditedTimelineDurationSec,
  getVideoProjectById,
  hydrateSegmentsFromCache,
  listVideoProjects,
  probeVideoMetadata,
  renderVideoProjectMp4,
  scheduleFileCleanup,
  syncMasterVoiceForProject,
  videoEvents
} from '../services/videoStudioService.js';

const router = express.Router();

const diskUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname || '') || '.mp4';
      cb(null, `upload_${crypto.randomUUID()}${ext}`);
    }
  }),
  limits: { fileSize: 1500 * 1024 * 1024 } // up to 1.5 GB video
});

function nowIso() {
  return new Date().toISOString();
}

function safeDownloadFilename(title, ext) {
  return sanitizeDownloadFilename(title, ext);
}

function withProjectManage(project, req) {
  if (!project) return project;
  return {
    ...project,
    canManage: canManageWorkspaceItem(
      { workspace_id: project.workspaceId, is_shared: project.isShared ? 1 : 0 },
      req
    )
  };
}

router.param('id', (req, res, next, id) => {
  const row = db
    .prepare('SELECT id, workspace_id, is_shared FROM video_projects WHERE id = ?')
    .get(id);
  const allowed =
    req.method === 'DELETE'
      ? canManageWorkspaceItem(row, req)
      : isWorkspaceOwner(row, req, { allowShared: true });
  if (row && !allowed) {
    return res.status(404).json({ error: 'Không tìm thấy dự án video.' });
  }
  next();
});

router.get('/', (req, res) => {
  const workspaceId = getRequestWorkspaceId(req);
  res.json({
    projects: listVideoProjects({ workspaceId, limit: 25 }).map((p) => withProjectManage(p, req))
  });
});

function setMediaCacheHeaders(req, res) {
  if (req.query.v && req.query.download !== '1') {
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
  } else {
    res.setHeader('Cache-Control', 'no-cache');
  }
}

router.get('/events', (req, res) => {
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

  videoEvents.on('list', listener);
  req.on('close', () => {
    clearInterval(heartbeat);
    videoEvents.off('list', listener);
  });
});

// Create a blank draft project or upload a video directly
router.post('/upload', diskUpload.single('video'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'Vui lòng chọn file video (.mp4, .mov, .webm, .mkv).' });
    }

    const member = getRequestMember(req);
    const workspaceId = getRequestWorkspaceId(req);
    const originalFilename = decodeMulterFilename(req.file.originalname);
    const meta = await probeVideoMetadata(req.file.path);
    const id = crypto.randomUUID();
    const now = nowIso();
    const baseTitle =
      String(req.body?.title || '').trim() ||
      path.basename(originalFilename, path.extname(originalFilename)) ||
      'Dự án Video mới';

    const initConfig = {
      ...DEFAULT_EDITOR_CONFIG,
      trimStartSec: 0,
      trimEndSec: meta.durationSec
    };

    db.prepare(`
      INSERT INTO video_projects (
        id, workspace_id, title, created_by, status, progress, stage_message,
        source_video_path, source_video_name, video_duration_sec,
        video_width, video_height, video_fps, has_audio,
        editor_config_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'draft', 0, 'Đã tải video lên. Hãy dán kịch bản và phân tích.', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      workspaceId,
      baseTitle,
      member?.displayName || String(req.body?.createdBy || 'Thành viên nội bộ').trim(),
      req.file.path,
      originalFilename,
      meta.durationSec,
      meta.width,
      meta.height,
      meta.fps,
      meta.hasAudio ? 1 : 0,
      JSON.stringify(initConfig),
      now,
      now
    );

    emitVideoListChanged(id);
    res.status(201).json({ project: withProjectManage(getVideoProjectById(id), req) });
  } catch (err) {
    if (req.file?.path && fs.existsSync(req.file.path)) {
      fs.promises.unlink(req.file.path).catch(() => {});
    }
    res.status(400).json({ error: err.message || 'Không thể đọc thông số video tải lên.' });
  }
});

router.post('/:id/replace-video', diskUpload.single('video'), async (req, res) => {
  try {
    const row = db.prepare('SELECT * FROM video_projects WHERE id = ?').get(req.params.id);
    if (!row) {
      if (req.file?.path) fs.promises.unlink(req.file.path).catch(() => {});
      return res.status(404).json({ error: 'Không tìm thấy dự án video.' });
    }
    if (row.status === 'rendering') {
      if (req.file?.path) fs.promises.unlink(req.file.path).catch(() => {});
      return res.status(409).json({
        error: 'Dự án đang xuất MP4. Vui lòng chờ hoàn tất rồi thay video gốc.'
      });
    }
    if (!req.file) {
      return res.status(400).json({ error: 'Vui lòng chọn file video (.mp4, .mov, .webm, .mkv).' });
    }

    const originalFilename = decodeMulterFilename(req.file.originalname);
    const meta = await probeVideoMetadata(req.file.path);

    let cfg = { ...DEFAULT_EDITOR_CONFIG };
    try {
      cfg = { ...DEFAULT_EDITOR_CONFIG, ...JSON.parse(row.editor_config_json || '{}') };
    } catch {}

    const prevDur = Number(row.video_duration_sec || 0);
    const curTrimStart = Number(cfg.trimStartSec ?? 0);
    const curTrimEnd = Number(cfg.trimEndSec ?? prevDur);
    if (
      !Number.isFinite(curTrimEnd) ||
      curTrimEnd <= 0 ||
      Math.abs(curTrimEnd - prevDur) <= 0.25 ||
      curTrimEnd > meta.durationSec
    ) {
      cfg.trimEndSec = meta.durationSec;
    }
    if (!Number.isFinite(curTrimStart) || curTrimStart < 0 || curTrimStart >= cfg.trimEndSec) {
      cfg.trimStartSec = 0;
    }

    const hasReadyMaster = Boolean(row.master_voice_mp3 && fs.existsSync(row.master_voice_mp3));
    const nextStatus =
      row.status === 'synthesizing'
        ? 'synthesizing'
        : row.status === 'completed'
          ? hasReadyMaster
            ? 'ready'
            : 'draft'
          : row.status;
    const nextStageMessage =
      row.status === 'synthesizing'
        ? row.stage_message
        : `Đã thay video gốc (${originalFilename}). Hãy kiểm tra & xuất lại MP4.`;

    const oldFiles = [];
    if (row.source_video_path && row.source_video_path !== req.file.path) {
      oldFiles.push(row.source_video_path);
    }
    if (row.output_mp4) {
      oldFiles.push(row.output_mp4);
    }

    db.prepare(`
      UPDATE video_projects
      SET source_video_path = ?,
          source_video_name = ?,
          video_duration_sec = ?,
          video_width = ?,
          video_height = ?,
          video_fps = ?,
          has_audio = ?,
          editor_config_json = ?,
          output_mp4 = '',
          output_size_bytes = 0,
          status = ?,
          stage_message = ?,
          updated_at = ?
      WHERE id = ?
    `).run(
      req.file.path,
      originalFilename,
      meta.durationSec,
      meta.width,
      meta.height,
      meta.fps,
      meta.hasAudio ? 1 : 0,
      JSON.stringify(cfg),
      nextStatus,
      nextStageMessage,
      nowIso(),
      req.params.id
    );

    scheduleFileCleanup(oldFiles);
    const updatedProject = getVideoProjectById(req.params.id);
    emitProjectUpdate(req.params.id, {
      sourceClientId: req.get('x-client-id') || '',
      project: updatedProject
    });
    emitVideoListChanged(req.params.id);

    res.json({
      project: withProjectManage(updatedProject, req),
      previousDurationSec: prevDur
    });
  } catch (err) {
    if (req.file?.path && fs.existsSync(req.file.path)) {
      fs.promises.unlink(req.file.path).catch(() => {});
    }
    res.status(400).json({ error: err.message || 'Không thể đọc thông số video mới.' });
  }
});

router.get('/:id', (req, res) => {
  const project = getVideoProjectById(req.params.id);
  if (!project) return res.status(404).json({ error: 'Không tìm thấy dự án video.' });
  res.json({ project: withProjectManage(project, req) });
});

router.post('/:id/upload-bgm', diskUpload.single('bgm'), (req, res) => {
  const row = db.prepare('SELECT * FROM video_projects WHERE id = ?').get(req.params.id);
  if (!row) {
    if (req.file?.path) fs.promises.unlink(req.file.path).catch(() => {});
    return res.status(404).json({ error: 'Không tìm thấy dự án video.' });
  }
  if (!req.file) {
    return res.status(400).json({ error: 'Vui lòng chọn file nhạc nền (.mp3, .wav, .m4a).' });
  }
  if (row.bgm_path && row.bgm_path !== req.file.path) {
    scheduleFileCleanup([row.bgm_path]);
  }

  db.prepare(`
    UPDATE video_projects SET bgm_path = ?, bgm_name = ?, updated_at = ? WHERE id = ?
  `).run(req.file.path, decodeMulterFilename(req.file.originalname), nowIso(), req.params.id);

  const updatedProject = getVideoProjectById(req.params.id);
  emitProjectUpdate(req.params.id, {
    sourceClientId: req.get('x-client-id') || '',
    project: updatedProject
  });
  res.json({ project: withProjectManage(updatedProject, req) });
});

router.delete('/:id/bgm', (req, res) => {
  const row = db.prepare('SELECT * FROM video_projects WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'Không tìm thấy dự án video.' });
  if (row.bgm_path) {
    scheduleFileCleanup([row.bgm_path]);
  }
  db.prepare(`UPDATE video_projects SET bgm_path = '', bgm_name = '', updated_at = ? WHERE id = ?`).run(
    nowIso(),
    req.params.id
  );
  const updatedProject = getVideoProjectById(req.params.id);
  emitProjectUpdate(req.params.id, {
    sourceClientId: req.get('x-client-id') || '',
    project: updatedProject
  });
  res.json({ project: withProjectManage(updatedProject, req) });
});

router.post('/:id/parse-script', async (req, res) => {
  try {
    const row = db.prepare('SELECT * FROM video_projects WHERE id = ?').get(req.params.id);
    if (!row) return res.status(404).json({ error: 'Không tìm thấy dự án video.' });

    const rawScript = String(req.body?.rawScript ?? row.raw_script ?? '').trim();
    if (!rawScript) {
      return res.status(400).json({ error: 'Vui lòng dán kịch bản cần phân tích.' });
    }
    const mode = req.body?.mode === 'heuristic' ? 'heuristic' : 'ai';

    const parsed = await parseTimelineScriptSmart(rawScript, {
      mode,
      videoDurationSec: row.video_duration_sec,
      useDictionary: true
    });

    // Preserve existing generated audio for unchanged segments instead of wiping all to 0/N
    let prevSegments = [];
    let editorConfig = { ...DEFAULT_EDITOR_CONFIG };
    try {
      prevSegments = JSON.parse(row.segments_json || '[]');
    } catch {}
    try {
      editorConfig = { ...DEFAULT_EDITOR_CONFIG, ...JSON.parse(row.editor_config_json || '{}') };
    } catch {}

    const prevByText = new Map();
    for (const s of prevSegments) {
      const key = String(s.spokenText || s.subtitleText || '').trim();
      if (key && s.wavPath) prevByText.set(key, s);
    }

    const mergedParsed = hydrateSegmentsFromCache(
      parsed.segments.map((seg) => {
        const key = String(seg.spokenText || seg.subtitleText || '').trim();
        const prev = prevByText.get(key);
        if (prev && prev.wavPath) {
          return {
            ...seg,
            wavPath: prev.wavPath,
            modelId: prev.modelId || '',
            rawDurationSec: prev.rawDurationSec || 0
          };
        }
        return seg;
      }),
      editorConfig,
      row.locked_model_id
    );

    db.prepare(`
      UPDATE video_projects
      SET raw_script = ?, segments_json = ?,
          stage_message = ?, error_message = '', updated_at = ?
      WHERE id = ?
    `).run(
      rawScript,
      JSON.stringify(mergedParsed),
      `Đã phân tích ${mergedParsed.length} phân đoạn (${parsed.usedModel}).`,
      nowIso(),
      req.params.id
    );

    const parsedProject = getVideoProjectById(req.params.id);
    emitProjectUpdate(req.params.id, {
      sourceClientId: req.get('x-client-id') || '',
      project: parsedProject
    });
    res.json({
      project: withProjectManage(parsedProject, req),
      parseInfo: {
        count: parsed.segments.length,
        detectedFormat: parsed.detectedFormat,
        usedModel: parsed.usedModel,
        fallbackUsed: parsed.fallbackUsed,
        warning: parsed.warning || ''
      }
    });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Lỗi phân tích kịch bản.' });
  }
});

function segmentTimingKey(segs = []) {
  return segs
    .map(
      (s) =>
        `${s.id}:${Number(s.startSec || 0).toFixed(3)}-${Number(s.endSec || 0).toFixed(3)}:${s.wavPath || ''}`
    )
    .join('|');
}

router.put('/:id', async (req, res) => {
  const row = db.prepare('SELECT * FROM video_projects WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'Không tìm thấy dự án video.' });

  const title = req.body?.title !== undefined ? String(req.body.title).trim() || row.title : row.title;
  let rawScript =
    req.body?.rawScript !== undefined ? String(req.body.rawScript) : row.raw_script;

  let existingSegments = [];
  try {
    existingSegments = JSON.parse(row.segments_json || '[]');
  } catch {}

  let nextSegments = existingSegments;
  if (Array.isArray(req.body?.segments)) {
    const oldById = new Map(existingSegments.map((s) => [s.id, s]));
    const oldByText = new Map();
    for (const s of existingSegments) {
      const k = String(s.spokenText || s.subtitleText || '').trim();
      if (k && s.wavPath) oldByText.set(k, s);
    }
    nextSegments = req.body.segments
      .map((incoming, idx) => {
        const id = incoming.id || crypto.randomUUID();
        const startSec = Math.max(0, Number(incoming.startSec || 0));
        const endSec = Math.max(startSec + 0.3, Number(incoming.endSec || startSec + 3));
        const subtitleText = String(incoming.subtitleText ?? '').trim();
        const spokenText = String(incoming.spokenText ?? subtitleText).trim();

        const prevById = oldById.get(id);
        const prev =
          prevById &&
          prevById.wavPath &&
          String(prevById.spokenText || prevById.subtitleText || '').trim() === spokenText
            ? prevById
            : oldByText.get(spokenText) || null;

        const keepAudio = Boolean(prev && prev.wavPath);

        return {
          id,
          index: idx + 1,
          startSec: Number(startSec.toFixed(3)),
          endSec: Number(endSec.toFixed(3)),
          subtitleText,
          spokenText,
          autoFitEnd: Boolean(incoming.autoFitEnd),
          wavPath: keepAudio ? prev.wavPath : '',
          modelId: keepAudio ? prev.modelId : '',
          rawDurationSec: keepAudio ? prev.rawDurationSec : 0
        };
      })
      .sort((a, b) => a.startSec - b.startSec)
      .map((s, idx) => ({ ...s, index: idx + 1 }));
  }

  let prevConfig = { ...DEFAULT_EDITOR_CONFIG };
  try {
    prevConfig = { ...DEFAULT_EDITOR_CONFIG, ...JSON.parse(row.editor_config_json || '{}') };
  } catch {}

  let nextConfig = prevConfig;
  if (req.body?.editorConfig && typeof req.body.editorConfig === 'object') {
    nextConfig = { ...prevConfig, ...req.body.editorConfig };
    // If voice/baseSpeed genuinely changed, rebind segment audio from cache for the new voice/speed
    if (
      nextConfig.voiceId !== prevConfig.voiceId ||
      Number(nextConfig.baseSpeed || 1).toFixed(2) !== Number(prevConfig.baseSpeed || 1).toFixed(2)
    ) {
      nextSegments = nextSegments.map((s) => ({
        ...s,
        wavPath: '',
        modelId: '',
        rawDurationSec: 0
      }));
    }
  }

  nextSegments = hydrateSegmentsFromCache(nextSegments, nextConfig, row.locked_model_id);

  // Keep rawScript synchronized with edited segment timestamps/text so "Nhập & Phân Tích Kịch Bản" never goes stale
  if (Array.isArray(req.body?.segments) && req.body?.rawScript === undefined) {
    rawScript = exportSegmentsToSrt(nextSegments);
  }

  const timingChanged =
    segmentTimingKey(existingSegments) !== segmentTimingKey(nextSegments) ||
    prevConfig.fitMode !== nextConfig.fitMode ||
    Number(prevConfig.maxAutoSpeed || 1.45).toFixed(2) !==
      Number(nextConfig.maxAutoSpeed || 1.45).toFixed(2) ||
    JSON.stringify(prevConfig.freezeEffects || []) !==
      JSON.stringify(nextConfig.freezeEffects || []);

  let nextStickers = [];
  try {
    nextStickers = JSON.parse(row.stickers_json || '[]');
  } catch {}
  if (Array.isArray(req.body?.stickers)) {
    nextStickers = req.body.stickers
      .filter((s) => s && s.type)
      .map((s) => {
        const startSec = Math.max(0, Number(s.startSec || 0));
        const endSec = Math.max(startSec + 0.2, Number(s.endSec || startSec + 3));
        return {
          id: String(s.id || crypto.randomUUID()),
          type: String(s.type),
          startSec: Number(startSec.toFixed(2)),
          endSec: Number(endSec.toFixed(2)),
          xPct: Math.max(0, Math.min(96, Number(s.xPct ?? 30))),
          yPct: Math.max(0, Math.min(96, Number(s.yPct ?? 30))),
          wPct: Math.max(2, Math.min(100, Number(s.wPct ?? 20))),
          hPct: Math.max(2, Math.min(100, Number(s.hPct ?? 12))),
          color: String(s.color || '#ef4444'),
          textColor: String(s.textColor || '#ffffff'),
          fontSize: Math.max(8, Math.min(64, Number(s.fontSize ?? 14))),
          strokeWidth: Math.max(0, Math.min(18, Number(s.strokeWidth ?? 4))),
          fillOpacity: Math.max(0, Math.min(1, Number(s.fillOpacity ?? 0.12))),
          blurAmount: Math.max(2, Math.min(40, Number(s.blurAmount ?? 14))),
          borderRadius: Math.max(0, Math.min(48, Number(s.borderRadius ?? 10))),
          rotation: Math.max(-180, Math.min(180, Number(s.rotation ?? 0))),
          text: String(s.text ?? '').slice(0, 140)
        };
      });
  }

  const nextIsShared =
    req.body?.isShared !== undefined && canManageWorkspaceItem(row, req)
      ? req.body.isShared
        ? 1
        : 0
      : Number(row.is_shared || 0);

  const hasAnyVoiced = nextSegments.some((s) => s.wavPath && fs.existsSync(s.wavPath));
  let nextMasterWav = row.master_voice_wav || '';
  let nextMasterMp3 = row.master_voice_mp3 || '';
  let nextMasterDirty = Number(row.master_voice_dirty || 0);
  let nextOutputSrt = row.output_srt || '';
  const staleAudioFiles = [];

  if (timingChanged && row.status !== 'synthesizing' && row.status !== 'rendering') {
    const totalTimelineDur = getEditedTimelineDurationSec(
      row.video_duration_sec,
      nextConfig.freezeEffects
    );
    const scheduled = computeTimelineSchedule(nextSegments, nextConfig, totalTimelineDur);
    if (scheduled.length > 0) {
      const srtPath = path.join(OUTPUTS_DIR, `vid_${req.params.id}.srt`);
      try {
        fs.writeFileSync(srtPath, exportSegmentsToSrt(scheduled), 'utf8');
        nextOutputSrt = srtPath;
      } catch {}
    } else {
      nextOutputSrt = '';
    }

    if (!hasAnyVoiced) {
      if (nextMasterWav) staleAudioFiles.push(nextMasterWav);
      if (nextMasterMp3) staleAudioFiles.push(nextMasterMp3);
      nextMasterWav = '';
      nextMasterMp3 = '';
      nextMasterDirty = 0;
    } else {
      // Client plays per-segment audio live at 0ms; master-voice.mp3 rebuilds on demand when downloaded
      nextMasterDirty = 1;
    }
  }

  db.prepare(`
    UPDATE video_projects
    SET title = ?, raw_script = ?, segments_json = ?, stickers_json = ?, editor_config_json = ?, is_shared = ?,
        master_voice_wav = ?, master_voice_mp3 = ?, master_voice_dirty = ?, output_srt = ?, updated_at = ?
    WHERE id = ?
  `).run(
    title,
    rawScript,
    JSON.stringify(nextSegments),
    JSON.stringify(nextStickers),
    JSON.stringify(nextConfig),
    nextIsShared,
    nextMasterWav,
    nextMasterMp3,
    nextMasterDirty,
    nextOutputSrt,
    nowIso(),
    req.params.id
  );

  if (staleAudioFiles.length > 0) {
    scheduleFileCleanup(staleAudioFiles);
  }

  const savedProject = getVideoProjectById(req.params.id);
  emitProjectUpdate(req.params.id, {
    sourceClientId: req.get('x-client-id') || '',
    project: savedProject
  });
  if (title !== row.title || nextIsShared !== Number(row.is_shared || 0)) {
    emitVideoListChanged(req.params.id);
  }

  res.json({
    project: withProjectManage(savedProject, req),
    syncingAudio: false
  });
});

router.post('/:id/synthesize', (req, res) => {
  const row = db
    .prepare('SELECT id, status, segments_json FROM video_projects WHERE id = ?')
    .get(req.params.id);
  if (!row) return res.status(404).json({ error: 'Không tìm thấy dự án video.' });
  if (row.status === 'rendering') {
    return res.status(409).json({ error: 'Dự án đang xuất video MP4, vui lòng đợi hoàn tất.' });
  }

  const skipCache = Boolean(req.body?.skipCache);
  const onlySegmentId = req.body?.onlySegmentId || null;

  let segs = [];
  try {
    segs = JSON.parse(row.segments_json || '[]');
  } catch {}
  if (onlySegmentId) {
    const target = segs.find((s) => s.id === onlySegmentId);
    if (!target) {
      return res.status(400).json({ error: 'Không tìm thấy phân đoạn cần tạo giọng.' });
    }
    if (!String(target.spokenText || target.subtitleText || '').trim()) {
      return res
        .status(400)
        .json({ error: 'Vui lòng nhập nội dung lời đọc cho phân đoạn này trước khi tạo giọng.' });
    }
  } else if (!segs.some((s) => String(s.spokenText || s.subtitleText || '').trim())) {
    return res
      .status(400)
      .json({ error: 'Vui lòng nhập nội dung lời đọc cho ít nhất 1 phân đoạn trước khi tạo giọng.' });
  }

  enqueueVideoSynthesis(req.params.id, { skipCache, onlySegmentId }).catch((err) => {
    console.error(`[VideoProject ${req.params.id}] synthesize error:`, err);
  });

  res.json({ ok: true, project: withProjectManage(getVideoProjectById(req.params.id), req) });
});

router.post('/:id/render', (req, res) => {
  const row = db.prepare('SELECT id, status FROM video_projects WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'Không tìm thấy dự án video.' });
  if (row.status === 'synthesizing' || row.status === 'rendering') {
    return res.status(409).json({ error: 'Dự án đang trong tiến trình xử lý, vui lòng đợi.' });
  }

  setImmediate(() => {
    renderVideoProjectMp4(req.params.id).catch((err) => {
      console.error(`[VideoProject ${req.params.id}] render error:`, err);
    });
  });

  res.json({ ok: true, project: getVideoProjectById(req.params.id) });
});

router.get('/:id/stream', (req, res) => {
  const projectId = req.params.id;
  const skipInitial = req.query.skipInitial === '1';
  const clientId = String(req.query.clientId || '').trim();
  const current = skipInitial
    ? db.prepare('SELECT id FROM video_projects WHERE id = ?').get(projectId)
    : getVideoProjectById(projectId);
  if (!current) return res.status(404).json({ error: 'Không tìm thấy dự án video.' });

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const send = (payload) => {
    const out = payload?._deleted ? payload : withProjectManage(payload, req);
    res.write(`data: ${JSON.stringify(out)}\n\n`);
  };

  if (!skipInitial) {
    send(current);
  } else {
    res.write(': connected\n\n');
  }

  const listener = (updated) => {
    if (clientId && updated?._sourceClientId && updated._sourceClientId === clientId) {
      return;
    }
    send(updated);
    if (updated?._deleted) {
      cleanup();
      res.end();
    }
  };

  const heartbeat = setInterval(() => {
    res.write(': ping\n\n');
  }, 15000);

  const cleanup = () => {
    clearInterval(heartbeat);
    videoEvents.off(`video:${projectId}`, listener);
  };

  videoEvents.on(`video:${projectId}`, listener);
  req.on('close', cleanup);
});

router.get('/:id/source-video', (req, res) => {
  const row = db
    .prepare('SELECT source_video_path FROM video_projects WHERE id = ?')
    .get(req.params.id);
  if (!row || !row.source_video_path || !fs.existsSync(row.source_video_path)) {
    return res.status(404).json({ error: 'Không tìm thấy file video gốc.' });
  }
  setMediaCacheHeaders(req, res);
  res.sendFile(path.resolve(row.source_video_path));
});

router.get('/:id/bgm', (req, res) => {
  const row = db
    .prepare('SELECT bgm_path FROM video_projects WHERE id = ?')
    .get(req.params.id);
  if (!row || !row.bgm_path || !fs.existsSync(row.bgm_path)) {
    return res.status(404).json({ error: 'Dự án chưa có file nhạc nền.' });
  }
  const ext = path.extname(row.bgm_path).toLowerCase();
  const mimeByExt = {
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.m4a': 'audio/mp4',
    '.aac': 'audio/aac',
    '.ogg': 'audio/ogg',
    '.flac': 'audio/flac'
  };
  res.setHeader('Content-Type', mimeByExt[ext] || 'audio/mpeg');
  setMediaCacheHeaders(req, res);
  res.sendFile(path.resolve(row.bgm_path));
});

router.get('/:id/master-voice.mp3', async (req, res) => {
  try {
    let row = db
      .prepare('SELECT title, status, master_voice_mp3, master_voice_dirty FROM video_projects WHERE id = ?')
      .get(req.params.id);
    if (!row) {
      return res.status(404).json({ error: 'Không tìm thấy dự án video.' });
    }
    const needsBuild =
      Number(row.master_voice_dirty || 0) === 1 ||
      !row.master_voice_mp3 ||
      !fs.existsSync(row.master_voice_mp3);
    if (needsBuild && row.status !== 'synthesizing' && row.status !== 'rendering') {
      await syncMasterVoiceForProject(req.params.id);
      row = db
        .prepare('SELECT title, status, master_voice_mp3, master_voice_dirty FROM video_projects WHERE id = ?')
        .get(req.params.id);
    }
    if (!row || !row.master_voice_mp3 || !fs.existsSync(row.master_voice_mp3)) {
      return res.status(404).json({ error: 'Chưa có file âm thanh lồng tiếng tổng hợp.' });
    }
    res.setHeader('Content-Type', 'audio/mpeg');
    setMediaCacheHeaders(req, res);
    if (req.query.download === '1') {
      res.setHeader(
        'Content-Disposition',
        buildAttachmentHeader(safeDownloadFilename(row.title, '_voiceover.mp3'))
      );
    }
    res.sendFile(path.resolve(row.master_voice_mp3));
  } catch (err) {
    res.status(500).json({ error: err.message || 'Không thể tổng hợp file MP3.' });
  }
});

router.get('/:id/segments/:segId/audio', (req, res) => {
  const row = db
    .prepare('SELECT segments_json, editor_config_json, locked_model_id FROM video_projects WHERE id = ?')
    .get(req.params.id);
  if (!row) return res.status(404).json({ error: 'Không tìm thấy dự án.' });
  let rawSegs = [];
  try {
    rawSegs = JSON.parse(row.segments_json || '[]');
  } catch {}
  const target = rawSegs.find((s) => s.id === req.params.segId);
  if (!target) {
    return res.status(404).json({ error: 'Đoạn này chưa tạo âm thanh.' });
  }
  let seg = target;
  if (!seg.wavPath || !fs.existsSync(seg.wavPath)) {
    let editorConfig = { ...DEFAULT_EDITOR_CONFIG };
    try {
      editorConfig = { ...DEFAULT_EDITOR_CONFIG, ...JSON.parse(row.editor_config_json || '{}') };
    } catch {}
    seg = hydrateSegmentsFromCache([target], editorConfig, row.locked_model_id)[0] || target;
  }
  if (!seg || !seg.wavPath || !fs.existsSync(seg.wavPath)) {
    return res.status(404).json({ error: 'Đoạn này chưa tạo âm thanh.' });
  }
  res.setHeader('Content-Type', 'audio/wav');
  setMediaCacheHeaders(req, res);
  res.sendFile(path.resolve(seg.wavPath));
});

router.get('/:id/output.mp4', (req, res) => {
  const row = db
    .prepare('SELECT title, output_mp4 FROM video_projects WHERE id = ?')
    .get(req.params.id);
  if (!row || !row.output_mp4 || !fs.existsSync(row.output_mp4)) {
    return res.status(404).json({ error: 'Video thành phẩm chưa được xuất.' });
  }
  res.setHeader('Content-Type', 'video/mp4');
  setMediaCacheHeaders(req, res);
  if (req.query.download === '1') {
    res.setHeader(
      'Content-Disposition',
      buildAttachmentHeader(safeDownloadFilename(row.title, '.mp4'))
    );
  }
  res.sendFile(path.resolve(row.output_mp4));
});

router.get('/:id/output.srt', (req, res) => {
  const row = db
    .prepare('SELECT title, output_srt FROM video_projects WHERE id = ?')
    .get(req.params.id);
  if (!row || !row.output_srt || !fs.existsSync(row.output_srt)) {
    return res.status(404).json({ error: 'Chưa có file phụ đề SRT.' });
  }
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    buildAttachmentHeader(safeDownloadFilename(row.title, '.srt'))
  );
  res.sendFile(path.resolve(row.output_srt));
});

router.get('/:id/capcut.zip', async (req, res) => {
  let zipPath = '';
  try {
    const result = await exportVideoProjectCapCutZip(req.params.id);
    zipPath = result.zipPath;
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', buildAttachmentHeader(result.downloadFilename));
    res.sendFile(path.resolve(zipPath), () => {
      fs.promises.unlink(zipPath).catch(() => {});
    });
  } catch (err) {
    if (zipPath) fs.promises.unlink(zipPath).catch(() => {});
    res.status(400).json({ error: err.message || 'Không thể xuất CapCut Draft.' });
  }
});

router.delete('/:id', (req, res) => {
  const ok = deleteVideoProject(req.params.id);
  if (!ok) return res.status(404).json({ error: 'Không tìm thấy dự án.' });
  res.json({ ok: true });
});

export default router;
