import { appendRouterLog, getApiKeys, getSetting, setSetting } from './db.js';
import { DEFAULT_TEXT_MODELS, DEFAULT_TTS_MODELS } from '../config/defaults.js';

/**
 * In-memory circuit breaker state keyed by `${keyId}::${modelId}` or `${keyId}::provider:${provider}`.
 * Stores { status: 'rate_limited' | 'unavailable' | 'invalid_key', reason, httpStatus, untilMs }.
 */
const cooldownMap = new Map();
const modelProbeStatus = new Map(); // modelId -> { status, detail, checkedAt, availableKeys: [] }
let roundRobinCursor = 0;

export function clearRouterState() {
  cooldownMap.clear();
  modelProbeStatus.clear();
}

export function clearCooldownsForKey(keyId) {
  for (const k of cooldownMap.keys()) {
    if (k.startsWith(`${keyId}::`)) {
      cooldownMap.delete(k);
    }
  }
}

export function clearCooldownsForModel(modelId) {
  for (const k of cooldownMap.keys()) {
    if (k.endsWith(`::${modelId}`)) {
      cooldownMap.delete(k);
    }
  }
}

export function isModelFullyCoolingDown(candidate) {
  if (candidate.provider === 'edge') {
    return Boolean(isCandidateCoolingDown('free-edge', candidate.id, 'edge'));
  }
  const keys = getApiKeys({ includeRaw: true }).filter((k) => k.enabled !== false && k.key);
  if (keys.length === 0) return true;
  return keys.every((k) => Boolean(isCandidateCoolingDown(k.id, candidate.id, candidate.provider)));
}

function setCooldown(scopeKey, { status, reason, httpStatus = 0, durationMs }) {
  cooldownMap.set(scopeKey, {
    status,
    reason,
    httpStatus,
    untilMs: Date.now() + durationMs,
    updatedAt: new Date().toISOString()
  });
}

function getCooldown(scopeKey) {
  const entry = cooldownMap.get(scopeKey);
  if (!entry) return null;
  if (Date.now() >= entry.untilMs) {
    cooldownMap.delete(scopeKey);
    return null;
  }
  return entry;
}

export function isCandidateCoolingDown(keyId, modelId, provider) {
  return (
    getCooldown(`${keyId}::key`) ||
    getCooldown(`${keyId}::provider:${provider}`) ||
    getCooldown(`${keyId}::${modelId}`)
  );
}

/**
 * Classify an HTTP error or thrown exception from Google APIs to decide
 * cooldown duration and whether the entire key/provider/model should be skipped.
 */
export function classifyGoogleError({ httpStatus = 0, errorCode = '', message = '', provider = 'gemini' }) {
  const msg = `${errorCode} ${message}`.toLowerCase();

  if (
    msg.includes('api keys are not supported') ||
    msg.includes('expected oauth2') ||
    (httpStatus === 403 &&
      (msg.includes('service_disabled') ||
        msg.includes('has not been used') ||
        msg.includes('is disabled') ||
        msg.includes('permission_denied') ||
        msg.includes('access not configured')))
  ) {
    return {
      scope: 'provider',
      status: 'unavailable',
      durationMs: 15 * 60 * 1000,
      summary:
        provider === 'cloud'
          ? 'Key không hỗ trợ Cloud Text-to-Speech API (cần Google Cloud Billing/OAuth2)'
          : 'Key không có quyền truy cập Gemini API'
    };
  }

  if (
    msg.includes('api_key_invalid') ||
    msg.includes('api key not valid') ||
    msg.includes('api key expired') ||
    httpStatus === 401
  ) {
    return {
      scope: 'key',
      status: 'invalid_key',
      durationMs: 15 * 60 * 1000,
      summary: 'API Key không hợp lệ hoặc đã hết hạn'
    };
  }

  if (
    httpStatus === 404 ||
    (httpStatus === 400 &&
      (msg.includes('not found') ||
        msg.includes('not supported') ||
        msg.includes('modality') ||
        msg.includes('does not exist') ||
        msg.includes('voice') ||
        msg.includes('unsupported')))
  ) {
    return {
      scope: 'model',
      status: 'unavailable',
      durationMs: 15 * 60 * 1000,
      summary: 'Model hoặc giọng không khả dụng trên endpoint này'
    };
  }

  if (
    httpStatus === 429 ||
    msg.includes('resource_exhausted') ||
    msg.includes('quota') ||
    msg.includes('rate limit')
  ) {
    const isZeroLimit = msg.includes('limit: 0');
    const isDaily = msg.includes('per day') || msg.includes('daily');
    return {
      scope: 'model',
      status: isZeroLimit ? 'unavailable' : 'rate_limited',
      durationMs: isZeroLimit ? 60 * 60 * 1000 : isDaily ? 30 * 60 * 1000 : 60 * 1000,
      isPermanentForSession: isZeroLimit || isDaily,
      summary: isZeroLimit
        ? 'Model không mở cho gói Free Tier (limit: 0), chuyển model khác'
        : isDaily
          ? 'Hết hạn mức ngày (429 daily quota), tự động chuyển model khác'
          : 'Vượt giới hạn tốc độ tạm thời (429), tạm chuyển model khác'
    };
  }

  if (httpStatus >= 500 || httpStatus === 0) {
    return {
      scope: 'model',
      status: 'rate_limited',
      durationMs: 20 * 1000,
      summary: 'Lỗi kết nối hoặc máy chủ Google tạm thời quá tải'
    };
  }

  return {
    scope: 'model',
    status: 'unavailable',
    durationMs: 2 * 60 * 1000,
    summary: message || `Lỗi API (${httpStatus})`
  };
}

