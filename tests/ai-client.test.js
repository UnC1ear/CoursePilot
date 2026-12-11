import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildChatMessages,
  buildChatRequestBody,
  createSseParser,
  isReasonerModel,
  normalizeChatEndpoint,
  streamChatCompletion,
  testApiConnection
} from '../shared/ai-client.js';

test('normalizeChatEndpoint handles bare, /v1, /openai, and full endpoints', () => {
  assert.equal(
    normalizeChatEndpoint('https://api.deepseek.com'),
    'https://api.deepseek.com/v1/chat/completions'
  );
  assert.equal(
    normalizeChatEndpoint('https://api.deepseek.com/'),
    'https://api.deepseek.com/v1/chat/completions'
  );
  assert.equal(
    normalizeChatEndpoint('https://api.openai.com/v1'),
    'https://api.openai.com/v1/chat/completions'
  );
  assert.equal(
    normalizeChatEndpoint('https://generativelanguage.googleapis.com/v1beta/openai/'),
    'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions'
  );
  assert.equal(
    normalizeChatEndpoint('https://proxy.example.com/custom/v1/chat/completions'),
    'https://proxy.example.com/custom/v1/chat/completions'
  );
});

test('isReasonerModel & buildChatRequestBody omit temperature for deepseek-reasoner', () => {
  assert.equal(isReasonerModel('deepseek-reasoner'), true);
  assert.equal(isReasonerModel('o1-mini'), true);
  assert.equal(isReasonerModel('deepseek-chat'), false);

  const reasonerBody = buildChatRequestBody(
    { model: 'deepseek-reasoner', temperature: 0.2, maxTokens: 8192 },
    [{ role: 'user', content: 'hi' }],
    { stream: true }
  );
  assert.equal('temperature' in reasonerBody, false);
  assert.equal(reasonerBody.max_tokens, 8192);
  assert.equal(reasonerBody.stream, true);

  const chatBody = buildChatRequestBody(
    { model: 'deepseek-chat', temperature: 0.3, maxTokens: 4096 },
    [{ role: 'user', content: 'hi' }],
    { stream: true }
  );
  assert.equal(chatBody.temperature, 0.3);
});

test('buildChatMessages sanitizes history (strips reasoning_content) and supports images', () => {
  const followUpMessages = buildChatMessages({
    systemPrompt: 'sys',
    history: [
      { role: 'user', content: 'Q1' },
      { role: 'assistant', content: 'A1', reasoning_content: 'secret chain' }
    ],
    followUp: 'Why?'
  });
  assert.deepEqual(followUpMessages, [
    { role: 'system', content: 'sys' },
    { role: 'user', content: 'Q1' },
    { role: 'assistant', content: 'A1' },
    { role: 'user', content: 'Why?' }
  ]);
  assert.equal('reasoning_content' in followUpMessages[2], false);

  const multimodal = buildChatMessages({
    systemPrompt: 'sys',
    quizText: '看图答题',
    images: ['data:image/jpeg;base64,abc']
  });
  assert.equal(Array.isArray(multimodal[1].content), true);
  assert.deepEqual(multimodal[1].content, [
    { type: 'text', text: '看图答题' },
    { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,abc' } }
  ]);
});

test('createSseParser handles split lines, CRLF, reasoning_content, and [DONE]', () => {
  const events = [];
  const parser = createSseParser((evt) => events.push(evt));

  parser.push('data: {"choices":[{"delta":{"reasoning_content":"先分析"}}]}\r\n\r\n');
  parser.push('data: {"choices":[{"delta":{"cont');
  parser.push('ent":"**答案：A**"}}]}\n\n');
  parser.push('data: [DONE]\n\n');
  parser.flush();

  assert.deepEqual(events, [
    { type: 'delta', content: '', reasoningContent: '先分析', finishReason: null },
    { type: 'delta', content: '**答案：A**', reasoningContent: '', finishReason: null },
    { type: 'done' }
  ]);
});

test('buildChatRequestBody preserves temperature 0 and API calls reject plaintext remote http', async () => {
  const zeroTempBody = buildChatRequestBody(
    { model: 'deepseek-chat', temperature: 0, maxTokens: 1024 },
    [{ role: 'user', content: 'hi' }]
  );
  assert.equal(zeroTempBody.temperature, 0);

  const testRes = await testApiConnection({
    baseUrl: 'http://api.deepseek.com',
    apiKey: 'sk-test',
    model: 'deepseek-chat'
  });
  assert.equal(testRes.ok, false);
  assert.match(testRes.error, /https:\/\//);

  await assert.rejects(
    () =>
      streamChatCompletion({
        profile: {
          baseUrl: 'http://api.deepseek.com',
          apiKey: 'sk-test',
          model: 'deepseek-chat'
        },
        messages: [{ role: 'user', content: 'hi' }]
      }),
    /https:\/\//
  );
});
