/**
 * Normalize extracted plain text from DOM:
 * - Normalize CRLF to LF
 * - Collapse horizontal whitespace runs
 * - Trim trailing spaces per line
 * - Limit consecutive blank lines to at most 2 newlines (1 empty line)
 * @param {string} rawText
 * @returns {string}
 */
export function normalizeExtractedText(rawText) {
  if (!rawText) return '';
  return String(rawText)
    .replace(/\r\n?/g, '\n')
    .replace(/[\t\f\v\u00A0]+/g, ' ')
    .split('\n')
    .map((line) => line.replace(/ {2,}/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const QUESTION_BOUNDARY_RE = /(?=\n(?:\s*(?:第\s*\d+\s*[题道问]|\d{1,3}\s*[.、．)）]|【\s*(?:题目?|单选|多选|判断|填空|简答)[^】]*】|Question\s+\d+|---\s*Frame\s+\d+)))/gi;

function splitOversizedBlock(block, maxChars) {
  const parts = [];
  let remaining = block.trim();
  while (remaining.length > maxChars) {
    // Try to split on a newline inside the allowed window
    let cut = remaining.lastIndexOf('\n', maxChars);
    if (cut < Math.floor(maxChars * 0.4)) {
      cut = remaining.lastIndexOf(' ', maxChars);
    }
    if (cut < Math.floor(maxChars * 0.4)) {
      cut = maxChars;
    }
    parts.push(remaining.slice(0, cut).trim());
    remaining = remaining.slice(cut).trim();
  }
  if (remaining) parts.push(remaining);
  return parts;
}

/**
 * Split long quiz text into chunks under `maxChars`, respecting question boundaries first,
 * then paragraph boundaries, then lines/characters.
 * @param {string} text
 * @param {number} maxChars
 * @returns {string[]}
 */
export function splitIntoChunks(text, maxChars = 8000) {
  const cleaned = normalizeExtractedText(text);
  if (!cleaned) return [];
  const limit = Math.max(500, Number(maxChars) || 8000);
  if (cleaned.length <= limit) return [cleaned];

  // First split into logical question segments
  const questionSegments = cleaned
    .split(QUESTION_BOUNDARY_RE)
    .map((s) => s.trim())
    .filter(Boolean);

  // Expand any segment that itself exceeds limit by paragraphs, then lines
  const atomicUnits = [];
  for (const seg of questionSegments) {
    if (seg.length <= limit) {
      atomicUnits.push(seg);
    } else {
      const paragraphs = seg.split(/\n\n+/).map((p) => p.trim()).filter(Boolean);
      for (const para of paragraphs) {
        if (para.length <= limit) {
          atomicUnits.push(para);
        } else {
          atomicUnits.push(...splitOversizedBlock(para, limit));
        }
      }
    }
  }

  const chunks = [];
  let current = '';
  for (const unit of atomicUnits) {
    const candidate = current ? `${current}\n\n${unit}` : unit;
    if (candidate.length <= limit) {
      current = candidate;
    } else {
      if (current) chunks.push(current);
      current = unit;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

/**
 * Combine quiz extractions gathered across multiple frames.
 * @param {Array<{ text?: string, images?: Array, frameUrl?: string, isTop?: boolean, matchedSelector?: string }>} frameResults
 * @returns {{ text: string, images: Array, frameCount: number, matchedSelectors: string[] }}
 */
export function combineFrameExtractions(frameResults) {
  if (!Array.isArray(frameResults)) {
    return { text: '', images: [], frameCount: 0, matchedSelectors: [] };
  }

  const meaningful = [];
  const seenTexts = new Set();
  const images = [];
  const seenImages = new Set();
  const matchedSelectors = [];

  for (const item of frameResults) {
    if (!item) continue;
    const text = normalizeExtractedText(item.text || '');
    const frameImages = Array.isArray(item.images) ? item.images : [];

    for (const img of frameImages) {
      if (images.length >= 5) break;
      const key = typeof img === 'string' ? img : img?.url;
      if (key && !seenImages.has(key)) {
        seenImages.add(key);
        images.push(img);
      }
    }

    if (item.matchedSelector && !matchedSelectors.includes(item.matchedSelector)) {
      matchedSelectors.push(item.matchedSelector);
    }

    if (text && !seenTexts.has(text)) {
      seenTexts.add(text);
      meaningful.push({
        text,
        frameUrl: item.frameUrl || '',
        isTop: Boolean(item.isTop)
      });
    }
  }

  let combinedText = '';
  if (meaningful.length === 1) {
    combinedText = meaningful[0].text;
  } else if (meaningful.length > 1) {
    combinedText = meaningful
      .map((entry, idx) => {
        const label = entry.isTop ? `主页面` : `Frame ${idx + 1}`;
        return `--- ${label} ---\n${entry.text}`;
      })
      .join('\n\n');
  }

  return {
    text: combinedText,
    images,
    frameCount: meaningful.length,
    matchedSelectors
  };
}
