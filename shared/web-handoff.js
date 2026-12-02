import { DEFAULT_SYSTEM_PROMPTS, WEB_PROVIDERS } from './constants.js';

/**
 * Normalize and validate an external web AI URL.
 * Allows only http:// and https:// URLs; returns '' for invalid or unsafe schemes.
 * @param {string} rawUrl
 * @returns {string}
 */
export function normalizeWebUrl(rawUrl) {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';

  const candidate = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    return parsed.href;
  } catch {
    return '';
  }
}

/**
 * Resolve the active web AI provider and validated URL + origin.
 * Falls back to the first built-in provider (DeepSeek Web) if custom URL is invalid/empty.
 * @param {object} settings
 * @param {Array} providers
 * @returns {{ id: string, name: string, url: string, origin: string }}
 */
export function resolveWebProvider(settings, providers = WEB_PROVIDERS) {
  const list = Array.isArray(providers) && providers.length > 0 ? providers : WEB_PROVIDERS;
  const fallback = list[0];
  const providerId = settings?.webProviderId || fallback.id;
  const selected = list.find((p) => p.id === providerId) || fallback;

  let resolvedUrl = '';
  let resolvedName = selected.name;
  let resolvedId = selected.id;

  if (selected.id === 'custom') {
    resolvedUrl = normalizeWebUrl(settings?.customWebUrl);
    if (!resolvedUrl) {
      resolvedId = fallback.id;
      resolvedName = fallback.name;
      resolvedUrl = normalizeWebUrl(fallback.url);
    }
  } else {
    resolvedUrl = normalizeWebUrl(selected.url) || normalizeWebUrl(fallback.url);
  }

  let origin = '';
  try {
    origin = new URL(resolvedUrl).origin;
  } catch {
    origin = '';
  }

  return {
    id: resolvedId,
    name: resolvedName,
    url: resolvedUrl,
    origin
  };
}

/**
 * Build a ready-to-paste text payload (prompt + quiz content) for Web AI chat boxes.
 * Returns '' if quizText is empty.
 * @param {{ quizText: string, answerMode?: string, customSystemPrompt?: string }} params
 * @returns {string}
 */
export function buildWebTextPayload({
  quizText,
  answerMode = 'standard',
  customSystemPrompt = ''
}) {
  const cleanQuiz = String(quizText || '').trim();
  if (!cleanQuiz) return '';

  const custom = String(customSystemPrompt || '').trim();
  let instruction = '';
  if (custom) {
    instruction = custom;
  } else if (answerMode === 'concise') {
    instruction = DEFAULT_SYSTEM_PROMPTS.concise;
  } else {
    instruction =
      '请按原题号逐题解答以下测验题目：每题先用粗体给出明确答案（例如 **答案：A** 或 **答案：A, C**），再附 1~3 句简明解析。';
  }

  return `${instruction}\n\n---\n\n${cleanQuiz}`;
}

/**
 * Compute bounds to dock a narrow popup window along the right edge of `hostWindow`.
 * Supports single and multi-monitor coordinate spaces (including negative `left`).
 * @param {{ left?: number, top?: number, width?: number, height?: number }} hostWindow
 * @returns {{ width: number, height: number, left: number, top: number }}
 */
export function computePopupBounds(hostWindow = {}) {
  const hostWidth = Number(hostWindow?.width) || 1280;
  const hostHeight = Number(hostWindow?.height) || 820;
  const hostLeft = Number.isFinite(Number(hostWindow?.left)) ? Number(hostWindow.left) : 0;
  const hostTop = Number.isFinite(Number(hostWindow?.top)) ? Number(hostWindow.top) : 0;

  const width = Math.max(380, Math.min(480, Math.round(hostWidth * 0.36)));
  const height = Math.max(540, Math.min(960, hostHeight - 40));
  const left = Math.round(hostLeft + hostWidth - width - 16);
  const top = Math.round(hostTop + 24);

  return { width, height, left, top };
}
