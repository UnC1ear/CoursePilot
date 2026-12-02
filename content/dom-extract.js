(function () {
  'use strict';

  const rootNs = (window.__COURSE_PILOT__ = window.__COURSE_PILOT__ || {});

  const SKIP_TAGS = new Set([
    'SCRIPT',
    'STYLE',
    'NOSCRIPT',
    'TEMPLATE',
    'IFRAME',
    'CANVAS',
    'AUDIO',
    'VIDEO'
  ]);

  const FULL_DOC_SKIP_TAGS = new Set(['NAV', 'FOOTER', 'HEADER', 'ASIDE']);

  const BLOCK_TAGS = new Set([
    'DIV',
    'P',
    'LI',
    'H1',
    'H2',
    'H3',
    'H4',
    'H5',
    'H6',
    'SECTION',
    'ARTICLE',
    'FIELDSET',
    'LEGEND',
    'BLOCKQUOTE',
    'PRE',
    'DT',
    'DD',
    'FIGCAPTION'
  ]);

  function normalizeText(text) {
    return String(text || '')
      .replace(/\r\n?/g, '\n')
      .replace(/[\t\f\v\u00A0]+/g, ' ')
      .split('\n')
      .map((line) => line.replace(/ {2,}/g, ' ').trim())
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function getShadowRoot(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return null;
    try {
      if (
        typeof chrome !== 'undefined' &&
        chrome.dom &&
        typeof chrome.dom.openOrClosedShadowRoot === 'function'
      ) {
        return chrome.dom.openOrClosedShadowRoot(el);
      }
    } catch {
      // Fall back to open shadowRoot
    }
    return el.shadowRoot || null;
  }

  function isElementVisible(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return true;
    if (el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true') {
      return false;
    }
    try {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') {
        return false;
      }
      if (parseFloat(style.opacity) === 0 && el.tagName !== 'INPUT') {
        return false;
      }
    } catch {
      return true;
    }
    return true;
  }

  function matchesExclude(el, excludeSelector) {
    if (!excludeSelector || !el || el.nodeType !== Node.ELEMENT_NODE) return false;
    try {
      return el.matches(excludeSelector);
    } catch {
      return false;
    }
  }

  function extractFormControl(el) {
    const tag = el.tagName;
    if (tag === 'INPUT') {
      const type = (el.getAttribute('type') || 'text').toLowerCase();
      if (type === 'hidden' || type === 'submit' || type === 'button' || type === 'reset') {
        return '';
      }
      if (type === 'radio') {
        return `[单选${el.checked ? '·已选' : ''}] `;
      }
      if (type === 'checkbox') {
        return `[多选${el.checked ? '·已选' : ''}] `;
      }
      if (type === 'text' || type === 'number' || type === 'search' || type === 'email') {
        const val = (el.value || '').trim();
        return val ? `[填空:${val}]` : '[填空____]';
      }
      return '';
    }
    if (tag === 'TEXTAREA') {
      const val = (el.value || '').trim();
      return val ? `\n[作答:${val}]\n` : '\n[作答区]\n';
    }
    if (tag === 'SELECT') {
      const options = Array.from(el.options || [])
        .map((opt) => (opt.selected ? `*${opt.text.trim()}` : opt.text.trim()))
        .filter(Boolean);
      return options.length ? `[下拉选项: ${options.join(' / ')}]` : '';
    }
    return '';
  }

  function extractMathElement(el) {
    if (el.classList && el.classList.contains('katex')) {
      const annotation = el.querySelector('annotation[encoding="application/x-tex"]');
      if (annotation && annotation.textContent) {
        const tex = annotation.textContent.trim();
        const isDisplay = Boolean(el.closest('.katex-display'));
        return isDisplay ? `\n$$${tex}$$\n` : `$${tex}$`;
      }
    }

    if (el.tagName === 'MJX-CONTAINER' || (el.classList && el.classList.contains('MathJax'))) {
      const texAttr = el.getAttribute('data-tex') || el.getAttribute('aria-label');
      if (texAttr && texAttr.trim()) {
        return `$${texAttr.trim()}$`;
      }
      const mml = el.querySelector('mjx-assistive-mml');
      if (mml && mml.textContent) {
        return mml.textContent.trim();
      }
    }

    return null;
  }

  function tryImageToDataUrl(img) {
    try {
      const width = img.naturalWidth || img.width;
      const height = img.naturalHeight || img.height;
      if (!width || !height) return null;
      const maxDim = 1024;
      const scale = Math.min(1, maxDim / Math.max(width, height));
      const targetW = Math.max(1, Math.round(width * scale));
      const targetH = Math.max(1, Math.round(height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(img, 0, 0, targetW, targetH);
      return canvas.toDataURL('image/jpeg', 0.82);
    } catch {
      return null;
    }
  }

  function collectImages(rootEl, excludeSelector) {
    const collected = [];
    const seen = new Set();

    function walkImages(node) {
      if (!node || collected.length >= 5) return;
      if (node.nodeType === Node.ELEMENT_NODE) {
        if (!isElementVisible(node) || matchesExclude(node, excludeSelector)) return;
        if (node.tagName === 'IMG') {
          const rect = node.getBoundingClientRect();
          if (rect.width >= 40 && rect.height >= 40) {
            const src = node.currentSrc || node.src || '';
            if (src && !seen.has(src)) {
              seen.add(src);
              const dataUrl = src.startsWith('data:image/') ? src : tryImageToDataUrl(node);
              collected.push(dataUrl || { url: src });
            }
          }
        }
        const sr = getShadowRoot(node);
        if (sr) {
          walkImages(sr);
        }
      }
      const children = node.childNodes || [];
      for (let i = 0; i < children.length; i++) {
        walkImages(children[i]);
        if (collected.length >= 5) break;
      }
    }

    walkImages(rootEl);
    return collected;
  }

  function extractFromElement(rootEl, options = {}) {
    if (!rootEl) return { text: '', images: [] };
    const excludeSelector = String(options.excludeSelector || '').trim();
    const includeImages = Boolean(options.includeImages);
    const isFullDocument = Boolean(options.isFullDocument);
    const parts = [];

    function walk(node) {
      if (!node) return;

      if (node.nodeType === Node.TEXT_NODE) {
        const txt = node.nodeValue;
        if (txt && txt.trim()) {
          parts.push(txt.replace(/\s+/g, ' '));
        } else if (txt && /\s/.test(txt)) {
          parts.push(' ');
        }
        return;
      }

      if (node.nodeType !== Node.ELEMENT_NODE && node.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) {
        return;
      }

      if (node.nodeType === Node.ELEMENT_NODE) {
        const tag = node.tagName;
        if (SKIP_TAGS.has(tag)) return;
        if (isFullDocument && FULL_DOC_SKIP_TAGS.has(tag)) return;
        if (node.id && node.id.startsWith('cp-')) return;
        if (!isElementVisible(node)) return;
        if (matchesExclude(node, excludeSelector)) return;

        if (tag === 'BR') {
          parts.push('\n');
          return;
        }
        if (tag === 'HR') {
          parts.push('\n---\n');
          return;
        }

        if (tag === 'SVG') {
          const aria = node.getAttribute('aria-label');
          if (aria && aria.trim()) parts.push(` ${aria.trim()} `);
          return;
        }

        const mathText = extractMathElement(node);
        if (mathText !== null) {
          parts.push(` ${mathText} `);
          return;
        }

        if (tag === 'SCRIPT' && /math\/tex/i.test(node.getAttribute('type') || '')) {
          parts.push(` $${(node.textContent || '').trim()}$ `);
          return;
        }

        const controlText = extractFormControl(node);
        if (controlText) {
          parts.push(controlText);
          return;
        }

        if (tag === 'IMG') {
          const alt = (node.getAttribute('alt') || '').trim();
          if (alt) parts.push(` [图片:${alt}] `);
          return;
        }

        if (tag === 'TR') {
          const cells = Array.from(node.children || []).filter(
            (c) => c.tagName === 'TD' || c.tagName === 'TH'
          );
          if (cells.length > 0) {
            parts.push('\n');
            cells.forEach((cell, idx) => {
              if (idx > 0) parts.push(' | ');
              walk(cell);
            });
            parts.push('\n');
            return;
          }
        }

        const isBlock = BLOCK_TAGS.has(tag);
        if (isBlock) parts.push('\n');

        const sr = getShadowRoot(node);
        if (sr) {
          for (let i = 0; i < sr.childNodes.length; i++) {
            walk(sr.childNodes[i]);
          }
        }

        for (let i = 0; i < node.childNodes.length; i++) {
          walk(node.childNodes[i]);
        }

        if (isBlock) parts.push('\n');
        return;
      }

      // DocumentFragment (shadowRoot)
      for (let i = 0; i < node.childNodes.length; i++) {
        walk(node.childNodes[i]);
      }
    }

    walk(rootEl);

    const text = normalizeText(parts.join(''));
    const images = includeImages ? collectImages(rootEl, excludeSelector) : [];
    return { text, images };
  }

  const HEURISTIC_SELECTORS = [
    '#exam',
    '.exam',
    '.exam-box',
    '.quiz',
    '.quiz-container',
    '.question-list',
    '.questions',
    '.paper',
    'main',
    '[role="main"]',
    'article',
    'form'
  ];

  function extractPageQuiz(options = {}) {
    const siteRule = options.siteRule || null;
    const includeImages = Boolean(options.includeImages);
    const excludeSelector = siteRule?.excludeSelector || '';

    if (siteRule && siteRule.containerSelector) {
      try {
        const matched = Array.from(document.querySelectorAll(siteRule.containerSelector));
        if (matched.length > 0) {
          const combinedTexts = [];
          const combinedImages = [];
          for (const el of matched) {
            const res = extractFromElement(el, {
              excludeSelector,
              includeImages,
              isFullDocument: false
            });
            if (res.text) combinedTexts.push(res.text);
            for (const img of res.images) {
              if (combinedImages.length < 5) combinedImages.push(img);
            }
          }
          const merged = normalizeText(combinedTexts.join('\n\n'));
          if (merged) {
            return {
              text: merged,
              images: combinedImages,
              frameUrl: location.href,
              isTop: window === window.top,
              matchedSelector: siteRule.containerSelector
            };
          }
        }
      } catch {
        // Invalid selector in user rule: fall back cleanly
      }
    }

    for (const sel of HEURISTIC_SELECTORS) {
      try {
        const el = document.querySelector(sel);
        if (!el || !isElementVisible(el)) continue;
        const res = extractFromElement(el, {
          excludeSelector,
          includeImages,
          isFullDocument: false
        });
        if (res.text && res.text.length >= 60) {
          return {
            text: res.text,
            images: res.images,
            frameUrl: location.href,
            isTop: window === window.top,
            matchedSelector: ''
          };
        }
      } catch {
        // Ignore selector errors
      }
    }

    const bodyRes = document.body
      ? extractFromElement(document.body, {
          excludeSelector,
          includeImages,
          isFullDocument: true
        })
      : { text: '', images: [] };

    return {
      text: bodyRes.text,
      images: bodyRes.images,
      frameUrl: location.href,
      isTop: window === window.top,
      matchedSelector: ''
    };
  }

  rootNs.extractFromElement = extractFromElement;
  rootNs.extractPageQuiz = extractPageQuiz;
})();
