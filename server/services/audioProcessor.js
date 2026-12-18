import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import archiver from 'archiver';

const execFileAsync = promisify(execFile);

const FFMPEG_BIN = process.env.FFMPEG_PATH || 'ffmpeg';
const FFPROBE_BIN = process.env.FFPROBE_PATH || 'ffprobe';

function parsePcmMime(mimeType) {
  const lower = String(mimeType || '').toLowerCase();
  const rateMatch = lower.match(/rate=(\d+)/);
  const channelsMatch = lower.match(/channels=(\d+)/);
  return {
    sampleRate: rateMatch ? Number(rateMatch[1]) : 24000,
    channels: channelsMatch ? Number(channelsMatch[1]) : 1
  };
}

function buildAtempoChain(speedFactor) {
  let s = Number(speedFactor || 1.0);
  if (Math.abs(s - 1.0) <= 0.01) return null;
  s = Math.max(0.5, Math.min(2.0, s));
  return `atempo=${s.toFixed(3)}`;
}

async function runFfmpeg(args) {
  try {
    await execFileAsync(FFMPEG_BIN, ['-y', '-hide_banner', '-loglevel', 'error', ...args], {
      maxBuffer: 10 * 1024 * 1024
    });
  } catch (err) {
    const detail = err.stderr || err.message || 'FFmpeg execution failed';
    throw new Error(`Lỗi xử lý âm thanh FFmpeg: ${detail}`);
  }
}

export async function getAudioDurationSec(filePath) {
  try {
    const { stdout } = await execFileAsync(FFPROBE_BIN, [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'default=noprint_wrappers=1:nokey=1',
      filePath
    ]);
    const sec = Number.parseFloat(stdout.trim());
    return Number.isFinite(sec) ? Number(sec.toFixed(2)) : 0;
  } catch {
    return 0;
  }
}

/**
 * Normalize raw TTS audio output (PCM L16, WAV, or MP3) into a uniform 24kHz mono WAV file
 * so chunks from different fallback models merge seamlessly.
 */
export async function convertBufferToStandardWav({
  audioBuffer,
  mimeType,
  outWavPath,
  speedFactor = 1.0
}) {
  const tmpId = crypto.randomUUID();
  const lowerMime = String(mimeType || '').toLowerCase();
  const isPcm = lowerMime.includes('pcm') || lowerMime.includes('l16');
  const isMp3 = lowerMime.includes('mp3') || lowerMime.includes('mpeg');
  const ext = isPcm ? 'pcm' : isMp3 ? 'mp3' : 'wav';
  const tmpInputPath = `${outWavPath}.${tmpId}.${ext}`;

  await fs.promises.writeFile(tmpInputPath, audioBuffer);

  try {
    const args = [];
    if (isPcm) {
      const { sampleRate, channels } = parsePcmMime(mimeType);
      args.push('-f', 's16le', '-ar', String(sampleRate), '-ac', String(channels));
    }
    args.push('-i', tmpInputPath);

    const filters = [];
    const tempo = buildAtempoChain(speedFactor);
    if (tempo) filters.push(tempo);
    // Trim excessive leading/trailing digital silence gently while preserving natural breath
    filters.push('aresample=24000');

    if (filters.length > 0) {
      args.push('-af', filters.join(','));
    }

    args.push('-ar', '24000', '-ac', '1', '-c:a', 'pcm_s16le', outWavPath);
    await runFfmpeg(args);
    const durationSec = await getAudioDurationSec(outWavPath);
    return { outWavPath, durationSec };
  } finally {
    fs.promises.unlink(tmpInputPath).catch(() => {});
  }
}

async function createSilenceWav(outPath, durationMs) {
  const sec = Math.max(0.05, durationMs / 1000);
  await runFfmpeg([
    '-f',
    'lavfi',
    '-i',
    'anullsrc=r=24000:cl=mono',
    '-t',
    sec.toFixed(3),
    '-c:a',
    'pcm_s16le',
    outPath
  ]);
}

