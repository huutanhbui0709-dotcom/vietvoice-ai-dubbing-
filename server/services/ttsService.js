import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { STYLE_PRESETS, VOICES } from '../config/defaults.js';
import { CACHE_DIR, getSetting } from './db.js';
import { buildVietnameseSsml } from './chunker.js';
import { executeWithFallback, getOrderedTtsModels } from './keyRouter.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EDGE_BRIDGE_SCRIPT = path.join(__dirname, 'edge_tts_bridge.py');
const PYTHON_BIN = process.env.PYTHON_PATH || 'python';

export function resolveVoice(voiceId) {
  return VOICES.find((v) => v.id === voiceId) || VOICES[0];
}

export function resolveStyle(styleId) {
  return STYLE_PRESETS.find((s) => s.id === styleId) || STYLE_PRESETS[0];
}

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

const modelsWithoutSpeechMetadata = new Set();

function supportsStructuredSpeechMetadata(modelName) {
  const lower = String(modelName || '').toLowerCase();
  if (modelsWithoutSpeechMetadata.has(lower)) return false;
  // Gemini 3.8+ TTS models accept structured speechMetadata.style & speechConfig.languageCode
  return /gemini-(3\.8|[4-9]\.)/.test(lower);
}

/**
 * Build the Gemini TTS generateContent request body.
 * CRITICAL: parts[0].text is ALWAYS pure verbatim Vietnamese transcript only — never embed
 * prompt/style instructions inside parts[0].text, otherwise Gemini TTS models speak them aloud.
 */
export function buildGeminiTtsRequestBody({
  modelName,
  text,
  voice,
  style,
  customDirection = '',
  includeMetadata = true
}) {
  const cleanTranscript = String(text || '').trim();
  const useMetadata = includeMetadata && supportsStructuredSpeechMetadata(modelName);
  const styleText = (customDirection || '').trim() || style?.styleCue || '';

  const part = { text: cleanTranscript };
  if (useMetadata && styleText) {
    part.speechMetadata = { style: styleText };
  }

  const speechConfig = {
    voiceConfig: {
      prebuiltVoiceConfig: {
        voiceName: voice?.geminiVoice || 'Kore'
      }
    }
  };
  if (useMetadata) {
    speechConfig.languageCode = 'vi-VN';
  }

  return {
    contents: [{ role: 'user', parts: [part] }],
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig
    }
  };
}

async function sendGeminiTtsHttp(url, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(180000),
    body: JSON.stringify(body)
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.error?.message || `Gemini TTS HTTP ${res.status}`);
    err.httpStatus = res.status;
    err.errorCode = data?.error?.status || '';
    throw err;
  }
  return data;
}

async function callGeminiTts({ modelName, apiKey, text, voice, style, customDirection, speed }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelName)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const useMetaFirst = supportsStructuredSpeechMetadata(modelName);

  let data;
  try {
    const body = buildGeminiTtsRequestBody({
      modelName,
      text,
      voice,
      style,
      customDirection,
      includeMetadata: useMetaFirst
    });
    data = await sendGeminiTtsHttp(url, body);
  } catch (err) {
    const msg = String(err.message || '').toLowerCase();
    const isMetadataSchemaReject =
      useMetaFirst &&
      err.httpStatus === 400 &&
      (msg.includes('speechmetadata') ||
        msg.includes('languagecode') ||
        msg.includes('unknown name') ||
        msg.includes('invalid json payload'));

    if (!isMetadataSchemaReject) throw err;

    // Remember this model rejects metadata fields on generateContent and retry cleanly with pure text
    modelsWithoutSpeechMetadata.add(String(modelName || '').toLowerCase());
    const minimalBody = buildGeminiTtsRequestBody({
      modelName,
      text,
      voice,
      style,
      customDirection,
      includeMetadata: false
    });
    data = await sendGeminiTtsHttp(url, minimalBody);
  }

  const parts = data?.candidates?.[0]?.content?.parts || [];
  const audioPart = parts.find((p) => p?.inlineData?.data);
  if (!audioPart) {
    const finishReason = data?.candidates?.[0]?.finishReason || 'NO_AUDIO_DATA';
    const err = new Error(`Model ${modelName} không trả về dữ liệu âm thanh (${finishReason})`);
    err.httpStatus = 500;
    throw err;
  }

  const mimeType = audioPart.inlineData.mimeType || 'audio/L16;codec=pcm;rate=24000';
  const audioBuffer = Buffer.from(audioPart.inlineData.data, 'base64');

  if (audioBuffer.length < 64) {
    const err = new Error(`Model ${modelName} trả về file âm thanh quá ngắn hoặc rỗng`);
    err.httpStatus = 500;
    throw err;
  }

  return {
    audioBuffer,
    mimeType,
    provider: 'gemini',
    applyExternalSpeed: Math.abs(speed - 1.0) > 0.01
  };
}

function resolveCloudVoiceName(voice, tier) {
  const configured = voice.cloudVoices?.[tier];
  const discovered = getSetting('discovered_models', {})?.cloudVoices || [];

  if (discovered.length === 0 || (configured && discovered.includes(configured))) {
    return configured || `vi-VN-${tier}-A`;
  }

  // Fallback to any discovered voice in the same tier matching the persona's voice suffix or gender
  const tierMatches = discovered.filter((v) => v.includes(tier));
  if (tierMatches.length > 0) {
    const sameSuffix = tierMatches.find((v) => v.endsWith(`-${voice.geminiVoice}`));
    if (sameSuffix) return sameSuffix;
    return tierMatches[0];
  }

  return configured || `vi-VN-${tier}-A`;
}