export function getOrderedTtsModels(routingStrategy = null, preferredModelId = null) {
  const models = getSetting('tts_models', DEFAULT_TTS_MODELS).filter((m) => m.enabled !== false);
  const strategy = routingStrategy || getSetting('routing_strategy', 'auto');

  let ordered = [...models];
  if (strategy === 'gemini_first') {
    ordered = [
      ...models.filter((m) => m.provider === 'gemini'),
      ...models.filter((m) => m.provider !== 'gemini')
    ];
  } else if (strategy === 'cloud_first') {
    ordered = [
      ...models.filter((m) => m.provider === 'cloud'),
      ...models.filter((m) => m.provider !== 'cloud')
    ];
  } else if (strategy === 'edge_first') {
    ordered = [
      ...models.filter((m) => m.provider === 'edge'),
      ...models.filter((m) => m.provider !== 'edge')
    ];
  }

  if (preferredModelId) {
    const idx = ordered.findIndex((m) => m.id === preferredModelId);
    if (idx > 0) {
      const [pref] = ordered.splice(idx, 1);
      ordered.unshift(pref);
    }
  }

  return ordered;
}

export function getOrderedTextModels() {
  const configured = getSetting('text_models', DEFAULT_TEXT_MODELS);
  return Array.isArray(configured) && configured.length > 0 ? configured : DEFAULT_TEXT_MODELS;
}

function getRotatedKeys() {
  const keys = getApiKeys({ includeRaw: true }).filter((k) => k.enabled !== false && k.key);
  if (keys.length <= 1) return keys;
  const start = roundRobinCursor % keys.length;
  roundRobinCursor = (roundRobinCursor + 1) % keys.length;
  return [...keys.slice(start), ...keys.slice(0, start)];
}

/**
 * Execute an operation across an ordered list of models and the enabled API key pool.
 * Automatically switches keys or falls back to the next model whenever one is unavailable.
 */
