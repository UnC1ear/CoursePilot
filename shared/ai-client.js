import { validateApiEndpoint } from './security.js';

/**
 * Normalize an OpenAI-compatible base URL into a chat completions endpoint.
 * Handles:
 * - https://api.deepseek.com -> https://api.deepseek.com/v1/chat/completions
 * - https://api.openai.com/v1 -> https://api.openai.com/v1/chat/completions
 * - https://generativelanguage.googleapis.com/v1beta/openai -> .../v1beta/openai/chat/completions
 * - .../chat/completions -> unchanged
 * @param {string} baseUrl
 * @returns {string}
 */
export function normalizeChatEndpoint(baseUrl) {
  const trimmed = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (/\/chat\/completions$/i.test(trimmed)) {
    return trimmed;
  }
  if (/\/v\d+(?:[a-z0-9]*)?(?:\/openai)?$/i.test(trimmed)) {
    return `${trimmed}/chat/completions`;
  }
  return `${trimmed}/v1/chat/completions`;
}

/**
 * Determine if a model is a reasoning model (e.g. deepseek-reasoner, o1, o3)
 * where sampling parameters like `temperature` may be unsupported or ignored.
 * @param {string} modelName
 * @returns {boolean}
 */
export function isReasonerModel(modelName) {
  const m = String(modelName || '').trim().toLowerCase();
  if (!m) return false;
  return m.includes('deepseek-reasoner') || /(?:^|\/)(?:o1|o3|o4)(?:-|$)/.test(m);
}

/**
 * Build OpenAI-compatible messages array.
 * CRITICAL: Sanitize history entries strictly to `{ role, content }` so fields like
 * `reasoning_content` are never re-sent to DeepSeek API (which rejects them with 400).
 */
export function buildChatMessages({
  systemPrompt = '',
  quizText = '',
  images = [],
  history = [],
  followUp = ''
}) {
  const messages = [];
  const sys = String(systemPrompt || '').trim();
  if (sys) {
    messages.push({ role: 'system', content: sys });
  }

  if (Array.isArray(history) && history.length > 0) {
    for (const item of history) {
      if (!item || !item.role) continue;
      const role = item.role === 'assistant' ? 'assistant' : 'user';
      if (item.content !== undefined && item.content !== null) {
        messages.push({ role, content: item.content });
      }
    }
  } else {
    const validImages = Array.isArray(images)
      ? images.filter((u) => typeof u === 'string' && u.length > 0)
      : [];

    if (validImages.length > 0) {
      const parts = [];
      if (quizText) {
        parts.push({ type: 'text', text: quizText });
      }
      for (const url of validImages) {
        parts.push({ type: 'image_url', image_url: { url } });
      }
      messages.push({ role: 'user', content: parts });
    } else if (quizText) {
      messages.push({ role: 'user', content: quizText });
    }
  }

  const nextQuestion = String(followUp || '').trim();
  if (nextQuestion) {
    messages.push({ role: 'user', content: nextQuestion });
  }

  return messages;
}

/**
 * Construct JSON request payload for OpenAI-compatible chat completions.
 */
export function buildChatRequestBody(profile, messages, { stream = true } = {}) {
  const body = {
    model: String(profile?.model || '').trim(),
    messages,
    stream: Boolean(stream)
  };

  const maxTokens = Number(profile?.maxTokens);
  if (Number.isFinite(maxTokens) && maxTokens > 0) {
    body.max_tokens = Math.round(maxTokens);
  }

  if (!isReasonerModel(profile?.model)) {
    const temp = Number(profile?.temperature);
    if (Number.isFinite(temp) && temp >= 0 && temp <= 2) {
      body.temperature = temp;
    }
  }

  return body;
}

/**
 * Create a stateful line-buffered SSE parser resilient to arbitrary chunk boundaries.
 * @param {(event: { type: 'delta'|'done', content?: string, reasoningContent?: string, finishReason?: string|null }) => void} onEvent
 */
