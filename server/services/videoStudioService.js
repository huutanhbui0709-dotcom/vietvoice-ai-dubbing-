import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import archiver from 'archiver';
import { CACHE_DIR, OUTPUTS_DIR, db } from './db.js';
import {
  clearCooldownsForModel,
  getOrderedTtsModels,
  isModelFullyCoolingDown
} from './keyRouter.js';
import { synthesizeChunkWithFallback } from './ttsService.js';
import { convertWavToMp3, getAudioDurationSec } from './audioProcessor.js';
import { exportSegmentsToSrt } from './scriptParser.js';
import { sanitizeDownloadFilename } from './filenameUtils.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CAPCUT_EXPORTER_SCRIPT = path.join(__dirname, 'capcut_exporter.py');
const STICKER_RENDERER_SCRIPT = path.join(__dirname, 'sticker_renderer.py');
const PYTHON_BIN = process.env.PYTHON_PATH || 'python';

const execFileAsync = promisify(execFile);
const FFMPEG_BIN = process.env.FFMPEG_PATH || 'ffmpeg';
const FFPROBE_BIN = process.env.FFPROBE_PATH || 'ffprobe';
const SAMPLE_RATE = 24000;

export const videoEvents = new EventEmitter();
videoEvents.setMaxListeners(100);

// Reset interrupted active tasks on server boot
db.prepare(`
  UPDATE video_projects
  SET status = 'failed',
      error_message = 'Tiến trình bị gián đoạn do server khởi động lại.',
      updated_at = ?
  WHERE status IN ('synthesizing', 'rendering')
`).run(new Date().toISOString());

function nowIso() {
  return new Date().toISOString();
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

export const DEFAULT_EDITOR_CONFIG = {
  voiceId: 'kore',
  styleId: 'natural',
  routingStrategy: 'edge_first',
  baseSpeed: 1.0,
  fitMode: 'fit_slot', // 'fit_slot' | 'avoid_overlap' | 'natural_push'
  maxAutoSpeed: 1.45,
  trimStartSec: 0,
  trimEndSec: 0, // 0 means full video_duration_sec
  videoSpeed: 1.0,
  originalVolume: 0, // 0 = mute original screen recording audio by default
  voiceVolume: 1.0,
  bgmVolume: 0.15,
  burnSubtitles: false,
  subtitleSize: 'medium', // 'small' | 'medium' | 'large' (legacy preset fallback)
  subtitleFontSize: null, // explicit 1080p font size (24..72); null falls back to subtitleSize
  subtitlePosition: 'bottom', // 'bottom' | 'middle' | 'top'
  subtitleMarginV: 52, // vertical margin in 1080p coords (12..220)
  subtitleTextColor: '#ffffff',
  subtitleBgColor: '#000000',
  subtitleBgOpacity: 0.75, // 0..1 (0 = transparent background, outline-only)
  subtitleOutlineColor: '#000000',
  subtitleOutlineWidth: 2, // 0..6
  subtitleBold: true,
  freezeEffects: [], // [{ id, startSec, endSec, label }]
  zoomEffects: [], // [{ id, startSec, endSec, zoomScale, focusX, focusY, easeSec, label }]
  resolution: 'original' // 'original' | '1080p' | '720p'
};

export async function probeVideoMetadata(videoPath) {
  const { stdout } = await execFileAsync(
    FFPROBE_BIN,
    ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', videoPath],
    { maxBuffer: 10 * 1024 * 1024 }
  );
  const info = JSON.parse(stdout);
  const streams = info.streams || [];
  const vStream = streams.find((s) => s.codec_type === 'video');
  if (!vStream) {
    throw new Error('File tải lên không chứa luồng hình ảnh video hợp lệ.');
  }
  const aStream = streams.find((s) => s.codec_type === 'audio');

  let fps = 30;
  if (vStream.r_frame_rate && vStream.r_frame_rate.includes('/')) {
    const [num, den] = vStream.r_frame_rate.split('/').map(Number);
    if (den > 0 && num > 0) fps = Number((num / den).toFixed(2));
  }

  const durationSec = Number.parseFloat(
    info.format?.duration || vStream.duration || '0'
  );

  return {
    durationSec: Number.isFinite(durationSec) ? Number(durationSec.toFixed(3)) : 0,
    width: Number(vStream.width || 1920),
    height: Number(vStream.height || 1080),
    fps,
    hasAudio: Boolean(aStream)
  };
}

async function runFfmpegArgs(args, { cwd = undefined } = {}) {
  try {
    await execFileAsync(
      FFMPEG_BIN,
      ['-y', '-hide_banner', '-loglevel', 'error', ...args],
      { cwd, maxBuffer: 15 * 1024 * 1024 }
    );
  } catch (err) {
    throw new Error(`FFmpeg error: ${err.stderr || err.message}`);
  }
}

function parsePcmMime(mimeType) {
  const lower = String(mimeType || '').toLowerCase();
  const rateMatch = lower.match(/rate=(\d+)/);
  const channelsMatch = lower.match(/channels=(\d+)/);
  return {
    sampleRate: rateMatch ? Number(rateMatch[1]) : 24000,
    channels: channelsMatch ? Number(channelsMatch[1]) : 1
  };
}

function buildAtempoFilterString(speed) {
  const target = clamp(Number(speed || 1.0), 0.5, 3.5);
  if (Math.abs(target - 1.0) <= 0.01) return null;
  const parts = [];
  let rem = target;
  while (rem > 2.0) {
    parts.push('atempo=2.0');
    rem /= 2.0;
  }
  parts.push(`atempo=${rem.toFixed(4)}`);
  return parts.join(',');
}

/**
 * Convert raw TTS segment audio into a tight silence-trimmed 24kHz mono WAV
 * so short 2-3s timeline slots aren't wasted on leading/trailing TTS padding.
 */
export async function convertSegmentToTrimmedWav({
  audioBuffer,
  mimeType,
  outWavPath,
  baseSpeed = 1.0
}) {
  const tmpId = crypto.randomUUID();
  const lowerMime = String(mimeType || '').toLowerCase();
  const isPcm = lowerMime.includes('pcm') || lowerMime.includes('l16');
  const isMp3 = lowerMime.includes('mp3') || lowerMime.includes('mpeg');
  const ext = isPcm ? 'pcm' : isMp3 ? 'mp3' : 'wav';
  const tmpIn = `${outWavPath}.${tmpId}.${ext}`;

  await fs.promises.writeFile(tmpIn, audioBuffer);

  try {
    const inputArgs = [];
    if (isPcm) {
      const { sampleRate, channels } = parsePcmMime(mimeType);
      inputArgs.push('-f', 's16le', '-ar', String(sampleRate), '-ac', String(channels));
    }
    inputArgs.push('-i', tmpIn);

    const tempo = buildAtempoFilterString(baseSpeed);
    const trimFilters = [
      ...(tempo ? [tempo] : []),
      'silenceremove=start_periods=1:start_silence=0.02:start_threshold=-42dB',
      'areverse',
      'silenceremove=start_periods=1:start_silence=0.04:start_threshold=-42dB',
      'areverse',
      `aresample=${SAMPLE_RATE}`
    ];

    await runFfmpegArgs([
      ...inputArgs,
      '-af',
      trimFilters.join(','),
      '-ar',
      String(SAMPLE_RATE),
      '-ac',
      '1',
      '-c:a',
      'pcm_s16le',
      outWavPath
    ]);

    let durationSec = await getAudioDurationSec(outWavPath);
    if (durationSec < 0.08) {
      // Fallback without silenceremove if audio was unusually quiet
      const plainFilters = [...(tempo ? [tempo] : []), `aresample=${SAMPLE_RATE}`];
      await runFfmpegArgs([
        ...inputArgs,
        '-af',
        plainFilters.join(','),
        '-ar',
        String(SAMPLE_RATE),
        '-ac',
        '1',
        '-c:a',
        'pcm_s16le',
        outWavPath
      ]);
      durationSec = await getAudioDurationSec(outWavPath);
    }

    return { outWavPath, durationSec };
  } finally {
    fs.promises.unlink(tmpIn).catch(() => {});
  }
}

/**
 * Compute exact placement, auto speed-fit, and collision status for all segments on the video timeline.
 */
export function computeTimelineSchedule(segments = [], config = {}, videoDurationSec = 0) {
  const fitMode = config.fitMode || 'fit_slot';
  const maxAutoSpeed = clamp(Number(config.maxAutoSpeed || 1.45), 1.05, 2.2);
  const scheduled = [];
  let cursorEndSec = 0;

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const nextSeg = segments[i + 1] || null;
    const startSec = Math.max(0, Number(seg.startSec || 0));
    const endSec = Math.max(startSec + 0.3, Number(seg.endSec || startSec + 3));
    const slotDur = Math.max(0.3, endSec - startSec);
    const rawDur = Number(seg.rawDurationSec || 0);

    if (!rawDur || !seg.wavPath) {
      scheduled.push({
        ...seg,
        index: i + 1,
        slotDurationSec: Number(slotDur.toFixed(2)),
        appliedExtraSpeed: 1.0,
        fittedDurationSec: 0,
        effectiveStartSec: Number(startSec.toFixed(3)),
        effectiveEndSec: Number(endSec.toFixed(3)),
        fitStatus: 'pending'
      });
      continue;
    }

    let effectiveStart = startSec;
    let appliedExtraSpeed = 1.0;

    if (fitMode === 'natural_push') {
      effectiveStart = Math.max(startSec, cursorEndSec);
      appliedExtraSpeed = 1.0;
    } else {
      effectiveStart = Math.max(startSec, cursorEndSec);
      const nextBoundary = nextSeg
        ? Math.max(effectiveStart + 0.3, Number(nextSeg.startSec) - 0.05)
        : videoDurationSec > effectiveStart
          ? videoDurationSec
          : effectiveStart + Math.max(slotDur, rawDur);

      const targetWindow =
        fitMode === 'avoid_overlap'
          ? nextBoundary - effectiveStart
          : Math.min(slotDur, nextBoundary - effectiveStart);

      const safeWindow = Math.max(0.35, targetWindow);
      if (rawDur > safeWindow + 0.04) {
        appliedExtraSpeed = clamp(Number((rawDur / safeWindow).toFixed(3)), 1.0, maxAutoSpeed);
      }
    }

    const fittedDur = Number((rawDur / appliedExtraSpeed).toFixed(3));
    const effectiveEnd = Number((effectiveStart + fittedDur).toFixed(3));
    cursorEndSec = effectiveEnd + 0.03;

    let fitStatus = 'ok';
    const hardLimit = nextSeg ? Number(nextSeg.startSec) + 0.05 : Math.max(endSec + 1.0, videoDurationSec || Infinity);
    if (effectiveEnd > hardLimit || (fitMode === 'fit_slot' && fittedDur > slotDur + 0.25)) {
      fitStatus = 'overflow';
    } else if (appliedExtraSpeed > 1.03) {
      fitStatus = 'sped_up';
    }

    scheduled.push({
      ...seg,
      index: i + 1,
      slotDurationSec: Number(slotDur.toFixed(2)),
      appliedExtraSpeed: Number(appliedExtraSpeed.toFixed(2)),
      fittedDurationSec: fittedDur,
      effectiveStartSec: Number(effectiveStart.toFixed(3)),
      effectiveEndSec: effectiveEnd,
      fitStatus
    });
  }

  return scheduled;
}

