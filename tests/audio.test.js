import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const testDir = path.join(os.tmpdir(), `vietvoice-test-audio-${Date.now()}`);
fs.mkdirSync(testDir, { recursive: true });

const {
  convertBufferToStandardWav,
  exportChunksToZip,
  getAudioDurationSec,
  mergeChunksToMp3
} = await import('../server/services/audioProcessor.js');

function createSinePcmBuffer({ durationSec = 0.4, sampleRate = 24000, freq = 440 }) {
  const numSamples = Math.floor(durationSec * sampleRate);
  const buf = Buffer.alloc(numSamples * 2);
  for (let i = 0; i < numSamples; i++) {
    const sample = Math.round(Math.sin((2 * Math.PI * freq * i) / sampleRate) * 12000);
    buf.writeInt16LE(sample, i * 2);
  }
  return buf;
}

describe('FFmpeg Audio Processing Pipeline', () => {
  after(() => {
    fs.rmSync(testDir, { recursive: true, force: true });
  });

  it('converts PCM chunks, merges them with pauses + loudnorm to MP3, and exports ZIP', async () => {
    const pcm1 = createSinePcmBuffer({ durationSec: 0.5, sampleRate: 24000, freq: 440 });
    const pcm2 = createSinePcmBuffer({ durationSec: 0.5, sampleRate: 24000, freq: 554 });

    const wav1 = path.join(testDir, 'c1.wav');
    const wav2 = path.join(testDir, 'c2.wav');

    const r1 = await convertBufferToStandardWav({
      audioBuffer: pcm1,
      mimeType: 'audio/L16;codec=pcm;rate=24000',
      outWavPath: wav1,
      speedFactor: 1.0
    });
    const r2 = await convertBufferToStandardWav({
      audioBuffer: pcm2,
      mimeType: 'audio/L16;codec=pcm;rate=24000',
      outWavPath: wav2,
      speedFactor: 1.2
    });

    assert.ok(r1.durationSec >= 0.45 && r1.durationSec <= 0.55);
    assert.ok(r2.durationSec >= 0.35 && r2.durationSec <= 0.48);

    const outMp3 = path.join(testDir, 'final.mp3');
    const merged = await mergeChunksToMp3({
      chunkItems: [
        { wavPath: wav1, isParagraphEnd: true },
        { wavPath: wav2, isParagraphEnd: true }
      ],
      outMp3Path: outMp3,
      workDir: testDir,
      pauseMs: 200,
      paragraphPauseMs: 400,
      bitrate: '192k',
      normalizeAudio: true
    });

    assert.ok(fs.existsSync(outMp3));
    assert.ok(merged.fileSizeBytes > 1000);
    // ~0.5s + 0.4s silence + ~0.41s = ~1.3s
    const probed = await getAudioDurationSec(outMp3);
    assert.ok(probed >= 1.1 && probed <= 1.7, `Unexpected merged duration: ${probed}`);

    const outZip = path.join(testDir, 'chunks.zip');
    await exportChunksToZip({
      chunkItems: [{ wavPath: wav1 }, { wavPath: wav2 }],
      outZipPath: outZip,
      workDir: testDir,
      bitrate: '128k',
      normalizeAudio: false
    });
    assert.ok(fs.existsSync(outZip));
    assert.ok(fs.statSync(outZip).size > 500);
  });
});