export function createSseParser(onEvent) {
  let buffer = '';
  let finished = false;

  function processLine(rawLine) {
    const line = rawLine.replace(/\r$/, '');
    if (!line || line.startsWith(':')) return;
    if (!line.startsWith('data:')) return;

    const data = line.slice(5).trim();
    if (!data) return;

    if (data === '[DONE]') {
      if (!finished) {
        finished = true;
        onEvent({ type: 'done' });
      }
      return;
    }

    let parsed;
    try {
      parsed = JSON.parse(data);
    } catch {
      return;
    }

    const choice = parsed?.choices?.[0];
    if (!choice) return;

    const delta = choice.delta || choice.message || {};
    const content = typeof delta.content === 'string' ? delta.content : '';
    const reasoningContent =
      typeof delta.reasoning_content === 'string'
        ? delta.reasoning_content
        : typeof delta.reasoning === 'string'
          ? delta.reasoning
          : '';
    const finishReason = choice.finish_reason ?? null;

    if (content || reasoningContent || finishReason) {
      onEvent({
        type: 'delta',
        content,
        reasoningContent,
        finishReason
      });
    }
  }

  return {
    push(chunkText) {
      if (!chunkText) return;
      buffer += chunkText;
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        processLine(line);
      }
    },
    flush() {
      if (buffer) {
        processLine(buffer);
        buffer = '';
      }
    }
  };
}

async function readApiErrorMessage(response) {
  let detail = '';
  try {
    const text = await response.text();
    if (text) {
      try {
        const json = JSON.parse(text);
        detail = json?.error?.message || json?.message || text;
      } catch {
        detail = text;
      }
    }
  } catch {
    detail = '';
  }
  const suffix = detail ? `: ${detail.slice(0, 300)}` : '';
  return `HTTP ${response.status} ${response.statusText || ''}${suffix}`.trim();
}

/**
 * Execute a streaming chat completion request against an OpenAI-compatible API.
 */
export async function streamChatCompletion({ profile, messages, signal, onDelta }) {
  const endpoint = normalizeChatEndpoint(profile?.baseUrl);
  if (!endpoint) {
    throw new Error('请先配置有效的 Base URL');
  }
  const endpointCheck = validateApiEndpoint(endpoint);
  if (!endpointCheck.ok) {
    throw new Error(endpointCheck.error);
  }
  const apiKey = String(profile?.apiKey || '').trim();
  if (!apiKey) {
    throw new Error('请先在“设置”中填写 API Key');
  }
  if (!profile?.model) {
    throw new Error('请先配置模型名称');
  }

  const body = buildChatRequestBody(profile, messages, { stream: true });
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify(body),
    signal
  });

  if (!response.ok) {
    throw new Error(await readApiErrorMessage(response));
  }

  if (!response.body) {
    throw new Error('服务端未返回可读流');
  }

  let content = '';
  let reasoningContent = '';

  const parser = createSseParser((evt) => {
    if (evt.type !== 'delta') return;
    if (evt.content) content += evt.content;
    if (evt.reasoningContent) reasoningContent += evt.reasoningContent;
    if (onDelta && (evt.content || evt.reasoningContent)) {
      onDelta({
        content: evt.content || '',
        reasoningContent: evt.reasoningContent || ''
      });
    }
  });

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    parser.push(decoder.decode(value, { stream: true }));
  }
  parser.push(decoder.decode());
  parser.flush();

  return { content, reasoningContent };
}

/**
 * Test connectivity to a configured AI profile.
 */
export async function testApiConnection(profile) {
  const endpoint = normalizeChatEndpoint(profile?.baseUrl);
  const apiKey = String(profile?.apiKey || '').trim();
  const model = String(profile?.model || '').trim();

  if (!endpoint || !apiKey || !model) {
    return { ok: false, error: 'Base URL、API Key 和模型名称均不能为空' };
  }
  const endpointCheck = validateApiEndpoint(endpoint);
  if (!endpointCheck.ok) {
    return { ok: false, error: endpointCheck.error };
  }

  const startedAt = Date.now();
  try {
    const body = buildChatRequestBody(
      { ...profile, maxTokens: 16 },
      [{ role: 'user', content: 'Reply with OK.' }],
      { stream: false }
    );
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    let response;
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`
        },
        body: JSON.stringify(body),
        signal: controller.signal
      });
    } finally {
      clearTimeout(timer);
    }

    if (!response.ok) {
      return {
        ok: false,
        latencyMs: Date.now() - startedAt,
        error: await readApiErrorMessage(response)
      };
    }

    const json = await response.json();
    return {
      ok: true,
      latencyMs: Date.now() - startedAt,
      model: json?.model || model
    };
  } catch (err) {
    const msg = err?.name === 'AbortError' ? '请求超时（15s）' : (err?.message || String(err));
    return { ok: false, latencyMs: Date.now() - startedAt, error: msg };
  }
}