async function sendCloudTtsRequest({ apiKey, inputPayload, voiceName, audioConfig }) {
  const url = `https://texttospeech.googleapis.com/v1/text:synthesize?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(30000),
    body: JSON.stringify({
      input: inputPayload,
      voice: {
        languageCode: 'vi-VN',
        name: voiceName
      },
      audioConfig
    })
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.error?.message || `Cloud TTS HTTP ${res.status}`);
    err.httpStatus = res.status;
    err.errorCode = data?.error?.status || '';
    throw err;
  }
  if (!data?.audioContent) {
    const err = new Error('Cloud TTS không trả về audioContent');
    err.httpStatus = 500;
    throw err;
  }

  return Buffer.from(data.audioContent, 'base64');
}

async function callCloudTts({ tier, apiKey, text, voice, style, speed }) {
  const voiceName = resolveCloudVoiceName(voice, tier);
  const speakingRate = clamp(Number((speed + (style.cloudRateOffset || 0)).toFixed(2)), 0.25, 2.0);
  const isChirp = tier === 'Chirp3-HD';

  const audioConfig = isChirp
    ? {
        audioEncoding: 'MP3',
        speakingRate
      }
    : {
        audioEncoding: 'MP3',
        speakingRate,
        pitch: clamp(Number(style.cloudPitch || 0), -10, 10)
      };

  // Chirp3-HD works best with plain text; Neural2/Wavenet/Standard get natural SSML breaks
  if (isChirp) {
    const audioBuffer = await sendCloudTtsRequest({
      apiKey,
      inputPayload: { text },
      voiceName,
      audioConfig
    });
    return {
      audioBuffer,
      mimeType: 'audio/mp3',
      provider: 'cloud',
      applyExternalSpeed: false
    };
  }

  try {
    const ssml = buildVietnameseSsml(text);
    const audioBuffer = await sendCloudTtsRequest({
      apiKey,
      inputPayload: { ssml },
      voiceName,
      audioConfig
    });
    return {
      audioBuffer,
      mimeType: 'audio/mp3',
      provider: 'cloud',
      applyExternalSpeed: false
    };
  } catch (err) {
    // If SSML caused a 400 error on a specific voice, retry plain text once on the same model/key
    if (err.httpStatus === 400 && err.message.toLowerCase().includes('ssml')) {
      const audioBuffer = await sendCloudTtsRequest({
        apiKey,
        inputPayload: { text },
        voiceName,
        audioConfig
      });
      return {
        audioBuffer,
        mimeType: 'audio/mp3',
        provider: 'cloud',
        applyExternalSpeed: false
      };
    }
    throw err;
  }
}

async function callEdgeTts({ text, voice, speed }) {
  const outPath = path.join(CACHE_DIR, `edge_${crypto.randomUUID()}.mp3`);
  const payload = JSON.stringify({
    text,
    voice: voice.edgeVoice || 'vi-VN-HoaiMyNeural',
    outPath
  });

  try {
    await new Promise((resolve, reject) => {
      const proc = spawn(PYTHON_BIN, [EDGE_BRIDGE_SCRIPT], {
        stdio: ['pipe', 'pipe', 'pipe']
      });
      let stderr = '';
      const timer = setTimeout(() => {
        proc.kill();
        reject(new Error('Edge TTS hết thời gian phản hồi (timeout)'));
      }, 120000);

      proc.stderr.on('data', (chunk) => {
        stderr += chunk.toString();
      });
      proc.on('error', (err) => {
        clearTimeout(timer);
        reject(new Error(`Không thể chạy Python edge-tts: ${err.message}`));
      });
      proc.on('close', (code) => {
        clearTimeout(timer);
        if (code === 0) resolve();
        else reject(new Error(stderr.trim() || `Edge TTS lỗi (exit ${code})`));
      });

      proc.stdin.write(payload);
      proc.stdin.end();
    });

    const audioBuffer = await fs.promises.readFile(outPath);
    if (audioBuffer.length < 64) {
      throw new Error('Edge TTS trả về file âm thanh rỗng');
    }

    return {
      audioBuffer,
      mimeType: 'audio/mp3',
      provider: 'edge',
      applyExternalSpeed: Math.abs(speed - 1.0) > 0.01
    };
  } finally {
    fs.promises.unlink(outPath).catch(() => {});
  }
}

/**
 * Synthesize one chunk with automatic multi-model and multi-key fallback.
 */
export async function synthesizeChunkWithFallback({
  text,
  voiceId = 'kore',
  styleId = 'natural',
  customDirection = '',
  speed = 1.0,
  routingStrategy = null,
  preferredModelId = null,
  explicitCandidates = null
}) {
  const voice = resolveVoice(voiceId);
  const style = resolveStyle(styleId);
  const candidates = explicitCandidates || getOrderedTtsModels(routingStrategy, preferredModelId);

  if (candidates.length === 0) {
    throw new Error('Không có model TTS nào được bật trong cấu hình.');
  }

  return executeWithFallback({
    taskType: 'tts',
    candidates,
    invokeFn: async (candidate, keyObj) => {
      if (candidate.provider === 'edge') {
        return callEdgeTts({ text, voice, speed });
      }
      if (candidate.provider === 'gemini') {
        return callGeminiTts({
          modelName: candidate.model,
          apiKey: keyObj.key,
          text,
          voice,
          style,
          customDirection,
          speed
        });
      }
      return callCloudTts({
        tier: candidate.model,
        apiKey: keyObj.key,
        text,
        voice,
        style,
        speed
      });
    }
  });
}
