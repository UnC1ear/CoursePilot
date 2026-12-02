import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildWebTextPayload,
  computePopupBounds,
  normalizeWebUrl,
  resolveWebProvider
} from '../shared/web-handoff.js';

test('normalizeWebUrl validates http/https and rejects unsafe schemes', () => {
  assert.equal(normalizeWebUrl('https://chat.deepseek.com'), 'https://chat.deepseek.com/');
  assert.equal(normalizeWebUrl('  http://localhost:3000/chat  '), 'http://localhost:3000/chat');
  assert.equal(normalizeWebUrl('kimi.moonshot.cn'), 'https://kimi.moonshot.cn/');
  assert.equal(normalizeWebUrl('javascript:alert(1)'), '');
  assert.equal(normalizeWebUrl(''), '');
  assert.equal(normalizeWebUrl('   '), '');
});

test('resolveWebProvider resolves built-in providers and custom fallback', () => {
  const def = resolveWebProvider({});
  assert.equal(def.id, 'deepseek');
  assert.equal(def.url, 'https://chat.deepseek.com/');
  assert.equal(def.origin, 'https://chat.deepseek.com');

  const kimi = resolveWebProvider({ webProviderId: 'kimi' });
  assert.equal(kimi.id, 'kimi');
  assert.equal(kimi.origin, 'https://kimi.moonshot.cn');

  const customValid = resolveWebProvider({
    webProviderId: 'custom',
    customWebUrl: 'https://claude.ai/new'
  });
  assert.equal(customValid.id, 'custom');
  assert.equal(customValid.url, 'https://claude.ai/new');
  assert.equal(customValid.origin, 'https://claude.ai');

  const customInvalid = resolveWebProvider({
    webProviderId: 'custom',
    customWebUrl: 'javascript:alert(1)'
  });
  assert.equal(customInvalid.id, 'deepseek');
  assert.equal(customInvalid.url, 'https://chat.deepseek.com/');
});

test('buildWebTextPayload formats standard, concise, custom prompt, and empty inputs', () => {
  assert.equal(buildWebTextPayload({ quizText: '   ' }), '');

  const std = buildWebTextPayload({ quizText: '1. 测试题', answerMode: 'standard' });
  assert.match(std, /\*\*答案：A\*\*/);
  assert.match(std, /1\. 测试题/);

  const concise = buildWebTextPayload({ quizText: '1. 测试题', answerMode: 'concise' });
  assert.match(concise, /极简答题助手/);
  assert.match(concise, /1\. 测试题/);

  const custom = buildWebTextPayload({
    quizText: '1. 测试题',
    customSystemPrompt: '请用英文回答'
  });
  assert.ok(custom.startsWith('请用英文回答'));
  assert.match(custom, /1\. 测试题/);
});

test('computePopupBounds docks popup to right edge across standard, compact, and negative-left displays', () => {
  const std = computePopupBounds({ left: 0, top: 0, width: 1920, height: 1080 });
  assert.equal(std.width, 480);
  assert.equal(std.height, 960);
  assert.equal(std.left, 1920 - 480 - 16);
  assert.equal(std.top, 24);

  const compact = computePopupBounds({ left: 100, top: 50, width: 1024, height: 700 });
  assert.equal(compact.width, 380);
  assert.equal(compact.height, 660);
  assert.equal(compact.left, 100 + 1024 - 380 - 16);
  assert.equal(compact.top, 74);

  const multi = computePopupBounds({ left: -1920, top: 0, width: 1280, height: 800 });
  assert.equal(multi.width, Math.round(1280 * 0.36));
  assert.equal(multi.left, -1920 + 1280 - multi.width - 16);
});