export async function executeWithFallback({
  taskType = 'tts',
  candidates,
  invokeFn,
  allowCooldownRetry = true
}) {
  const keys = getRotatedKeys();
  const hasKeylessCandidate = candidates.some((c) => c.provider === 'edge');
  if (keys.length === 0 && !hasKeylessCandidate) {
    const err = new Error(
      'Chưa cấu hình Google API Key. Vui lòng thêm ít nhất 1 API Key trong mục Cấu hình API & Model.'
    );
    err.code = 'NO_API_KEYS';
    throw err;
  }

  const attempts = [];
  const deferredCooldownPairs = [];

  for (const candidate of candidates) {
    const candidateKeys =
      candidate.provider === 'edge'
        ? [{ id: 'free-edge', label: 'Edge Free (Không cần Key)', key: '' }]
        : keys;

    for (const keyObj of candidateKeys) {
      const cooling = isCandidateCoolingDown(keyObj.id, candidate.id, candidate.provider);
      if (cooling) {
        deferredCooldownPairs.push({ candidate, keyObj, cooling });
        continue;
      }

      const started = Date.now();
      try {
        const result = await invokeFn(candidate, keyObj);
        const latencyMs = Date.now() - started;

        modelProbeStatus.set(candidate.id, {
          status: 'available',
          detail: `Hoạt động tốt (${latencyMs}ms)`,
          checkedAt: new Date().toISOString()
        });

        appendRouterLog({
          taskType,
          keyLabel: keyObj.label,
          modelId: candidate.id,
          status: 'ok',
          httpStatus: 200,
          latencyMs,
          message: 'Thành công'
        });

        attempts.push({
          modelId: candidate.id,
          label: candidate.label || candidate.id,
          provider: candidate.provider,
          keyLabel: keyObj.label,
          status: 'ok',
          latencyMs
        });

        return { result, usedModel: candidate, usedKey: keyObj, attempts };
      } catch (error) {
        const latencyMs = Date.now() - started;
        const httpStatus = Number(error.httpStatus || 0);
        const classification = classifyGoogleError({
          httpStatus,
          errorCode: error.errorCode || '',
          message: error.message || '',
          provider: candidate.provider
        });

        const scopeKey =
          classification.scope === 'key'
            ? `${keyObj.id}::key`
            : classification.scope === 'provider'
              ? `${keyObj.id}::provider:${candidate.provider}`
              : `${keyObj.id}::${candidate.id}`;

        setCooldown(scopeKey, {
          status: classification.status,
          reason: classification.summary,
          httpStatus,
          durationMs: classification.durationMs
        });

        modelProbeStatus.set(candidate.id, {
          status: classification.status,
          detail: classification.summary,
          checkedAt: new Date().toISOString()
        });

        appendRouterLog({
          taskType,
          keyLabel: keyObj.label,
          modelId: candidate.id,
          status: classification.status,
          httpStatus,
          latencyMs,
          message: `${classification.summary}${error.message ? ` — ${error.message}` : ''}`
        });

        attempts.push({
          modelId: candidate.id,
          label: candidate.label || candidate.id,
          provider: candidate.provider,
          keyLabel: keyObj.label,
          status: classification.status,
          httpStatus,
          latencyMs,
          reason: error.message || classification.summary
        });
      }
    }
  }

  // Last-resort pass: if nothing ran because all pairs were in short rate_limited cooldown,
  // try the rate-limited ones once more in case cooldown just expired or quota refreshed.
  if (allowCooldownRetry && attempts.length === 0 && deferredCooldownPairs.length > 0) {
    const retryables = deferredCooldownPairs.filter((p) => p.cooling.status === 'rate_limited');
    for (const { candidate, keyObj } of retryables) {
      const started = Date.now();
      try {
        const result = await invokeFn(candidate, keyObj);
        const latencyMs = Date.now() - started;
        cooldownMap.delete(`${keyObj.id}::${candidate.id}`);
        attempts.push({
          modelId: candidate.id,
          label: candidate.label || candidate.id,
          provider: candidate.provider,
          keyLabel: keyObj.label,
          status: 'ok',
          latencyMs
        });
        return { result, usedModel: candidate, usedKey: keyObj, attempts };
      } catch (error) {
        const latencyMs = Date.now() - started;
        attempts.push({
          modelId: candidate.id,
          label: candidate.label || candidate.id,
          provider: candidate.provider,
          keyLabel: keyObj.label,
          status: 'failed',
          httpStatus: Number(error.httpStatus || 0),
          latencyMs,
          reason: error.message
        });
      }
    }
  }

  const skippedDetails = deferredCooldownPairs.map((p) => ({
    modelId: p.candidate.id,
    label: p.candidate.label || p.candidate.id,
    keyLabel: p.keyObj.label,
    status: `cooldown:${p.cooling.status}`,
    reason: p.cooling.reason
  }));

  const allDetails = [...attempts, ...skippedDetails];
  const summaryLines = allDetails
    .slice(0, 6)
    .map((a) => `${a.modelId} [${a.keyLabel}]: ${a.reason || a.status}`)
    .join(' | ');

  const err = new Error(
    `Tất cả các model khả dụng đều thất bại hoặc đang tạm ngưng. Chi tiết: ${summaryLines}`
  );
  err.attempts = allDetails;
  err.code = 'ALL_MODELS_FAILED';
  throw err;
}

