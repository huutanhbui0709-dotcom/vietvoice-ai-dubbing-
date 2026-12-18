import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

// Isolate SQLite test database in temp directory
process.env.DATA_DIR = path.join(os.tmpdir(), `vietvoice-test-router-${Date.now()}`);

const { setSetting } = await import('../server/services/db.js');
const {
  clearRouterState,
  executeWithFallback,
  getOrderedTtsModels,
  isCandidateCoolingDown
} = await import('../server/services/keyRouter.js');
const {
  buildChunkCacheKey,
  buildChunksForProvider,
  runJobWithSingleModelLock
} = await import('../server/services/jobRunner.js');

describe('Multi-Model & Multi-Key Fallback Router', () => {
  beforeEach(() => {
    clearRouterState();
    setSetting('api_keys', [
      { id: 'k1', label: 'Key 1', key: 'AIzaTestKeyNumberOne123456', enabled: true },
      { id: 'k2', label: 'Key 2', key: 'AIzaTestKeyNumberTwo123456', enabled: true }
    ]);
    setSetting('tts_models', [
      { id: 'gemini:m1', provider: 'gemini', model: 'm1', label: 'M1', enabled: true },
      { id: 'gemini:m2', provider: 'gemini', model: 'm2', label: 'M2', enabled: true },
      { id: 'cloud:Chirp3-HD', provider: 'cloud', model: 'Chirp3-HD', label: 'Cloud HD', enabled: true },
      { id: 'cloud:Wavenet', provider: 'cloud', model: 'Wavenet', label: 'Cloud Wavenet', enabled: true }
    ]);
    setSetting('routing_strategy', 'auto');
  });

  it('falls back to next model when primary model returns 404 across keys', async () => {
    const candidates = getOrderedTtsModels();
    const res = await executeWithFallback({
      taskType: 'tts',
      candidates,
      invokeFn: async (candidate, keyObj) => {
        if (candidate.id === 'gemini:m1') {
          const err = new Error('Model m1 not found');
          err.httpStatus = 404;
          throw err;
        }
        return `audio-from-${candidate.id}-via-${keyObj.id}`;
      }
    });

    assert.equal(res.usedModel.id, 'gemini:m2');
    assert.ok(res.attempts.some((a) => a.modelId === 'gemini:m1' && a.status === 'unavailable'));
    assert.equal(res.attempts.at(-1).status, 'ok');
    assert.ok(isCandidateCoolingDown('k1', 'gemini:m1', 'gemini'));
  });

  it('rotates to Key 2 when Key 1 hits 429 rate limit on the same model', async () => {
    setSetting('api_keys', [
      { id: 'k1', label: 'Key 1', key: 'AIzaTestKeyOne123456', enabled: true },
      { id: 'k2', label: 'Key 2', key: 'AIzaTestKeyTwo123456', enabled: true }
    ]);

    const seen = [];
    const res = await executeWithFallback({
      taskType: 'tts',
      candidates: getOrderedTtsModels(),
      invokeFn: async (candidate, keyObj) => {
        seen.push(`${candidate.id}:${keyObj.id}`);
        if (keyObj.id === 'k1' && candidate.id === 'gemini:m1') {
          const err = new Error('RESOURCE_EXHAUSTED');
          err.httpStatus = 429;
          throw err;
        }
        return 'ok';
      }
    });

    assert.equal(res.usedModel.id, 'gemini:m1');
    assert.equal(seen.length >= 1, true);
    if (seen[0] === 'gemini:m1:k1') {
      assert.equal(res.usedKey.id, 'k2');
    }
  });

  it('skips all remaining Cloud tiers on a key once Cloud API returns 403 SERVICE_DISABLED', async () => {
    setSetting('api_keys', [{ id: 'k1', label: 'Key 1', key: 'AIzaOnlyGeminiKey123456', enabled: true }]);
    setSetting('routing_strategy', 'cloud_first');

    const calledModels = [];
    const res = await executeWithFallback({
      taskType: 'tts',
      candidates: getOrderedTtsModels('cloud_first'),
      invokeFn: async (candidate) => {
        calledModels.push(candidate.id);
        if (candidate.provider === 'cloud') {
          const err = new Error('Cloud Text-to-Speech API has not been used in project');
          err.httpStatus = 403;
          err.errorCode = 'PERMISSION_DENIED';
          throw err;
        }
        return 'gemini-audio';
      }
    });

    assert.equal(res.usedModel.provider, 'gemini');
    // Should call cloud:Chirp3-HD once, detect SERVICE_DISABLED at provider scope, and NOT waste a call on cloud:Wavenet!
    assert.deepEqual(calledModels, ['cloud:Chirp3-HD', 'gemini:m1']);
  });

  it('respects preferredModelId while preserving fallback order', () => {
    const ordered = getOrderedTtsModels('auto', 'gemini:m2');
    assert.equal(ordered[0].id, 'gemini:m2');
    assert.equal(ordered[1].id, 'gemini:m1');
  });

  it('allows keyless Edge Neural TTS to run even when zero Google API keys are configured', async () => {
    setSetting('api_keys', []);
    setSetting('tts_models', [
      { id: 'gemini:m1', provider: 'gemini', model: 'm1', label: 'M1', enabled: true },
      { id: 'edge:Edge-Neural', provider: 'edge', model: 'Edge-Neural', label: 'Edge', enabled: true }
    ]);

    const res = await executeWithFallback({
      taskType: 'tts',
      candidates: getOrderedTtsModels('edge_first'),
      invokeFn: async (candidate) => `audio-from-${candidate.provider}`
    });

    assert.equal(res.usedModel.id, 'edge:Edge-Neural');
    assert.equal(res.result, 'audio-from-edge');
  });

  it('does not poison Gemini models on a key when Cloud TTS returns 401 API keys are not supported', async () => {
    setSetting('api_keys', [{ id: 'k1', label: 'Key 1', key: 'AIzaGeminiOnlyKey123456', enabled: true }]);
    setSetting('tts_models', [
      { id: 'cloud:Chirp3-HD', provider: 'cloud', model: 'Chirp3-HD', label: 'Cloud', enabled: true },
      { id: 'gemini:m1', provider: 'gemini', model: 'm1', label: 'M1', enabled: true }
    ]);

    const res = await executeWithFallback({
      taskType: 'tts',
      candidates: getOrderedTtsModels('auto'),
      invokeFn: async (candidate) => {
        if (candidate.provider === 'cloud') {
          const err = new Error('API keys are not supported by this API. Expected OAuth2 access token');
          err.httpStatus = 401;
          throw err;
        }
        return 'gemini-ok';
      }
    });

    assert.equal(res.usedModel.id, 'gemini:m1');
    assert.equal(isCandidateCoolingDown('k1', 'gemini:m1', 'gemini'), null);
  });

  it('locks an entire multi-chunk job to ONE single model and restarts cleanly on fallback instead of mixing voices', async () => {
    const m1 = { id: 'gemini:m1', provider: 'gemini', model: 'm1', label: 'M1', enabled: true };
    const m2 = { id: 'gemini:m2', provider: 'gemini', model: 'm2', label: 'M2', enabled: true };

    // Key cache isolation check across models
    const kA = buildChunkCacheKey({ modelId: m1.id, text: 'Xin chào', voiceId: 'kore', styleId: 'natural', speed: 1 });
    const kB = buildChunkCacheKey({ modelId: m2.id, text: 'Xin chào', voiceId: 'kore', styleId: 'natural', speed: 1 });
    assert.notEqual(kA, kB);

    let m1Calls = 0;
    const result = await runJobWithSingleModelLock({
      job: {
        normalized_text: 'Đoạn một rất hay.\n\nĐoạn hai rất dài.',
        voice_id: 'kore',
        style_id: 'natural',
        speed: 1.0,
        routing_strategy: 'auto'
      },
      customChunks: [
        { text: 'Đoạn một rất hay.', isParagraphEnd: true },
        { text: 'Đoạn hai rất dài.', isParagraphEnd: true }
      ],
      skipCache: true,
      orderedModels: [m1, m2],
      synthesizeFn: async ({ explicitCandidates }) => {
        const model = explicitCandidates[0];
        if (model.id === 'gemini:m1') {
          m1Calls++;
          if (m1Calls === 2) {
            const err = new Error('Generate content requests per day limit exceeded');
            err.httpStatus = 429;
            throw err;
          }
        }
        return {
          usedModel: model,
          usedKey: { label: 'Key 1' },
          attempts: [{ modelId: model.id, status: 'ok' }],
          result: { audioBuffer: Buffer.from('fake-audio'), mimeType: 'audio/mp3', applyExternalSpeed: false }
        };
      },
      convertFn: async ({ outWavPath }) => ({ outWavPath, durationSec: 2.5 })
    });

    assert.equal(result.lockedModel.id, 'gemini:m2');
    assert.equal(result.chunkItems.length, 2);
    // Every single chunk in the output MUST be from gemini:m2 (ZERO mixed models!)
    assert.ok(result.chunkItems.every((c) => c.modelId === 'gemini:m2'));
    assert.ok(result.fallbackTrace.some((t) => t.switchedEntireJob && t.usedModel === 'gemini:m1'));
  });

  it('preserves exact 1-to-1 paragraph count across Gemini, Cloud, and Edge so ZIP matches preview chunks', () => {
    const sevenParagraphs = Array.from(
      { length: 7 },
      (_, i) => `Đoạn số ${i + 1} hướng dẫn chi tiết từng bước thao tác trên hệ thống quản trị.`
    ).join('\n\n');

    assert.equal(buildChunksForProvider(sevenParagraphs, 'gemini').length, 7);
    assert.equal(buildChunksForProvider(sevenParagraphs, 'cloud').length, 7);
    assert.equal(buildChunksForProvider(sevenParagraphs, 'edge').length, 7);
  });
});