/**
 * Extract raw 16-bit PCM sample buffer from a RIFF WAV file by locating the 'data' subchunk.
 */
function extractPcmDataFromWav(wavBuffer) {
  if (wavBuffer.length < 44 || wavBuffer.toString('ascii', 0, 4) !== 'RIFF') {
    throw new Error('Invalid RIFF WAV file');
  }
  let offset = 12;
  while (offset + 8 <= wavBuffer.length) {
    const chunkId = wavBuffer.toString('ascii', offset, offset + 4);
    const chunkSize = wavBuffer.readUInt32LE(offset + 4);
    if (chunkId === 'data') {
      const start = offset + 8;
      const end = Math.min(wavBuffer.length, start + chunkSize);
      return wavBuffer.subarray(start, end);
    }
    offset += 8 + chunkSize + (chunkSize % 2);
  }
  return wavBuffer.subarray(44);
}

function createWavBufferFromPcm(pcmBuffer, sampleRate = SAMPLE_RATE) {
  const header = Buffer.alloc(44);
  const byteRate = sampleRate * 2;
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcmBuffer.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // Mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(2, 32); // BlockAlign
  header.writeUInt16LE(16, 34); // BitsPerSample
  header.write('data', 36);
  header.writeUInt32LE(pcmBuffer.length, 40);
  return Buffer.concat([header, pcmBuffer]);
}

async function getSpeedFittedWavPath(wavPath, extraSpeed) {
  if (!extraSpeed || Math.abs(extraSpeed - 1.0) <= 0.02) {
    return wavPath;
  }
  const tag = Number(extraSpeed).toFixed(2).replace('.', '_');
  const fittedPath = `${wavPath}.fit_${tag}.wav`;
  if (fs.existsSync(fittedPath)) {
    return fittedPath;
  }
  const tempo = buildAtempoFilterString(extraSpeed);
  await runFfmpegArgs([
    '-i',
    wavPath,
    '-af',
    `${tempo},aresample=${SAMPLE_RATE}`,
    '-ar',
    String(SAMPLE_RATE),
    '-ac',
    '1',
    '-c:a',
    'pcm_s16le',
    fittedPath
  ]);
  return fittedPath;
}

let lastMasterVoiceTs = 0;

function nextVersionedVoiceTs() {
  const now = Date.now();
  lastMasterVoiceTs = now > lastMasterVoiceTs ? now : lastMasterVoiceTs + 1;
  return lastMasterVoiceTs;
}

export function scheduleFileCleanup(paths = []) {
  const unique = [...new Set(paths.filter(Boolean))];
  if (unique.length === 0) return;
  const t = setTimeout(() => {
    for (const p of unique) {
      fs.promises.unlink(p).catch(() => {});
    }
  }, 4000);
  t.unref?.();
}

/**
 * Sample-accurate 24kHz PCM timeline assembler: places all voiceover segments at their exact
 * effectiveStartSec timestamps without FFmpeg multi-input amix volume drops or CLI length limits.
 */
export async function assembleMasterVoiceTrack({
  projectId,
  scheduledSegments,
  totalDurationSec,
  trimTrailingSilence = false,
  previewOnly = false
}) {
  const readySegs = scheduledSegments.filter((s) => s.wavPath && fs.existsSync(s.wavPath));
  if (readySegs.length === 0) {
    throw new Error('Chưa có đoạn giọng đọc nào được tạo để ghép âm thanh.');
  }

  const maxSegEnd = Math.max(...readySegs.map((s) => Number(s.effectiveEndSec || 0)), 1);
  const timelineSec = trimTrailingSilence
    ? maxSegEnd + 0.5
    : Math.max(Number(totalDurationSec || 0), maxSegEnd) + 0.25;
  const totalSamples = Math.ceil(timelineSec * SAMPLE_RATE);
  const masterSamples = new Int32Array(totalSamples);
  const fadeSamples = Math.floor(0.008 * SAMPLE_RATE); // 8ms anti-click micro-fade

  for (const seg of readySegs) {
    const fittedWavPath = await getSpeedFittedWavPath(seg.wavPath, seg.appliedExtraSpeed);
    const wavBuf = await fs.promises.readFile(fittedWavPath);
    const pcmBytes = extractPcmDataFromWav(wavBuf);
    const sampleCount = Math.floor(pcmBytes.length / 2);
    const startOffset = Math.max(0, Math.round(Number(seg.effectiveStartSec || 0) * SAMPLE_RATE));

    for (let i = 0; i < sampleCount; i++) {
      const dstIdx = startOffset + i;
      if (dstIdx >= totalSamples) break;
      let val = pcmBytes.readInt16LE(i * 2);

      if (i < fadeSamples) {
        val = Math.round((val * i) / fadeSamples);
      } else if (i > sampleCount - fadeSamples) {
        val = Math.round((val * (sampleCount - i)) / fadeSamples);
      }
      masterSamples[dstIdx] += val;
    }
  }

  const outPcm = Buffer.allocUnsafe(totalSamples * 2);
  for (let i = 0; i < totalSamples; i++) {
    const s = masterSamples[i];
    const clamped = s > 32767 ? 32767 : s < -32768 ? -32768 : s;
    outPcm.writeInt16LE(clamped, i * 2);
  }

  // Unique versioned filenames prevent Windows EBUSY/Permission denied locks while browser streams previous audio
  const verTs = nextVersionedVoiceTs();
  const verTag = `${verTs}_${crypto.randomUUID().slice(0, 6)}`;
  const rawMasterWav = path.join(OUTPUTS_DIR, `vid_${projectId}_voice_raw_${verTag}.wav`);
  const normMasterWav = path.join(OUTPUTS_DIR, `vid_${projectId}_voice_${verTag}.wav`);
  const normMasterMp3 = path.join(OUTPUTS_DIR, `vid_${projectId}_voice_${verTag}.mp3`);

  await fs.promises.writeFile(rawMasterWav, createWavBufferFromPcm(outPcm, SAMPLE_RATE));

  try {
    if (previewOnly) {
      // Single-pass preview MP3: skips writing/reading unused 44.1kHz WAV (~2.5x faster on HDD)
      await runFfmpegArgs([
        '-i',
        rawMasterWav,
        '-af',
        'loudnorm=I=-16:TP=-1.5:LRA=11',
        '-ar',
        '24000',
        '-ac',
        '1',
        '-c:a',
        'libmp3lame',
        '-b:a',
        '128k',
        normMasterMp3
      ]);
      return { masterWavPath: '', masterMp3Path: normMasterMp3, version: verTs };
    }

    // Single-pass dual output for MP4 rendering (1 FFmpeg process instead of 2)
    await runFfmpegArgs([
      '-i',
      rawMasterWav,
      '-filter_complex',
      'loudnorm=I=-16:TP=-1.5:LRA=11,asplit=2[w][m]',
      '-map',
      '[w]',
      '-ar',
      '44100',
      '-ac',
      '1',
      '-c:a',
      'pcm_s16le',
      normMasterWav,
      '-map',
      '[m]',
      '-ar',
      '44100',
      '-ac',
      '1',
      '-c:a',
      'libmp3lame',
      '-b:a',
      '192k',
      normMasterMp3
    ]);
  } finally {
    fs.promises.unlink(rawMasterWav).catch(() => {});
  }

  return { masterWavPath: normMasterWav, masterMp3Path: normMasterMp3, version: verTs };
}

const masterSyncStates = new Map();

/**
 * Re-assemble preview master-voice.mp3/wav & output.srt in the background from already-cached segment WAVs.
 * - Coalesces rapid consecutive drags into a single trailing re-run on the latest DB row.
 * - NEVER overwrites segments_json (so slow FFmpeg encodes can never revert a newer drag).
 * - Uses versioned filenames + broadcasts SSE when the fresh audio is ready.
 */
export async function syncMasterVoiceForProject(projectId) {
  let state = masterSyncStates.get(projectId);
  if (state?.running) {
    state.rerun = true;
    return state.promise;
  }

  state = { running: true, rerun: false, promise: null };
  masterSyncStates.set(projectId, state);

  state.promise = (async () => {
    let lastResult = null;
    try {
      do {
        state.rerun = false;
        const row = db.prepare('SELECT * FROM video_projects WHERE id = ?').get(projectId);
        if (!row) break;
        if (row.status === 'synthesizing' || row.status === 'rendering') break;

        const snapshotSegmentsJson = row.segments_json;
        const snapshotConfigJson = row.editor_config_json;

        let config = { ...DEFAULT_EDITOR_CONFIG };
        let segments = [];
        try {
          config = { ...DEFAULT_EDITOR_CONFIG, ...JSON.parse(snapshotConfigJson || '{}') };
        } catch {}
        try {
          segments = JSON.parse(snapshotSegmentsJson || '[]');
        } catch {}

        const hydrated = hydrateSegmentsFromCache(segments, config, row.locked_model_id);
        const totalTimelineDur = getEditedTimelineDurationSec(
          row.video_duration_sec,
          config.freezeEffects
        );
        const scheduled = computeTimelineSchedule(hydrated, config, totalTimelineDur);
        const hasReady = scheduled.some((s) => s.wavPath && fs.existsSync(s.wavPath));
        if (!hasReady) {
          const prevFiles = [row.master_voice_wav, row.master_voice_mp3].filter(Boolean);
          if (prevFiles.length > 0 || row.master_voice_mp3 || row.master_voice_wav) {
            const srtPath = path.join(OUTPUTS_DIR, `vid_${projectId}.srt`);
            await fs.promises.writeFile(srtPath, exportSegmentsToSrt(scheduled), 'utf8').catch(() => {});
            db.prepare(`
              UPDATE video_projects
              SET master_voice_wav = '', master_voice_mp3 = '', master_voice_dirty = 0, output_srt = ?
              WHERE id = ?
            `).run(scheduled.length > 0 ? srtPath : '', projectId);
            scheduleFileCleanup(prevFiles);
            emitProjectUpdate(projectId);
          }
          break;
        }

        const { masterWavPath, masterMp3Path } = await assembleMasterVoiceTrack({
          projectId,
          scheduledSegments: scheduled,
          totalDurationSec: totalTimelineDur,
          trimTrailingSilence: true,
          previewOnly: true
        });

        const srtPath = path.join(OUTPUTS_DIR, `vid_${projectId}.srt`);
        await fs.promises.writeFile(srtPath, exportSegmentsToSrt(scheduled), 'utf8');

        // Re-check DB right before updating pointers so we never clobber a newer edit or busy render
        const latestRow = db.prepare('SELECT * FROM video_projects WHERE id = ?').get(projectId);
        if (!latestRow || latestRow.status === 'synthesizing' || latestRow.status === 'rendering') {
          scheduleFileCleanup([masterWavPath, masterMp3Path]);
          break;
        }

        const prevFiles = [];
        if (latestRow.master_voice_wav && latestRow.master_voice_wav !== masterWavPath) {
          prevFiles.push(latestRow.master_voice_wav);
        }
        if (latestRow.master_voice_mp3 && latestRow.master_voice_mp3 !== masterMp3Path) {
          prevFiles.push(latestRow.master_voice_mp3);
        }

        // Only update audio/SRT/dirty pointers — NEVER overwrite segments_json or raw_script!
        db.prepare(`
          UPDATE video_projects
          SET master_voice_wav = ?, master_voice_mp3 = ?, master_voice_dirty = 0, output_srt = ?
          WHERE id = ?
        `).run(masterWavPath, masterMp3Path, srtPath, projectId);

        scheduleFileCleanup(prevFiles);
        lastResult = { masterWavPath, masterMp3Path, srtPath };

        if (
          latestRow.segments_json !== snapshotSegmentsJson ||
          latestRow.editor_config_json !== snapshotConfigJson
        ) {
          state.rerun = true;
        } else {
          emitProjectUpdate(projectId);
        }
      } while (state.rerun);
      return lastResult;
    } finally {
      state.running = false;
      if (masterSyncStates.get(projectId) === state) {
        masterSyncStates.delete(projectId);
      }
    }
  })();

  return state.promise;
}