export function getModelHealthSnapshot() {
  const models = getSetting('tts_models', DEFAULT_TTS_MODELS);
  const keys = getApiKeys({ includeRaw: true }).filter((k) => k.enabled !== false);

  return models.map((m) => {
    const probe = modelProbeStatus.get(m.id);
    const activeCooldowns = [];

    for (const k of keys) {
      const cool = isCandidateCoolingDown(k.id, m.id, m.provider);
      if (cool) {
        activeCooldowns.push({
          keyLabel: k.label,
          status: cool.status,
          reason: cool.reason,
          remainingSec: Math.max(0, Math.ceil((cool.untilMs - Date.now()) / 1000))
        });
      }
    }

    let liveStatus = 'untested';
    let detail = 'Chưa gọi thử hoặc chưa dò';

    if (m.enabled === false) {
      liveStatus = 'disabled';
      detail = 'Đã tắt thủ công';
    } else if (keys.length > 0 && activeCooldowns.length === keys.length) {
      liveStatus = activeCooldowns[0].status;
      detail = `${activeCooldowns[0].reason} (còn ${activeCooldowns[0].remainingSec}s)`;
    } else if (probe) {
      liveStatus = probe.status;
      detail = probe.detail;
    }

    return {
      ...m,
      liveStatus,
      detail,
      activeCooldowns
    };
  });
}

/**
 * Probe all configured API keys against both Gemini /v1beta/models and Cloud TTS /v1/voices
 * to automatically discover which models/tiers work for the current keys.
 */