function escapeConcatPath(p) {
  return path.resolve(p).replace(/\\/g, '/').replace(/'/g, "'\\''");
}

/**
 * Concatenate normalized WAV chunks with configurable pauses between sentences and paragraphs,
 * optionally apply broadcast loudness normalization (-16 LUFS), and output final MP3.
 */
export async function mergeChunksToMp3({
  chunkItems,
  outMp3Path,
  workDir,
  pauseMs = 250,
  paragraphPauseMs = 550,
  bitrate = '192k',
  normalizeAudio = true
}) {
  if (!chunkItems || chunkItems.length === 0) {
    throw new Error('Không có đoạn âm thanh nào để ghép.');
  }

  fs.mkdirSync(workDir, { recursive: true });
  const runId = crypto.randomUUID();
  const tempFiles = [];

  try {
    const shortSilencePath = path.join(workDir, `sil_short_${runId}.wav`);
    const paraSilencePath = path.join(workDir, `sil_para_${runId}.wav`);

    const needShortSilence = pauseMs > 0 && chunkItems.some((c, i) => i < chunkItems.length - 1 && !c.isParagraphEnd);
    const needParaSilence = paragraphPauseMs > 0 && chunkItems.some((c, i) => i < chunkItems.length - 1 && c.isParagraphEnd);

    if (needShortSilence) {
      await createSilenceWav(shortSilencePath, pauseMs);
      tempFiles.push(shortSilencePath);
    }
    if (needParaSilence) {
      await createSilenceWav(paraSilencePath, paragraphPauseMs);
      tempFiles.push(paraSilencePath);
    }

    const concatEntries = [];
    for (let i = 0; i < chunkItems.length; i++) {
      const item = chunkItems[i];
      concatEntries.push(`file '${escapeConcatPath(item.wavPath)}'`);
      if (i < chunkItems.length - 1) {
        if (item.isParagraphEnd && needParaSilence) {
          concatEntries.push(`file '${escapeConcatPath(paraSilencePath)}'`);
        } else if (!item.isParagraphEnd && needShortSilence) {
          concatEntries.push(`file '${escapeConcatPath(shortSilencePath)}'`);
        }
      }
    }

    const concatListPath = path.join(workDir, `concat_${runId}.txt`);
    await fs.promises.writeFile(concatListPath, concatEntries.join('\n'), 'utf8');
    tempFiles.push(concatListPath);

    const args = ['-f', 'concat', '-safe', '0', '-i', concatListPath];
    if (normalizeAudio) {
      args.push('-af', 'loudnorm=I=-16:TP=-1.5:LRA=11');
    }
    args.push('-ar', '44100', '-ac', '1', '-c:a', 'libmp3lame', '-b:a', bitrate, outMp3Path);

    await runFfmpeg(args);

    const stat = await fs.promises.stat(outMp3Path);
    const durationSec = await getAudioDurationSec(outMp3Path);
    return {
      outMp3Path,
      durationSec,
      fileSizeBytes: stat.size
    };
  } finally {
    for (const f of tempFiles) {
      fs.promises.unlink(f).catch(() => {});
    }
  }
}

export async function convertWavToMp3({ wavPath, outMp3Path, bitrate = '192k', normalizeAudio = true }) {
  const args = ['-i', wavPath];
  if (normalizeAudio) {
    args.push('-af', 'loudnorm=I=-16:TP=-1.5:LRA=11');
  }
  args.push('-ar', '44100', '-ac', '1', '-c:a', 'libmp3lame', '-b:a', bitrate, outMp3Path);
  await runFfmpeg(args);
}

/**
 * Create a ZIP archive containing individual MP3 files per chunk/scene for video editors.
 */
export async function exportChunksToZip({ chunkItems, outZipPath, workDir, bitrate = '192k', normalizeAudio = true }) {
  const runId = crypto.randomUUID();
  const tempDir = path.join(workDir, `zip_${runId}`);
  fs.mkdirSync(tempDir, { recursive: true });

  try {
    const mp3Files = [];
    for (let i = 0; i < chunkItems.length; i++) {
      const padded = String(i + 1).padStart(3, '0');
      const mp3Name = `${padded}_doan_${i + 1}.mp3`;
      const mp3Path = path.join(tempDir, mp3Name);
      await convertWavToMp3({
        wavPath: chunkItems[i].wavPath,
        outMp3Path: mp3Path,
        bitrate,
        normalizeAudio
      });
      mp3Files.push({ mp3Path, mp3Name });
    }

    await new Promise((resolve, reject) => {
      const output = fs.createWriteStream(outZipPath);
      const archive = archiver('zip', { zlib: { level: 6 } });

      output.on('close', resolve);
      archive.on('error', reject);

      archive.pipe(output);
      for (const f of mp3Files) {
        archive.file(f.mp3Path, { name: f.mp3Name });
      }
      archive.finalize();
    });

    return outZipPath;
  } finally {
    fs.promises.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}
