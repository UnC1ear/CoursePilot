import test from 'node:test';
import assert from 'node:assert/strict';
import {
  combineFrameExtractions,
  normalizeExtractedText,
  splitIntoChunks
} from '../shared/html-cleaner.js';

test('normalizeExtractedText collapses whitespace and excessive blank lines', () => {
  const raw = '  1.   题目一\t\t选项A  \r\n\r\n\r\n\r\n  A. 对  \n  B. 错   ';
  assert.equal(normalizeExtractedText(raw), '1. 题目一 选项A\n\nA. 对\nB. 错');
});

test('splitIntoChunks splits cleanly at question boundaries when exceeding limit', () => {
  const q1 = `1. ${'题干内容'.repeat(80)}`;
  const q2 = `2. ${'另一题干'.repeat(80)}`;
  const q3 = `3. ${'第三题干'.repeat(80)}`;
  const full = `${q1}\n\n${q2}\n\n${q3}`;

  const chunks = splitIntoChunks(full, 600);
  assert.equal(chunks.length, 3);
  assert.ok(chunks[0].startsWith('1. '));
  assert.ok(chunks[1].startsWith('2. '));
  assert.ok(chunks[2].startsWith('3. '));
});

test('splitIntoChunks handles a single oversized block without dropping content', () => {
  const lines = Array.from({ length: 80 }, (_, i) => `第${i + 1}行内容文本示例`);
  const big = lines.join('\n');
  const chunks = splitIntoChunks(big, 500);
  assert.ok(chunks.length >= 2);
  assert.ok(chunks.every((c) => c.length <= 500));
  const rejoined = chunks.join('\n');
  assert.ok(rejoined.includes('第1行内容文本示例'));
  assert.ok(rejoined.includes('第80行内容文本示例'));
});

test('combineFrameExtractions deduplicates empty/duplicate frames and caps images at 5', () => {
  const combined = combineFrameExtractions([
    { text: '   ', images: ['data:image/png;base64,1'], isTop: true },
    {
      text: '1. 测试题',
      images: ['data:image/png;base64,1', 'data:image/png;base64,2', 'data:image/png;base64,3'],
      isTop: true,
      matchedSelector: '.exam'
    },
    {
      text: '2. 子框架题目',
      images: [
        'data:image/png;base64,3',
        'data:image/png;base64,4',
        'data:image/png;base64,5',
        'data:image/png;base64,6'
      ],
      isTop: false
    }
  ]);

  assert.equal(combined.frameCount, 2);
  assert.match(combined.text, /--- 主页面 ---/);
  assert.match(combined.text, /--- Frame 2 ---/);
  assert.equal(combined.images.length, 5);
  assert.deepEqual(combined.matchedSelectors, ['.exam']);
});