function buildSegmentCacheKey({ modelId, text, voiceId, styleId, baseSpeed }) {
  return crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        v: 'vid_seg_v1',
        modelId,
        text: String(text || '').trim(),
        voiceId,
        styleId,
        baseSpeed: Number(baseSpeed || 1.0).toFixed(2)
      })
    )
    .digest('hex');
}

function getPcmWavDurationSync(wavPath) {
  try {
    const st = fs.statSync(wavPath);
    if (st.size <= 44) return 0;
    return Number(((st.size - 44) / (SAMPLE_RATE * 2)).toFixed(3));
  } catch {
    return 0;
  }
}

/**
 * Re-link any segment whose wavPath was cleared (e.g. after script re-parse, Undo,
 * collaborator edit, or moved data/ folder) back to its existing cached WAV on disk.
 */
export function hydrateSegmentsFromCache(segments = [], config = {}, lockedModelId = '') {
  if (!Array.isArray(segments) || segments.length === 0) return [];
  const mergedCfg = { ...DEFAULT_EDITOR_CONFIG, ...(config || {}) };
  let orderedIds = null;

  return segments.map((seg) => {
    if (!seg) return seg;
    if (seg.wavPath && fs.existsSync(seg.wavPath)) {
      const dur = Number(seg.rawDurationSec || 0) || getPcmWavDurationSync(seg.wavPath);
      if (dur >= 0.08) {
        return seg.rawDurationSec === dur ? seg : { ...seg, rawDurationSec: dur };
      }
    }

    // 1. Check same filename inside current CACHE_DIR (handles moved data/ directory)
    if (seg.wavPath) {
      const relocated = path.join(CACHE_DIR, path.basename(seg.wavPath));
      if (fs.existsSync(relocated)) {
        const dur = Number(seg.rawDurationSec || 0) || getPcmWavDurationSync(relocated);
        if (dur >= 0.08) {
          return { ...seg, wavPath: relocated, rawDurationSec: dur };
        }
      }
    }

    // 2. Deterministic cache lookup by spokenText + voiceId + styleId + baseSpeed
    const spoken = String(seg.spokenText || seg.subtitleText || '').trim();
    if (!spoken) return seg;

    if (!orderedIds) {
      try {
        orderedIds = getOrderedTtsModels(mergedCfg.routingStrategy).map((m) => m.id);
      } catch {
        orderedIds = [];
      }
    }
    const candidateModels = [...new Set([seg.modelId, lockedModelId, ...orderedIds].filter(Boolean))];
    for (const modelId of candidateModels) {
      const cacheKey = buildSegmentCacheKey({
        modelId,
        text: spoken,
        voiceId: mergedCfg.voiceId,
        styleId: mergedCfg.styleId,
        baseSpeed: mergedCfg.baseSpeed
      });
      const cachedWav = path.join(CACHE_DIR, `vseg_${cacheKey}.wav`);
      if (fs.existsSync(cachedWav)) {
        const dur = getPcmWavDurationSync(cachedWav);
        if (dur >= 0.08) {
          return { ...seg, wavPath: cachedWav, modelId, rawDurationSec: dur };
        }
      }
    }
    return seg;
  });
}

