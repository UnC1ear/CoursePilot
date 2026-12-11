import test from 'node:test';
import assert from 'node:assert/strict';
import { escapeHtml, renderMarkdownSafe } from '../shared/markdown.js';

test('escapeHtml escapes all dangerous HTML characters', () => {
  assert.equal(
    escapeHtml('<script>alert("x\'&")</script>'),
    '&lt;script&gt;alert(&quot;x&#39;&amp;&quot;)&lt;/script&gt;'
  );
});

test('renderMarkdownSafe neutralizes XSS payloads and renders markdown', () => {
  const malicious = [
    '# 答案汇总',
    '',
    '1. **答案：A**',
    '',
    '<script>alert(1)</script>',
    '<img src=x onerror=alert(2)>',
    '[bad](javascript:alert(3))',
    '[good](https://example.com)',
    '',
    '```js',
    'const x = 1 < 2;',
    '```'
  ].join('\n');

  const html = renderMarkdownSafe(malicious);
  assert.equal(html.includes('<script>'), false);
  assert.equal(html.includes('<img'), false);
  assert.equal(html.includes('href="javascript:'), false);
  assert.ok(html.includes('<h1>答案汇总</h1>'));
  assert.ok(html.includes('<strong>答案：A</strong>'));
  assert.ok(html.includes('<a href="https://example.com" target="_blank" rel="noopener noreferrer">good</a>'));
  assert.ok(html.includes('<pre><code class="language-js">const x = 1 &lt; 2;</code></pre>'));
});

test('renderMarkdownSafe does not inject emphasis or code tags inside href attributes', () => {
  const boldCrossing = renderMarkdownSafe('[a](https://x.com/**)b**');
  assert.equal(boldCrossing.includes('href="https://x.com/<strong>'), false);
  assert.ok(boldCrossing.includes('href="https://x.com/**"'));

  const italicInUrl = renderMarkdownSafe('[a](https://x.com/*y*)');
  assert.equal(italicInUrl.includes('<em>'), false);
  assert.ok(italicInUrl.includes('href="https://x.com/*y*"'));

  const codeInUrl = renderMarkdownSafe('[a](https://a.com/`x"`)');
  assert.equal(codeInUrl.includes('href="https://a.com/<code>'), false);
});