export async function probeConfiguredKeys({ autoMergeNewModels = true } = {}) {
  const keys = getApiKeys({ includeRaw: true }).filter((k) => k.enabled !== false && k.key);
  if (keys.length === 0) {
    throw new Error('Chưa có Google API Key nào được bật để kiểm tra.');
  }

  clearRouterState();

  const discoveredGeminiTts = new Set();
  const discoveredGeminiText = new Set();
  const discoveredCloudVoices = new Set();
  const keyReports = [];

  for (const keyObj of keys) {
    const report = {
      id: keyObj.id,
      label: keyObj.label,
      geminiApi: { ok: false, ttsModels: [], textModels: [], error: '' },
      cloudTtsApi: { ok: false, voicesCount: 0, tiers: [], error: '' }
    };

    // 1. Probe Gemini API models list
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models?pageSize=100&key=${encodeURIComponent(keyObj.key)}`,
        { signal: AbortSignal.timeout(12000) }
      );
      const data = await res.json();
      if (!res.ok) {
        report.geminiApi.error = data?.error?.message || `HTTP ${res.status}`;
      } else {
        const modelsList = data.models || [];
        report.geminiApi.ok = true;
        for (const item of modelsList) {
          const shortName = String(item.name || '').replace(/^models\//, '');
          const methods = item.supportedGenerationMethods || [];
          if (!methods.includes('generateContent')) continue;

          if (shortName.includes('tts')) {
            report.geminiApi.ttsModels.push(shortName);
            discoveredGeminiTts.add(shortName);
            modelProbeStatus.set(`gemini:${shortName}`, {
              status: 'available',
              detail: 'Phát hiện khả dụng qua Gemini API',
              checkedAt: new Date().toISOString()
            });
          } else if (
            shortName.startsWith('gemini-') &&
            !shortName.includes('embedding') &&
            !shortName.includes('imagen') &&
            !shortName.includes('veo')
          ) {
            report.geminiApi.textModels.push(shortName);
            discoveredGeminiText.add(shortName);
          }
        }
      }
    } catch (err) {
      report.geminiApi.error = err.message;
    }

    // 2. Probe Google Cloud TTS API voices list
    try {
      const res = await fetch(
        `https://texttospeech.googleapis.com/v1/voices?languageCode=vi-VN&key=${encodeURIComponent(keyObj.key)}`,
        { signal: AbortSignal.timeout(12000) }
      );
      const data = await res.json();
      if (!res.ok) {
        report.cloudTtsApi.error = data?.error?.message || `HTTP ${res.status}`;
      } else {
        const voices = data.voices || [];
        report.cloudTtsApi.ok = true;
        report.cloudTtsApi.voicesCount = voices.length;
        const tiers = new Set();
        for (const v of voices) {
          discoveredCloudVoices.add(v.name);
          if (v.name.includes('Chirp3-HD')) tiers.add('Chirp3-HD');
          else if (v.name.includes('Neural2')) tiers.add('Neural2');
          else if (v.name.includes('Wavenet')) tiers.add('Wavenet');
          else if (v.name.includes('Standard')) tiers.add('Standard');
        }
        report.cloudTtsApi.tiers = [...tiers];
        for (const t of tiers) {
          modelProbeStatus.set(`cloud:${t}`, {
            status: 'available',
            detail: `Khả dụng trên Cloud TTS (${voices.filter((v) => v.name.includes(t)).length} giọng vi-VN)`,
            checkedAt: new Date().toISOString()
          });
        }
      }
    } catch (err) {
      report.cloudTtsApi.error = err.message;
    }

    keyReports.push(report);
  }

  // Merge newly discovered models into settings so even newer/unlisted Google models become usable automatically
  const currentTtsModels = getSetting('tts_models', DEFAULT_TTS_MODELS);
  const existingIds = new Set(currentTtsModels.map((m) => m.id));
  const newlyAdded = [];

  if (autoMergeNewModels) {
    for (const modelName of discoveredGeminiTts) {
      const id = `gemini:${modelName}`;
      if (!existingIds.has(id)) {
        const item = {
          id,
          provider: 'gemini',
          model: modelName,
          label: `${modelName} (Tự động phát hiện)`,
          tier: 'Auto-discovered',
          enabled: true,
          notes: 'Được tự động phát hiện từ Google API Key của bạn.'
        };
        currentTtsModels.unshift(item);
        existingIds.add(id);
        newlyAdded.push(id);
      }
    }
    if (newlyAdded.length > 0) {
      setSetting('tts_models', currentTtsModels);
    }

    // Mark models known NOT to be in any key's discovery response (only when discovery actually succeeded)
    const anyGeminiOk = keyReports.some((r) => r.geminiApi.ok);
    const anyCloudOk = keyReports.some((r) => r.cloudTtsApi.ok);
    for (const m of currentTtsModels) {
      if (m.provider === 'gemini' && anyGeminiOk && !discoveredGeminiTts.has(m.model)) {
        if (!modelProbeStatus.has(m.id)) {
          modelProbeStatus.set(m.id, {
            status: 'unavailable',
            detail: 'Không thấy trong danh sách model của Key hiện tại (sẽ tự bỏ qua khi chạy)',
            checkedAt: new Date().toISOString()
          });
        }
      }
      if (m.provider === 'cloud' && !anyCloudOk) {
        if (!modelProbeStatus.has(m.id)) {
          modelProbeStatus.set(m.id, {
            status: 'unavailable',
            detail: 'Key hiện tại chưa bật Cloud Text-to-Speech API',
            checkedAt: new Date().toISOString()
          });
        }
      }
    }

    // Merge text models prioritizing flash models
    const currentTextModels = getSetting('text_models', DEFAULT_TEXT_MODELS);
    const mergedText = [...new Set([...currentTextModels, ...discoveredGeminiText])];
    setSetting('text_models', mergedText);
  }

  setSetting('discovered_models', {
    geminiTts: [...discoveredGeminiTts],
    geminiText: [...discoveredGeminiText],
    cloudVoices: [...discoveredCloudVoices],
    lastProbedAt: new Date().toISOString()
  });

  return {
    keyReports,
    newlyAddedModels: newlyAdded,
    discoveredGeminiTts: [...discoveredGeminiTts],
    discoveredCloudVoices: [...discoveredCloudVoices]
  };
}