function isPermanentModelFailure(err) {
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

export function emitProjectUpdate(projectId, { sourceClientId = '', project = null } = {}) {
  if (videoEvents.listenerCount(`video:${projectId}`) === 0) return;
  const proj = project || getVideoProjectById(projectId);
  if (proj) {
    videoEvents.emit(`video:${projectId}`, {
      ...proj,
      _sourceClientId: sourceClientId
    });
  }
}

export function emitVideoListChanged(projectId = '') {
  videoEvents.emit('list', { projectId, at: Date.now() });
}

/**
 * Merge newly synthesized audio bindings into the LATEST segments_json from SQLite
 * without overwriting concurrently added or edited segments, and auto-fit endSec
 * for manually added segments (autoFitEnd: true) when open timeline space exists.
 */
export function mergeSynthesizedSegments(latestSegments = [], synthesizedById = new Map()) {
  let endExpanded = false;
  const sorted = [...(latestSegments || [])]
    .map((s) => ({ ...s }))
    .sort((a, b) => Number(a.startSec || 0) - Number(b.startSec || 0));

  for (let i = 0; i < sorted.length; i++) {
    const seg = sorted[i];
    const entry = synthesizedById.get(seg.id);
    if (!entry) continue;
    const currentText = String(seg.spokenText || seg.subtitleText || '').trim();
    if (currentText !== entry.spokenText) continue;

    seg.wavPath = entry.wavPath;
    seg.modelId = entry.modelId;
    seg.rawDurationSec = entry.rawDurationSec;

    if (seg.autoFitEnd && entry.rawDurationSec > 0) {
      const startSec = Math.max(0, Number(seg.startSec || 0));
      let desiredEnd = Number((startSec + entry.rawDurationSec).toFixed(2));
      const nextSeg = sorted[i + 1] || null;
      if (nextSeg) {
        const maxAllowed = Number((Number(nextSeg.startSec || 0) - 0.15).toFixed(2));
        if (maxAllowed > startSec + 0.3) {
          desiredEnd = Math.min(desiredEnd, maxAllowed);
        }
      }
      const finalEnd = Number(Math.max(startSec + 0.3, desiredEnd).toFixed(2));
      if (Math.abs(finalEnd - Number(seg.endSec || 0)) >= 0.05) {
        seg.endSec = finalEnd;
        endExpanded = true;
      }
      seg.autoFitEnd = false;
    }
  }

  return {
    segments: sorted.map((s, idx) => ({ ...s, index: idx + 1 })),
    endExpanded
  };
}

const synthQueues = new Map();

export function getSynthesisQueueState(projectId) {
  const q = synthQueues.get(projectId);
  if (!q || !q.running) {
    return { activeSynthSegId: null, queuedSynthSegIds: [] };
  }
  return {
    activeSynthSegId: q.activeSegId || null,
    queuedSynthSegIds: q.items.map((it) => it.onlySegmentId || '__all__')
  };
}

export function enqueueVideoSynthesis(projectId, { skipCache = false, onlySegmentId = null } = {}) {
  let q = synthQueues.get(projectId);
  if (!q) {
    q = { running: false, activeSegId: null, items: [], promise: null };
    synthQueues.set(projectId, q);
  }

  const targetKey = onlySegmentId || '__all__';
  const alreadyActive = q.running && q.activeSegId === targetKey && !skipCache;
  const alreadyQueued = q.items.some((it) => (it.onlySegmentId || '__all__') === targetKey);

  if (!alreadyActive && !alreadyQueued) {
    if (!onlySegmentId) {
      // Full-project synthesis supersedes redundant queued single-segment requests
      q.items = [{ skipCache, onlySegmentId: null }];
    } else {
      q.items.push({ skipCache, onlySegmentId });
    }
  }

  if (q.running) {
    emitProjectUpdate(projectId);
    return q.promise;
  }

  q.running = true;
  q.promise = (async () => {
    try {
      while (q.items.length > 0) {
        const nextJob = q.items.shift();
        q.activeSegId = nextJob.onlySegmentId || '__all__';
        emitProjectUpdate(projectId);
        try {
          await synthesizeVideoProjectSegments(projectId, {
            ...nextJob,
            _hasQueuedFollowup: () => q.items.length > 0
          });
        } catch (err) {
          console.error(`[VideoProject ${projectId}] queued synthesize error:`, err);
        }
      }
    } finally {
      q.running = false;
      q.activeSegId = null;
      if (synthQueues.get(projectId) === q) {
        synthQueues.delete(projectId);
      }
      emitProjectUpdate(projectId);
    }
  })();

  return q.promise;
}

/**
 * Synthesize all (or a single) segment of a Video Project with STRICT SINGLE-MODEL LOCKING,
 * merge-on-write safety (never overwriting concurrently added/edited segments),
 * compute time-slot sync schedule, and pre-assemble the synced Master Voiceover MP3/WAV.
 */
export async function synthesizeVideoProjectSegments(
  projectId,
  { skipCache = false, onlySegmentId = null, _hasQueuedFollowup = null } = {}
) {
  const row = db.prepare('SELECT * FROM video_projects WHERE id = ?').get(projectId);
  if (!row) throw new Error('Không tìm thấy dự án video.');

  const segments = JSON.parse(row.segments_json || '[]');
  const config = { ...DEFAULT_EDITOR_CONFIG, ...JSON.parse(row.editor_config_json || '{}') };
  if (segments.length === 0) {
    throw new Error('Kịch bản chưa có phân đoạn nào để tạo giọng đọc.');
  }

  const initialTargets = onlySegmentId
    ? segments.filter((s) => s.id === onlySegmentId)
    : segments;
  if (onlySegmentId && initialTargets.length === 0) {
    throw new Error('Không tìm thấy phân đoạn cần tạo lại giọng (có thể danh sách vừa thay đổi).');
  }
  const nonEmptyTargets = initialTargets.filter((s) =>
    String(s.spokenText || s.subtitleText || '').trim()
  );
  if (nonEmptyTargets.length === 0) {
    throw new Error(
      onlySegmentId
        ? 'Vui lòng nhập nội dung lời đọc cho phân đoạn này trước khi tạo giọng.'
        : 'Vui lòng nhập nội dung lời đọc cho ít nhất 1 phân đoạn trước khi tạo giọng.'
    );
  }

  db.prepare(`
    UPDATE video_projects
    SET status = 'synthesizing', progress = 3, stage_message = 'Đang chuẩn bị tạo giọng đọc đồng nhất...',
        error_message = '', updated_at = ?
    WHERE id = ?
  `).run(nowIso(), projectId);
  emitProjectUpdate(projectId);

  try {
    let allModels = getOrderedTtsModels(config.routingStrategy);
    if (onlySegmentId && row.locked_model_id) {
      const locked = allModels.find((m) => m.id === row.locked_model_id);
      if (locked) {
        allModels = [locked, ...allModels.filter((m) => m.id !== row.locked_model_id)];
      }
    }

    const healthy = allModels.filter((m) => !isModelFullyCoolingDown(m));
    const cooling = allModels.filter((m) => isModelFullyCoolingDown(m));
    const modelQueue = healthy.length > 0 ? [...healthy, ...cooling] : allModels;

    let chosenModel = null;
    let synthesizedById = null;
    const errors = [];

    for (const candidateModel of modelQueue) {
      const working = hydrateSegmentsFromCache(
        segments.map((s) => ({ ...s })),
        config,
        onlySegmentId ? row.locked_model_id || candidateModel.id : candidateModel.id
      );
      let okAll = true;
      const targets = (
        onlySegmentId ? working.filter((s) => s.id === onlySegmentId) : working
      ).filter((s) => String(s.spokenText || s.subtitleText || '').trim());

      const candidateResults = new Map();

      for (let tIdx = 0; tIdx < targets.length; tIdx++) {
        const seg = targets[tIdx];
        const spoken = String(seg.spokenText || seg.subtitleText || '').trim();
        if (!spoken) continue;

        const cacheKey = buildSegmentCacheKey({
          modelId: candidateModel.id,
          text: spoken,
          voiceId: config.voiceId,
          styleId: config.styleId,
          baseSpeed: config.baseSpeed
        });
        const wavPath = path.join(CACHE_DIR, `vseg_${cacheKey}.wav`);

        if (!skipCache && fs.existsSync(wavPath)) {
          const dur = await getAudioDurationSec(wavPath);
          if (dur >= 0.08) {
            seg.wavPath = wavPath;
            seg.modelId = candidateModel.id;
            seg.rawDurationSec = dur;
          }
        }

        if (!seg.wavPath || seg.modelId !== candidateModel.id || skipCache || onlySegmentId) {
          let synth = null;
          let lastErr = null;
          for (let attempt = 0; attempt < 3; attempt++) {
            try {
              if (attempt > 0) {
                clearCooldownsForModel(candidateModel.id);
                await sleep(1400 * attempt);
              }
              synth = await synthesizeChunkWithFallback({
                text: spoken,
                voiceId: config.voiceId,
                styleId: config.styleId,
                speed: config.baseSpeed,
                routingStrategy: config.routingStrategy,
                explicitCandidates: [candidateModel]
              });
              break;
            } catch (err) {
              lastErr = err;
              if (isPermanentModelFailure(err)) break;
            }
          }

          if (!synth) {
            okAll = false;
            errors.push(`${candidateModel.id} (đoạn #${tIdx + 1}): ${lastErr?.message || 'Lỗi'}`);
            break;
          }

          const speedFactor = synth.result.applyExternalSpeed ? config.baseSpeed : 1.0;
          const { durationSec } = await convertSegmentToTrimmedWav({
            audioBuffer: synth.result.audioBuffer,
            mimeType: synth.result.mimeType,
            outWavPath: wavPath,
            baseSpeed: speedFactor
          });

          seg.wavPath = wavPath;
          seg.modelId = candidateModel.id;
          seg.rawDurationSec = durationSec;
        }

        candidateResults.set(seg.id, {
          wavPath: seg.wavPath,
          modelId: seg.modelId || candidateModel.id,
          rawDurationSec: seg.rawDurationSec,
          spokenText: spoken
        });

        const pct = Math.min(88, Math.round(((tIdx + 1) / targets.length) * 82) + 5);
        db.prepare(`
          UPDATE video_projects
          SET progress = ?, stage_message = ?, updated_at = ?
          WHERE id = ?
        `).run(
          pct,
          `Đang tạo giọng [${candidateModel.model}] đoạn ${tIdx + 1}/${targets.length}...`,
          nowIso(),
          projectId
        );
        emitProjectUpdate(projectId);
      }

      if (okAll) {
        chosenModel = candidateModel;
        synthesizedById = candidateResults;
        break;
      }
    }

    if (!chosenModel || !synthesizedById) {
      throw new Error(
        `Không thể hoàn tất tạo giọng đồng nhất cho kịch bản. Chi tiết: ${errors.slice(0, 4).join(' | ')}`
      );
    }

    // Re-read the LATEST DB row before writing so any concurrently added/edited segments (#6...) are NEVER lost!
    const latestRow = db.prepare('SELECT * FROM video_projects WHERE id = ?').get(projectId);
    if (!latestRow) return;
    let latestConfig = config;
    let latestSegments = segments;
    try {
      latestConfig = { ...DEFAULT_EDITOR_CONFIG, ...JSON.parse(latestRow.editor_config_json || '{}') };
    } catch {}
    try {
      latestSegments = JSON.parse(latestRow.segments_json || '[]');
    } catch {}

    const { segments: mergedSegs, endExpanded } = mergeSynthesizedSegments(
      latestSegments,
      synthesizedById
    );
    const hydratedLatest = hydrateSegmentsFromCache(mergedSegs, latestConfig, chosenModel.id);

    const totalTimelineDur = getEditedTimelineDurationSec(
      latestRow.video_duration_sec,
      latestConfig.freezeEffects
    );
    const scheduled = computeTimelineSchedule(hydratedLatest, latestConfig, totalTimelineDur);

    db.prepare(`
      UPDATE video_projects
      SET progress = 93, stage_message = 'Đang ghép trục âm thanh lồng tiếng theo mốc giờ...', updated_at = ?
      WHERE id = ?
    `).run(nowIso(), projectId);
    emitProjectUpdate(projectId);

    const { masterWavPath, masterMp3Path } = await assembleMasterVoiceTrack({
      projectId,
      scheduledSegments: scheduled,
      totalDurationSec: totalTimelineDur,
      trimTrailingSilence: true
    });

    const srtContent = exportSegmentsToSrt(scheduled);
    const srtPath = path.join(OUTPUTS_DIR, `vid_${projectId}.srt`);
    await fs.promises.writeFile(srtPath, srtContent, 'utf8');

    // Final re-read right before SQLite commit in case another segment was added during assembleMasterVoiceTrack
    const commitRow = db.prepare('SELECT * FROM video_projects WHERE id = ?').get(projectId);
    if (!commitRow) {
      scheduleFileCleanup([masterWavPath, masterMp3Path]);
      return;
    }
    let commitSegments = scheduled;
    let nextRawScript = commitRow.raw_script;
    if (commitRow.segments_json !== latestRow.segments_json) {
      try {
        const freshSegs = JSON.parse(commitRow.segments_json || '[]');
        const reMerged = mergeSynthesizedSegments(freshSegs, synthesizedById);
        commitSegments = computeTimelineSchedule(
          hydrateSegmentsFromCache(reMerged.segments, latestConfig, chosenModel.id),
          latestConfig,
          totalTimelineDur
        );
        if (reMerged.endExpanded) nextRawScript = exportSegmentsToSrt(commitSegments);
      } catch {}
    } else if (endExpanded) {
      nextRawScript = srtContent;
    }

    const prevFiles = [];
    if (commitRow.master_voice_wav && commitRow.master_voice_wav !== masterWavPath) {
      prevFiles.push(commitRow.master_voice_wav);
    }
    if (commitRow.master_voice_mp3 && commitRow.master_voice_mp3 !== masterMp3Path) {
      prevFiles.push(commitRow.master_voice_mp3);
    }

    const moreQueued = typeof _hasQueuedFollowup === 'function' && _hasQueuedFollowup();
    db.prepare(`
      UPDATE video_projects
      SET status = ?, progress = ?,
          stage_message = ?,
          raw_script = ?,
          segments_json = ?, locked_model_id = ?,
          master_voice_wav = ?, master_voice_mp3 = ?, master_voice_dirty = 0, output_srt = ?, updated_at = ?
      WHERE id = ?
    `).run(
      moreQueued ? 'synthesizing' : 'ready',
      moreQueued ? 95 : 100,
      moreQueued
        ? 'Đã xong phân đoạn, đang chuyển sang phân đoạn tiếp theo trong hàng đợi...'
        : 'Đã ghép xong giọng đọc khớp timeline! Sẵn sàng xem thử & xuất MP4.',
      nextRawScript,
      JSON.stringify(commitSegments),
      chosenModel.id,
      masterWavPath,
      masterMp3Path,
      srtPath,
      nowIso(),
      projectId
    );
    scheduleFileCleanup(prevFiles);
    emitProjectUpdate(projectId);
  } catch (err) {
    db.prepare(`
      UPDATE video_projects
      SET status = 'failed', error_message = ?, stage_message = 'Tạo giọng đọc thất bại', updated_at = ?
      WHERE id = ?
    `).run(err.message || 'Lỗi tạo giọng đọc', nowIso(), projectId);
    emitProjectUpdate(projectId);
  }
}

function formatAssTime(sec) {
  const s = Math.max(0, Number(sec || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const whole = Math.floor(s % 60);
  const cs = Math.floor((s - Math.floor(s)) * 100);
  return `${h}:${String(m).padStart(2, '0')}:${String(whole).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function escapeAssText(text) {
  return String(text || '')
    .replace(/\\/g, '\\\\')
    .replace(/\{/g, '(')
    .replace(/\}/g, ')')
    .replace(/\r?\n/g, '\\N')
    .trim();
}

function hexToAssColor(hex, opacity = 1.0) {
  const clean = String(hex || '#000000').trim().replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const valid = /^[0-9a-fA-F]{6}$/.test(full) ? full : '000000';
  const rr = valid.slice(0, 2).toUpperCase();
  const gg = valid.slice(2, 4).toUpperCase();
  const bb = valid.slice(4, 6).toUpperCase();
  const clampedOpacity = clamp(Number.isFinite(Number(opacity)) ? Number(opacity) : 1, 0, 1);
  // ASS alpha is inverted: 00 = fully opaque, FF = fully transparent
  const aa = Math.round((1 - clampedOpacity) * 255)
    .toString(16)
    .padStart(2, '0')
    .toUpperCase();
  return `&H${aa}${bb}${gg}${rr}`;
}

export function resolveSubtitleFontSize( { subtitleFontSize, subtitleSize } = {}) {
  const explicit = Number(subtitleFontSize);
  if (Number.isFinite(explicit) && explicit >= 18) {
    return Math.round(clamp(explicit, 22, 76));
  }
  return subtitleSize === 'large' ? 54 : subtitleSize === 'small' ? 34 : 42;
}

export function buildAssSubtitleContent({
  scheduledSegments,
  trimStartSec = 0,
  trimEndSec = 0,
  videoSpeed = 1.0,
  subtitleSize = 'medium',
  subtitleFontSize = null,
  subtitlePosition = 'bottom',
  subtitleMarginV = 52,
  subtitleTextColor = '#ffffff',
  subtitleBgColor = '#000000',
  subtitleBgOpacity = 0.75,
  subtitleOutlineColor = '#000000',
  subtitleOutlineWidth = 2,
  subtitleBold = true
}) {
  const fontSize = resolveSubtitleFontSize({ subtitleFontSize, subtitleSize });
  const alignment = subtitlePosition === 'top' ? 8 : subtitlePosition === 'middle' ? 5 : 2;
  const marginV = Math.round(clamp(Number(subtitleMarginV ?? 52), 12, 240));
  const boldFlag = subtitleBold === false ? 0 : -1;
  const bgOpacity = clamp(Number(subtitleBgOpacity ?? 0.75), 0, 1);
  const outlineW = clamp(Number(subtitleOutlineWidth ?? 2), 0, 6);

  const primaryAss = hexToAssColor(subtitleTextColor || '#ffffff', 1.0);
  const hasBgBox = bgOpacity > 0.01;
  // In ASS/libass: BorderStyle=3 draws an opaque/translucent background box using OutlineColour
  const borderStyle = hasBgBox ? 3 : 1;
  const outlineAss = hasBgBox
    ? hexToAssColor(subtitleBgColor || '#000000', bgOpacity)
    : hexToAssColor(subtitleOutlineColor || '#000000', outlineW > 0 ? 1.0 : 0.0);
  const backAss = hasBgBox
    ? hexToAssColor(subtitleBgColor || '#000000', bgOpacity)
    : '&H80000000';
  const assOutlineSize = hasBgBox
    ? Math.max(8, Math.round(fontSize * 0.26))
    : Number((outlineW * 1.4).toFixed(1));
  const assShadow = hasBgBox ? 0 : outlineW > 0 ? 1 : 0;

  const speed = clamp(Number(videoSpeed || 1.0), 0.5, 2.0);
  const effectiveTrimEnd = trimEndSec > trimStartSec ? trimEndSec : Infinity;

  const header = `[Script Info]
ScriptType: v4.00+
PlayResX: 1920
PlayResY: 1080
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Arial,${fontSize},${primaryAss},&H000000FF,${outlineAss},${backAss},${boldFlag},0,0,0,100,100,0,0,${borderStyle},${assOutlineSize},${assShadow},${alignment},80,80,${marginV},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text`;

  const events = [];
  for (const seg of scheduledSegments) {
    const rawStart = Number(seg.effectiveStartSec ?? seg.startSec ?? 0);
    const rawEnd = Number(
      seg.effectiveEndSec && seg.effectiveEndSec > rawStart
        ? seg.effectiveEndSec
        : seg.endSec || rawStart + 2
    );
    if (rawEnd <= trimStartSec || rawStart >= effectiveTrimEnd) continue;

    const adjStart = Math.max(0, (rawStart - trimStartSec) / speed);
    const adjEnd = Math.max(adjStart + 0.25, (Math.min(rawEnd, effectiveTrimEnd) - trimStartSec) / speed);
    const text = escapeAssText(seg.subtitleText || seg.spokenText || '');
    if (!text) continue;

    events.push(`Dialogue: 0,${formatAssTime(adjStart)},${formatAssTime(adjEnd)},Default,,0,0,0,,${text}`);
  }

  return `${header}\n${events.join('\n')}\n`;
}

export async function renderStickersToPngs({
  stickers,
  canvasWidth,
  canvasHeight,
  outDir
}) {
  if (!stickers || stickers.length === 0) return [];
  const payload = JSON.stringify({
    canvasWidth,
    canvasHeight,
    outDir,
    stickers
  });

  const stdout = await new Promise((resolve, reject) => {
    const proc = spawn(PYTHON_BIN, [STICKER_RENDERER_SCRIPT], {
      stdio: ['pipe', 'pipe', 'pipe']
    });
    let out = '';
    let err = '';
    const timer = setTimeout(() => {
      proc.kill();
      reject(new Error('Tạo hình ảnh sticker quá thời gian.'));
    }, 60000);

    proc.stdout.on('data', (c) => {
      out += c.toString();
    });
    proc.stderr.on('data', (c) => {
      err += c.toString();
    });
    proc.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    proc.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(out);
      else reject(new Error(err.trim() || `Sticker renderer exit ${code}`));
    });

    proc.stdin.write(payload);
    proc.stdin.end();
  });

  const parsed = JSON.parse(stdout || '{}');
  return parsed.rendered || [];
}

export function normalizeFreezeEffects(freezeEffects, totalBaseDur = Infinity) {
  return (freezeEffects || [])
    .filter((f) => f && Number(f.durationSec ?? (Number(f.endSec || 0) - Number(f.startSec || 0))) > 0.1)
    .map((f) => {
      const rawSrc = Number(f.sourceSec ?? f.startSec ?? 0);
      const sourceSec = clamp(rawSrc, 0, Number.isFinite(totalBaseDur) ? totalBaseDur : rawSrc);
      const rawDur =
        f.durationSec !== undefined
          ? Number(f.durationSec)
          : Math.max(0.5, Number(f.endSec || 0) - Number(f.startSec || 0));
      const durationSec = clamp(rawDur, 0.3, 120);
      return {
        ...f,
        sourceSec: Number(sourceSec.toFixed(3)),
        durationSec: Number(durationSec.toFixed(3))
      };
    })
    .sort((a, b) => a.sourceSec - b.sourceSec);
}

export function getEditedTimelineDurationSec(baseDurSec, freezeEffects) {
  const base = Math.max(0, Number(baseDurSec || 0));
  const freezes = normalizeFreezeEffects(freezeEffects, base);
  const extra = freezes.reduce((sum, f) => sum + f.durationSec, 0);
  return Number((base + extra).toFixed(3));
}

function mapSourceSecToTimelineSec(sourceSec, sortedFreezes, includeAtPoint = false) {
  let acc = 0;
  for (const f of sortedFreezes) {
    if (includeAtPoint ? f.sourceSec <= sourceSec + 0.001 : f.sourceSec < sourceSec - 0.001) {
      acc += f.durationSec;
    }
  }
  return sourceSec + acc;
}

export function buildZoomPanFilterString(
  zoomEffects,
  { trimStart = 0, trimEnd = Infinity, videoSpeed = 1.0, outW = 1280, outH = 720, fps = 30 } = {}
) {
  const active = (zoomEffects || [])
    .filter((z) => z && Number(z.endSec || 0) > trimStart && Number(z.startSec || 0) < trimEnd)
    .map((z) => {
      const adjStart = Math.max(0, (Number(z.startSec || 0) - trimStart) / videoSpeed);
      const effEnd = Number.isFinite(trimEnd)
        ? Math.min(Number(z.endSec || 0), trimEnd)
        : Number(z.endSec || 0);
      const adjEnd = Math.max(adjStart + 0.3, (effEnd - trimStart) / videoSpeed);
      const dur = adjEnd - adjStart;
      const ease = clamp(Number(z.easeSec ?? 0.45), 0.05, Math.max(0.05, dur * 0.48));
      const amp = clamp(Number(z.zoomScale ?? 1.6), 1.05, 4.0) - 1;
      const fx = clamp(Number(z.focusX ?? 50), 0, 100) / 100;
      const fy = clamp(Number(z.focusY ?? 50), 0, 100) / 100;
      return { adjStart, adjEnd, ease, amp, fx, fy };
    });

  if (active.length === 0) return '';

  const dzTerms = active.map(
    (z) =>
      `if(between(it,${z.adjStart.toFixed(3)},${z.adjEnd.toFixed(3)}),${z.amp.toFixed(3)}*min(1,min((it-${z.adjStart.toFixed(3)})/${z.ease.toFixed(3)},(${z.adjEnd.toFixed(3)}-it)/${z.ease.toFixed(3)})),0)`
  );
  const totalDzExpr = dzTerms.join('+');
  const zExpr = `min(4,1+(${totalDzExpr}))`;

  let xExpr;
  let yExpr;
  if (active.length === 1) {
    xExpr = `${active[0].fx.toFixed(4)}*(iw-iw/zoom)`;
    yExpr = `${active[0].fy.toFixed(4)}*(ih-ih/zoom)`;
  } else {
    const fxNum = active.map((z, i) => `(${dzTerms[i]})*${z.fx.toFixed(4)}`).join('+');
    const fyNum = active.map((z, i) => `(${dzTerms[i]})*${z.fy.toFixed(4)}`).join('+');
    xExpr = `(if(gt(${totalDzExpr},0.001),(${fxNum})/(${totalDzExpr}),0.5))*(iw-iw/zoom)`;
    yExpr = `(if(gt(${totalDzExpr},0.001),(${fyNum})/(${totalDzExpr}),0.5))*(ih-ih/zoom)`;
  }

  const safeFps = clamp(Math.round(Number(fps || 30)), 15, 60);
  return `fps=${safeFps},zoompan=z='${zExpr}':x='${xExpr}':y='${yExpr}':d=1:s=${outW}x${outH}:fps=${safeFps}`;
}

function getTargetOutputDimensions(row, config) {
  const srcW = Math.max(2, Number(row.video_width || 1920));
  const srcH = Math.max(2, Number(row.video_height || 1080));
  if (config.resolution === '1080p') {
    return {
      outW: Math.max(2, Math.round((srcW * 1080) / srcH / 2) * 2),
      outH: 1080
    };
  }
  if (config.resolution === '720p') {
    return {
      outW: Math.max(2, Math.round((srcW * 720) / srcH / 2) * 2),
      outH: 720
    };
  }
  return {
    outW: Math.max(2, Math.floor(srcW / 2) * 2),
    outH: Math.max(2, Math.floor(srcH / 2) * 2)
  };
}

/**
 * Render the final finished MP4 video combining trimmed/scaled video, optional burned-in
 * Vietnamese ASS subtitles, sticker/callout overlays, original audio, AI voiceover, and BGM.
 */
export async function renderVideoProjectMp4(projectId) {
  const row = db.prepare('SELECT * FROM video_projects WHERE id = ?').get(projectId);
  if (!row) throw new Error('Không tìm thấy dự án video.');
  if (!row.source_video_path || !fs.existsSync(row.source_video_path)) {
    throw new Error('Chưa tải lên file video gốc.');
  }

  const config = { ...DEFAULT_EDITOR_CONFIG, ...JSON.parse(row.editor_config_json || '{}') };
  const rawSegments = hydrateSegmentsFromCache(
    JSON.parse(row.segments_json || '[]'),
    config,
    row.locked_model_id
  );
  let rawStickers = [];
  try {
    rawStickers = JSON.parse(row.stickers_json || '[]');
  } catch {}
  const allFreezes = normalizeFreezeEffects(config.freezeEffects, row.video_duration_sec || Infinity);
  const totalTimelineDur = getEditedTimelineDurationSec(row.video_duration_sec, allFreezes);
  const scheduled = computeTimelineSchedule(rawSegments, config, totalTimelineDur);

  const hasReadyVoice = scheduled.some((s) => s.wavPath && fs.existsSync(s.wavPath));
  if (!hasReadyVoice) {
    throw new Error('Vui lòng bấm "Tạo Giọng Đọc Cho Kịch Bản" trước khi xuất video thành phẩm.');
  }

  db.prepare(`
    UPDATE video_projects
    SET status = 'rendering', progress = 5,
        stage_message = 'Đang đồng bộ trục âm thanh & đồ họa sticker...', error_message = '', updated_at = ?
    WHERE id = ?
  `).run(nowIso(), projectId);
  emitProjectUpdate(projectId);

  const assFilename = `sub_${projectId}.ass`;
  const assFullPath = path.join(OUTPUTS_DIR, assFilename);
  const stickerTmpDir = path.join(OUTPUTS_DIR, `stk_tmp_${projectId}_${crypto.randomUUID()}`);

  try {
    // Re-assemble master voice track with latest timeline edits (timestamps / fitMode / maxAutoSpeed)
    const { masterWavPath, masterMp3Path } = await assembleMasterVoiceTrack({
      projectId,
      scheduledSegments: scheduled,
      totalDurationSec: totalTimelineDur
    });

    const trimStart = clamp(Number(config.trimStartSec || 0), 0, Math.max(0, row.video_duration_sec - 0.5));
    const trimEnd =
      Number(config.trimEndSec) > trimStart + 0.3
        ? Math.min(Number(config.trimEndSec), row.video_duration_sec || Infinity)
        : row.video_duration_sec;
    const videoSpeed = clamp(Number(config.videoSpeed || 1.0), 0.5, 2.0);

    const activeFreezes = allFreezes.filter(
      (f) => f.sourceSec >= trimStart - 0.001 && f.sourceSec <= trimEnd + 0.001
    );
    const timelineTrimStart = mapSourceSecToTimelineSec(trimStart, allFreezes, false);
    const timelineTrimEnd = mapSourceSecToTimelineSec(trimEnd, allFreezes, true);
    const timelineSpan = Math.max(0.5, timelineTrimEnd - timelineTrimStart);
    const expectedOutDur = timelineSpan / videoSpeed;

    const { outW, outH } = getTargetOutputDimensions(row, config);
    const renderFps = clamp(Math.round(Number(row.video_fps || 30)), 15, 60);

    const visibleZooms = (config.zoomEffects || []).filter(
      (z) => z && Number(z.endSec || 0) > timelineTrimStart && Number(z.startSec || 0) < timelineTrimEnd
    );

    const visibleStickers = rawStickers.filter(
      (s) => Number(s.endSec || 0) > timelineTrimStart && Number(s.startSec || 0) < timelineTrimEnd
    );
    const renderedStickers =
      visibleStickers.length > 0
        ? await renderStickersToPngs({
            stickers: visibleStickers,
            canvasWidth: outW,
            canvasHeight: outH,
            outDir: stickerTmpDir
          })
        : [];

    // Build moving + inserted freeze pieces on source video when activeFreezes exist
    const concatPieces = [];
    if (activeFreezes.length > 0) {
      await fs.promises.mkdir(stickerTmpDir, { recursive: true });
      let cursor = trimStart;
      for (let i = 0; i < activeFreezes.length; i++) {
        const fr = activeFreezes[i];
        if (fr.sourceSec - cursor > 0.04) {
          concatPieces.push({ kind: 'video', start: cursor, end: fr.sourceSec });
        }
        const freezeSrcSec = clamp(
          fr.sourceSec,
          0,
          Math.max(0, (row.video_duration_sec || trimEnd) - 0.05)
        );
        const frPngPath = path.join(stickerTmpDir, `freeze_${i}.png`);
        await runFfmpegArgs([
          '-ss',
          freezeSrcSec.toFixed(3),
          '-i',
          path.resolve(row.source_video_path),
          '-frames:v',
          '1',
          '-vf',
          `scale=${outW}:${outH}`,
          frPngPath
        ]);
        concatPieces.push({
          kind: 'freeze',
          pngPath: frPngPath,
          durSec: fr.durationSec / videoSpeed
        });
        cursor = Math.max(cursor, fr.sourceSec);
      }
      if (trimEnd - cursor > 0.04) {
        concatPieces.push({ kind: 'video', start: cursor, end: trimEnd });
      }
    }

    const outMp4Path = path.join(OUTPUTS_DIR, `vid_${projectId}_final.mp4`);

    const args = [];
    const pieceInputIndices = [];
    if (concatPieces.length === 0) {
      // Input 0: Single Source Video
      if (trimStart > 0) args.push('-ss', trimStart.toFixed(3));
      if (trimEnd > trimStart) args.push('-to', trimEnd.toFixed(3));
      args.push('-i', path.resolve(row.source_video_path));
      pieceInputIndices.push(0);
    } else {
      for (let pIdx = 0; pIdx < concatPieces.length; pIdx++) {
        const pc = concatPieces[pIdx];
        pieceInputIndices.push(pIdx);
        if (pc.kind === 'video') {
          args.push('-ss', pc.start.toFixed(3), '-to', pc.end.toFixed(3), '-i', path.resolve(row.source_video_path));
        } else {
          args.push(
            '-loop',
            '1',
            '-framerate',
            String(renderFps),
            '-t',
            pc.durSec.toFixed(3),
            '-i',
            path.resolve(pc.pngPath)
          );
        }
      }
    }

    const voiceInputIdx = pieceInputIndices.length;
    // Master Voiceover WAV (aligned to edited timeline -> trim from timelineTrimStart)
    if (timelineTrimStart > 0) args.push('-ss', timelineTrimStart.toFixed(3));
    if (timelineTrimEnd > timelineTrimStart) args.push('-to', timelineTrimEnd.toFixed(3));
    args.push('-i', path.resolve(masterWavPath));

    // Optional Background Music (looped)
    const hasBgm =
      Boolean(row.bgm_path && fs.existsSync(row.bgm_path)) && Number(config.bgmVolume || 0) > 0.005;
    const bgmInputIdx = voiceInputIdx + 1;
    if (hasBgm) {
      args.push('-stream_loop', '-1', '-i', path.resolve(row.bgm_path));
    }

    const stickerInputStartIdx = hasBgm ? bgmInputIdx + 1 : voiceInputIdx + 1;
    for (const stk of renderedStickers) {
      if (stk.isAnimated) {
        args.push('-stream_loop', '-1');
      }
      args.push('-i', path.resolve(stk.pngPath));
    }

    // Build Video Filter chain (concat moving+freeze -> zoom in/out -> sticker overlays -> ASS subtitles)
    const filterComplexParts = [];
    let curVideoPad = 'vbase';
    const scaleFilter =
      visibleZooms.length > 0 || concatPieces.length > 0
        ? `scale=${outW}:${outH}`
        : config.resolution === '1080p'
          ? 'scale=-2:1080'
          : config.resolution === '720p'
            ? 'scale=-2:720'
            : 'scale=trunc(iw/2)*2:trunc(ih/2)*2';
    const ptsFilter =
      Math.abs(videoSpeed - 1.0) > 0.01 ? [`setpts=${(1 / videoSpeed).toFixed(5)}*PTS`] : [];

    if (concatPieces.length === 0) {
      filterComplexParts.push(`[0:v]${[...ptsFilter, scaleFilter].join(',')}[${curVideoPad}]`);
    } else {
      const piecePads = [];
      for (let pIdx = 0; pIdx < concatPieces.length; pIdx++) {
        const pc = concatPieces[pIdx];
        const pad = `vpc_${pIdx}`;
        if (pc.kind === 'video') {
          filterComplexParts.push(
            `[${pIdx}:v]${[...ptsFilter, scaleFilter, `fps=${renderFps}`, 'setsar=1'].join(',')}[${pad}]`
          );
        } else {
          filterComplexParts.push(
            `[${pIdx}:v]${[`scale=${outW}:${outH}`, `fps=${renderFps}`, 'setsar=1'].join(',')}[${pad}]`
          );
        }
        piecePads.push(`[${pad}]`);
      }
      filterComplexParts.push(
        `${piecePads.join('')}concat=n=${piecePads.length}:v=1:a=0,fps=${renderFps}[${curVideoPad}]`
      );
    }

    const zoomFilterStr = buildZoomPanFilterString(visibleZooms, {
      trimStart: timelineTrimStart,
      trimEnd: timelineTrimEnd,
      videoSpeed,
      outW,
      outH,
      fps: renderFps
    });
    if (zoomFilterStr) {
      filterComplexParts.push(`[${curVideoPad}]${zoomFilterStr}[vzoom]`);
      curVideoPad = 'vzoom';
    }

    for (let k = 0; k < renderedStickers.length; k++) {
      const stk = renderedStickers[k];
      const inputIdx = stickerInputStartIdx + k;
      const adjStart = Math.max(0, (stk.startSec - timelineTrimStart) / videoSpeed);
      const adjEnd = Math.max(
        adjStart + 0.1,
        (Math.min(stk.endSec, timelineTrimEnd) - timelineTrimStart) / videoSpeed
      );
      if (stk.type === 'blur_box') {
        const bx = Math.max(0, Math.min(outW - 4, stk.xPx));
        const by = Math.max(0, Math.min(outH - 4, stk.yPx));
        const bw = Math.max(4, Math.min(outW - bx, stk.width));
        const bh = Math.max(4, Math.min(outH - by, stk.height));
        const sigma = Math.max(2, Math.min(40, Number(stk.blurAmount || 14) * (outH / 720)));
        const blurBgPad = `vblbg_${k}`;
        const blurSrcPad = `vblsrc_${k}`;
        const blurCroppedPad = `vblcr_${k}`;
        const blurDonePad = `vbl_${k}`;
        filterComplexParts.push(
          `[${curVideoPad}]split=2[${blurBgPad}][${blurSrcPad}]`,
          `[${blurSrcPad}]crop=${bw}:${bh}:${bx}:${by},gblur=sigma=${sigma.toFixed(1)}:steps=2[${blurCroppedPad}]`,
          `[${blurBgPad}][${blurCroppedPad}]overlay=x=${bx}:y=${by}:enable='between(t,${adjStart.toFixed(3)},${adjEnd.toFixed(3)})'[${blurDonePad}]`
        );
        curVideoPad = blurDonePad;
      }
      const nextPad = `vstk_${k}`;
      const animSuffix = stk.isAnimated ? ':shortest=1' : '';
      filterComplexParts.push(
        `[${curVideoPad}][${inputIdx}:v]overlay=x=${stk.xPx}:y=${stk.yPx}:enable='between(t,${adjStart.toFixed(3)},${adjEnd.toFixed(3)})'${animSuffix}[${nextPad}]`
      );
      curVideoPad = nextPad;
    }

    if (config.burnSubtitles) {
      const assText = buildAssSubtitleContent({
        scheduledSegments: scheduled,
        trimStartSec: timelineTrimStart,
        trimEndSec: timelineTrimEnd,
        videoSpeed,
        subtitleSize: config.subtitleSize,
        subtitleFontSize: config.subtitleFontSize,
        subtitlePosition: config.subtitlePosition,
        subtitleMarginV: config.subtitleMarginV,
        subtitleTextColor: config.subtitleTextColor,
        subtitleBgColor: config.subtitleBgColor,
        subtitleBgOpacity: config.subtitleBgOpacity,
        subtitleOutlineColor: config.subtitleOutlineColor,
        subtitleOutlineWidth: config.subtitleOutlineWidth,
        subtitleBold: config.subtitleBold
      });
      await fs.promises.writeFile(assFullPath, assText, 'utf8');
      filterComplexParts.push(`[${curVideoPad}]ass=${assFilename}[vout]`);
    } else {
      filterComplexParts.push(`[${curVideoPad}]null[vout]`);
    }

    const audioMixInputs = [];
    const voiceVol = clamp(Number(config.voiceVolume ?? 1.0), 0, 2.5);
    const voiceTempo = buildAtempoFilterString(videoSpeed);
    const voiceChain = [
      ...(voiceTempo ? [voiceTempo] : []),
      `volume=${voiceVol.toFixed(3)}`,
      'aresample=44100'
    ].join(',');
    filterComplexParts.push(`[${voiceInputIdx}:a]${voiceChain}[avoice]`);
    audioMixInputs.push('[avoice]');

    const useOrigAudio = Boolean(row.has_audio) && Number(config.originalVolume || 0) > 0.005;
    if (useOrigAudio) {
      const origVol = clamp(Number(config.originalVolume), 0, 2.0);
      if (concatPieces.length === 0) {
        const origChain = [
          ...(voiceTempo ? [voiceTempo] : []),
          `volume=${origVol.toFixed(3)}`,
          'aresample=44100'
        ].join(',');
        filterComplexParts.push(`[0:a]${origChain}[aorig]`);
      } else {
        const aPads = [];
        for (let pIdx = 0; pIdx < concatPieces.length; pIdx++) {
          const pc = concatPieces[pIdx];
          const apad = `apc_${pIdx}`;
          if (pc.kind === 'video') {
            const chain = [
              ...(voiceTempo ? [voiceTempo] : []),
              `volume=${origVol.toFixed(3)}`,
              'aresample=44100',
              'aformat=sample_rates=44100:channel_layouts=stereo'
            ].join(',');
            filterComplexParts.push(`[${pIdx}:a]${chain}[${apad}]`);
          } else {
            filterComplexParts.push(
              `anullsrc=r=44100:cl=stereo:d=${pc.durSec.toFixed(3)}[${apad}]`
            );
          }
          aPads.push(`[${apad}]`);
        }
        filterComplexParts.push(`${aPads.join('')}concat=n=${aPads.length}:v=0:a=1[aorig]`);
      }
      audioMixInputs.push('[aorig]');
    }

    if (hasBgm) {
      const bgmVol = clamp(Number(config.bgmVolume), 0, 1.5);
      filterComplexParts.push(
        `[${bgmInputIdx}:a]volume=${bgmVol.toFixed(3)},aresample=44100,atrim=0:${expectedOutDur.toFixed(3)}[abgm]`
      );
      audioMixInputs.push('[abgm]');
    }

    if (audioMixInputs.length === 1) {
      filterComplexParts.push(`${audioMixInputs[0]}apad,atrim=0:${expectedOutDur.toFixed(3)}[aout]`);
    } else {
      filterComplexParts.push(
        `${audioMixInputs.join('')}amix=inputs=${audioMixInputs.length}:duration=longest:dropout_transition=0:normalize=0,atrim=0:${expectedOutDur.toFixed(3)}[aout]`
      );
    }

    args.push(
      '-filter_complex',
      filterComplexParts.join(';'),
      '-map',
      '[vout]',
      '-map',
      '[aout]',
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '20',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '192k',
      '-movflags',
      '+faststart',
      '-t',
      expectedOutDur.toFixed(3),
      '-progress',
      'pipe:1',
      '-nostats',
      path.resolve(outMp4Path)
    );

    db.prepare(`
      UPDATE video_projects
      SET progress = 12, stage_message = 'Đang render video MP4 thành phẩm bằng FFmpeg...', updated_at = ?
      WHERE id = ?
    `).run(nowIso(), projectId);
    emitProjectUpdate(projectId);

    await new Promise((resolve, reject) => {
      const proc = spawn(
        FFMPEG_BIN,
        ['-y', '-hide_banner', '-loglevel', 'error', ...args],
        { cwd: OUTPUTS_DIR, stdio: ['ignore', 'pipe', 'pipe'] }
      );

      let stderr = '';
      let lastPct = 12;

      proc.stdout.on('data', (chunk) => {
        const lines = chunk.toString().split(/\r?\n/);
        for (const line of lines) {
          if (line.startsWith('out_time_us=') || line.startsWith('out_time_ms=')) {
            const us = Number.parseInt(line.split('=')[1], 10);
            if (Number.isFinite(us) && us > 0 && expectedOutDur > 0) {
              const curSec = us / 1_000_000;
              const pct = clamp(Math.round((curSec / expectedOutDur) * 85) + 12, 12, 98);
              if (pct >= lastPct + 3) {
                lastPct = pct;
                db.prepare(`
                  UPDATE video_projects
                  SET progress = ?, stage_message = ?, updated_at = ?
                  WHERE id = ?
                `).run(pct, `Đang xuất video MP4 (${pct}%)...`, nowIso(), projectId);
                emitProjectUpdate(projectId);
              }
            }
          }
        }
      });

      proc.stderr.on('data', (chunk) => {
        stderr += chunk.toString();
      });

      proc.on('error', (err) => reject(err));
      proc.on('close', (code) => {
        if (code === 0) resolve();
        else reject(new Error(stderr.trim() || `FFmpeg render failed (code ${code})`));
      });
    });

    const stat = await fs.promises.stat(outMp4Path);
    const srtPath = path.join(OUTPUTS_DIR, `vid_${projectId}.srt`);
    await fs.promises.writeFile(srtPath, exportSegmentsToSrt(scheduled), 'utf8');

    const latestRenderRow = db.prepare('SELECT master_voice_wav, master_voice_mp3 FROM video_projects WHERE id = ?').get(projectId);
    const prevVoiceFiles = [];
    if (latestRenderRow?.master_voice_wav && latestRenderRow.master_voice_wav !== masterWavPath) {
      prevVoiceFiles.push(latestRenderRow.master_voice_wav);
    }
    if (latestRenderRow?.master_voice_mp3 && latestRenderRow.master_voice_mp3 !== masterMp3Path) {
      prevVoiceFiles.push(latestRenderRow.master_voice_mp3);
    }

    // Never overwrite segments_json on render completion so edits made mid-render are preserved
    db.prepare(`
      UPDATE video_projects
      SET status = 'completed', progress = 100,
          stage_message = 'Xuất video MP4 thành phẩm hoàn tất!',
          master_voice_wav = ?, master_voice_mp3 = ?, master_voice_dirty = 0,
          output_mp4 = ?, output_srt = ?, output_size_bytes = ?, updated_at = ?
      WHERE id = ?
    `).run(
      masterWavPath,
      masterMp3Path,
      outMp4Path,
      srtPath,
      stat.size,
      nowIso(),
      projectId
    );
    scheduleFileCleanup(prevVoiceFiles);
    emitProjectUpdate(projectId);
  } catch (err) {
    db.prepare(`
      UPDATE video_projects
      SET status = 'failed', error_message = ?, stage_message = 'Xuất video thất bại', updated_at = ?
      WHERE id = ?
    `).run(err.message || 'Lỗi xuất video', nowIso(), projectId);
    emitProjectUpdate(projectId);
  } finally {
    fs.promises.unlink(assFullPath).catch(() => {});
    fs.promises.rm(stickerTmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

export function formatVideoProjectRow(row) {
  if (!row) return null;
  let segments = [];
  let stickers = [];
  let editorConfig = { ...DEFAULT_EDITOR_CONFIG };
  try {
    segments = JSON.parse(row.segments_json || '[]');
  } catch {}
  try {
    stickers = JSON.parse(row.stickers_json || '[]');
  } catch {}
  try {
    editorConfig = { ...DEFAULT_EDITOR_CONFIG, ...JSON.parse(row.editor_config_json || '{}') };
  } catch {}

  const hydratedSegments = hydrateSegmentsFromCache(segments, editorConfig, row.locked_model_id);
  const totalTimelineDur = getEditedTimelineDurationSec(
    row.video_duration_sec,
    editorConfig.freezeEffects
  );
  const scheduled = computeTimelineSchedule(hydratedSegments, editorConfig, totalTimelineDur);

  const hasSourceVideo = Boolean(row.source_video_path && fs.existsSync(row.source_video_path));
  let sourceVideoVersion = '';
  if (hasSourceVideo) {
    try {
      sourceVideoVersion = path.basename(row.source_video_path, path.extname(row.source_video_path));
    } catch {
      sourceVideoVersion = String(Date.now());
    }
  }
  const hasBgm = Boolean(row.bgm_path && fs.existsSync(row.bgm_path));
  let bgmVersion = '';
  if (hasBgm) {
    try {
      bgmVersion = path.basename(row.bgm_path, path.extname(row.bgm_path));
    } catch {
      bgmVersion = String(Date.now());
    }
  }
  const hasMasterVoiceMp3 = Boolean(row.master_voice_mp3 && fs.existsSync(row.master_voice_mp3));
  const hasOutputMp4 = Boolean(row.output_mp4 && fs.existsSync(row.output_mp4));
  let masterVoiceVersion = 0;
  let outputMp4Version = 0;
  if (hasMasterVoiceMp3) {
    try {
      const m = String(row.master_voice_mp3).match(/_voice_(\d+)_/);
      const tsFromName = m ? Number(m[1]) : 0;
      masterVoiceVersion = Math.max(tsFromName, Math.floor(fs.statSync(row.master_voice_mp3).mtimeMs));
    } catch {}
  }
  if (hasOutputMp4) {
    try {
      outputMp4Version = Math.floor(fs.statSync(row.output_mp4).mtimeMs);
    } catch {}
  }

  const qState = getSynthesisQueueState(row.id);

  return {
    id: row.id,
    workspaceId: row.workspace_id || '',
    isShared: Boolean(row.is_shared),
    title: row.title,
    createdBy: row.created_by,
    status: row.status,
    progress: row.progress,
    stageMessage: row.stage_message,
    activeSynthSegId: qState.activeSynthSegId,
    queuedSynthSegIds: qState.queuedSynthSegIds,
    hasSourceVideo,
    sourceVideoVersion,
    sourceVideoName: row.source_video_name,
    videoDurationSec: row.video_duration_sec,
    videoWidth: row.video_width,
    videoHeight: row.video_height,
    videoFps: row.video_fps,
    hasAudio: Boolean(row.has_audio),
    hasBgm,
    bgmVersion,
    bgmName: row.bgm_name,
    rawScript: row.raw_script,
    segments: scheduled.map((s) => ({
      id: s.id,
      index: s.index,
      startSec: s.startSec,
      endSec: s.endSec,
      subtitleText: s.subtitleText,
      spokenText: s.spokenText,
      autoFitEnd: Boolean(s.autoFitEnd),
      hasAudio: Boolean(s.wavPath && fs.existsSync(s.wavPath)),
      audioKey: s.wavPath ? path.basename(s.wavPath) : '',
      modelId: s.modelId || '',
      rawDurationSec: s.rawDurationSec || 0,
      slotDurationSec: s.slotDurationSec || 0,
      appliedExtraSpeed: s.appliedExtraSpeed || 1.0,
      fittedDurationSec: s.fittedDurationSec || 0,
      effectiveStartSec: s.effectiveStartSec ?? s.startSec,
      effectiveEndSec: s.effectiveEndSec ?? s.endSec,
      fitStatus: s.fitStatus || 'pending'
    })),
    editorConfig,
    stickers,
    lockedModelId: row.locked_model_id,
    hasMasterVoiceMp3,
    masterVoiceVersion,
    hasOutputMp4,
    outputMp4Version,
    hasOutputSrt: Boolean(row.output_srt && fs.existsSync(row.output_srt)),
    outputSizeBytes: row.output_size_bytes,
    errorMessage: row.error_message,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

export function getVideoProjectById(id) {
  const row = db.prepare('SELECT * FROM video_projects WHERE id = ?').get(id);
  return formatVideoProjectRow(row);
}

function formatVideoProjectSummaryRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    workspaceId: row.workspace_id || '',
    isShared: Boolean(row.is_shared),
    title: row.title,
    createdBy: row.created_by,
    status: row.status,
    progress: row.progress,
    stageMessage: row.stage_message,
    sourceVideoName: row.source_video_name,
    videoDurationSec: row.video_duration_sec,
    videoWidth: row.video_width,
    videoHeight: row.video_height,
    videoFps: row.video_fps,
    hasAudio: Boolean(row.has_audio),
    hasOutputMp4: Boolean(row.output_mp4),
    outputSizeBytes: row.output_size_bytes,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

const SUMMARY_VIDEO_COLS = `
  id, workspace_id, is_shared, title, created_by, status, progress, stage_message,
  source_video_name, video_duration_sec, video_width, video_height, video_fps,
  has_audio, output_mp4, output_size_bytes, created_at, updated_at
`;

export function listVideoProjects({ workspaceId = '', limit = 25 } = {}) {
  if (workspaceId) {
    const rows = db
      .prepare(
        `SELECT ${SUMMARY_VIDEO_COLS} FROM video_projects WHERE (workspace_id = ? OR is_shared = 1) ORDER BY updated_at DESC LIMIT ?`
      )
      .all(workspaceId, limit);
    return rows.map(formatVideoProjectSummaryRow);
  }
  const rows = db
    .prepare(`SELECT ${SUMMARY_VIDEO_COLS} FROM video_projects ORDER BY updated_at DESC LIMIT ?`)
    .all(limit);
  return rows.map(formatVideoProjectSummaryRow);
}

export function deleteVideoProject(id) {
  const row = db.prepare('SELECT * FROM video_projects WHERE id = ?').get(id);
  if (!row) return false;
  for (const p of [
    row.source_video_path,
    row.bgm_path,
    row.master_voice_wav,
    row.master_voice_mp3,
    row.output_mp4,
    row.output_srt
  ]) {
    if (p && fs.existsSync(p)) {
      fs.promises.unlink(p).catch(() => {});
    }
  }
  db.prepare('DELETE FROM video_projects WHERE id = ?').run(id);
  videoEvents.emit(`video:${id}`, { id, _deleted: true });
  emitVideoListChanged(id);
  return true;
}

/**
 * Export a complete portable CapCut Desktop Draft (.zip) containing:
 * - draft_content.json & draft_meta_info.json (Video Track + split Voiceover Track + BGM Track + Editable Vietnamese Text Track)
 * - materials/ folder with source video, per-segment MP3 voice clips, and optional BGM
 * - subtitles.srt + 1-click MO_TRONG_CAPCUT.bat installer
 */
export async function exportVideoProjectCapCutZip(projectId) {
  const row = db.prepare('SELECT * FROM video_projects WHERE id = ?').get(projectId);
  if (!row) throw new Error('Không tìm thấy dự án video.');
  if (!row.source_video_path || !fs.existsSync(row.source_video_path)) {
    throw new Error('Không tìm thấy file video gốc để đóng gói CapCut Draft.');
  }

  const capcutConfig = { ...DEFAULT_EDITOR_CONFIG, ...JSON.parse(row.editor_config_json || '{}') };
  const capcutSegments = JSON.parse(row.segments_json || '[]');
  let capcutStickers = [];
  try {
    capcutStickers = JSON.parse(row.stickers_json || '[]');
  } catch {}
  const scheduled = computeTimelineSchedule(capcutSegments, capcutConfig, row.video_duration_sec);

  const safeFolderName = sanitizeDownloadFilename(row.title || 'VietVoice_CapCut', '');
  const runId = crypto.randomUUID();
  const workDir = path.join(OUTPUTS_DIR, `capcut_tmp_${runId}`);
  const draftOutDir = path.join(workDir, 'draft');
  const voiceTmpDir = path.join(workDir, 'voice_mp3');
  const zipOutPath = path.join(OUTPUTS_DIR, `capcut_${projectId}_${runId}.zip`);

  fs.mkdirSync(draftOutDir, { recursive: true });
  fs.mkdirSync(voiceTmpDir, { recursive: true });

  try {
    const segManifest = [];
    for (const seg of scheduled) {
      let audioPath = '';
      if (seg.wavPath && fs.existsSync(seg.wavPath)) {
        const mp3SegPath = path.join(voiceTmpDir, `seg_${String(seg.index).padStart(3, '0')}.mp3`);
        await convertWavToMp3({
          wavPath: seg.wavPath,
          outMp3Path: mp3SegPath,
          bitrate: '192k',
          normalizeAudio: true
        });
        audioPath = mp3SegPath;
      }

      segManifest.push({
        index: seg.index,
        startSec: seg.startSec,
        endSec: seg.endSec,
        effectiveStartSec: seg.effectiveStartSec ?? seg.startSec,
        effectiveEndSec: seg.effectiveEndSec ?? seg.endSec,
        appliedExtraSpeed: seg.appliedExtraSpeed || 1.0,
        subtitleText: seg.subtitleText || seg.spokenText || '',
        audioPath
      });
    }

    const payload = JSON.stringify({
      outputDir: draftOutDir,
      draftName: safeFolderName,
      draftUuid: crypto.randomUUID().toUpperCase(),
      videoPath: path.resolve(row.source_video_path),
      videoWidth: row.video_width || 1920,
      videoHeight: row.video_height || 1080,
      videoFps: row.video_fps || 30,
      trimStartSec: capcutConfig.trimStartSec || 0,
      trimEndSec: capcutConfig.trimEndSec || row.video_duration_sec || 0,
      videoSpeed: capcutConfig.videoSpeed || 1.0,
      originalVolume: capcutConfig.originalVolume ?? 0,
      voiceVolume: capcutConfig.voiceVolume ?? 1.0,
      bgmPath: row.bgm_path && fs.existsSync(row.bgm_path) ? path.resolve(row.bgm_path) : '',
      bgmVolume: capcutConfig.bgmVolume ?? 0.15,
      subtitleSize: capcutConfig.subtitleSize || 'medium',
      subtitleFontSize: resolveSubtitleFontSize(capcutConfig),
      subtitlePosition: capcutConfig.subtitlePosition || 'bottom',
      subtitleMarginV: capcutConfig.subtitleMarginV ?? 52,
      subtitleTextColor: capcutConfig.subtitleTextColor || '#ffffff',
      subtitleBgColor: capcutConfig.subtitleBgColor || '#000000',
      subtitleBgOpacity: capcutConfig.subtitleBgOpacity ?? 0.75,
      subtitleOutlineColor: capcutConfig.subtitleOutlineColor || '#000000',
      subtitleOutlineWidth: capcutConfig.subtitleOutlineWidth ?? 2,
      subtitleBold: capcutConfig.subtitleBold !== false,
      srtContent: exportSegmentsToSrt(scheduled),
      segments: segManifest,
      stickers: capcutStickers
    });

    await new Promise((resolve, reject) => {
      const proc = spawn(PYTHON_BIN, [CAPCUT_EXPORTER_SCRIPT], {
        stdio: ['pipe', 'pipe', 'pipe']
      });
      let stderr = '';
      const timer = setTimeout(() => {
        proc.kill();
        reject(new Error('Đóng gói CapCut Draft quá thời gian (timeout).'));
      }, 120000);

      proc.stderr.on('data', (chunk) => {
        stderr += chunk.toString();
      });
      proc.on('error', (err) => {
        clearTimeout(timer);
        reject(new Error(`Không thể chạy trình xuất CapCut: ${err.message}`));
      });
      proc.on('close', (code) => {
        clearTimeout(timer);
        if (code === 0) resolve();
        else reject(new Error(stderr.trim() || `Trình xuất CapCut lỗi (exit ${code})`));
      });

      proc.stdin.write(payload);
      proc.stdin.end();
    });

    await new Promise((resolve, reject) => {
      const output = fs.createWriteStream(zipOutPath);
      const archive = archiver('zip', { zlib: { level: 3 } }); // Fast compression for MP4/MP3 assets
      output.on('close', resolve);
      archive.on('error', reject);
      archive.pipe(output);
      archive.directory(draftOutDir, safeFolderName);
      archive.finalize();
    });

    return {
      zipPath: zipOutPath,
      downloadFilename: `${safeFolderName}_CapCut_Draft.zip`
    };
  } finally {
    fs.promises.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}
