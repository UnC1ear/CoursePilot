(function () {
  'use strict';

  const rootNs = (window.__COURSE_PILOT__ = window.__COURSE_PILOT__ || {});
  if (rootNs.pickerInitialized) return;
  rootNs.pickerInitialized = true;

  let active = false;
  let pickerOptions = { includeImages: false };
  let overlayEl = null;
  let tipEl = null;
  let lastTarget = null;

  function ensureUi() {
    if (!overlayEl) {
      overlayEl = document.createElement('div');
      overlayEl.id = 'cp-picker-overlay';
    }
    if (!tipEl) {
      tipEl = document.createElement('div');
      tipEl.id = 'cp-picker-tip';
      tipEl.textContent = 'CoursePilot：点击选择题目区域 · 按 Esc 取消';
    }
    if (document.documentElement) {
      if (!overlayEl.parentNode) document.documentElement.appendChild(overlayEl);
      if (window === window.top && !tipEl.parentNode) {
        document.documentElement.appendChild(tipEl);
      }
    }
  }

  function removeUi() {
    if (overlayEl && overlayEl.parentNode) {
      overlayEl.parentNode.removeChild(overlayEl);
    }
    if (tipEl && tipEl.parentNode) {
      tipEl.parentNode.removeChild(tipEl);
    }
  }

  function highlightTarget(target) {
    if (!overlayEl || !target || target.nodeType !== Node.ELEMENT_NODE) return;
    if (target.id === 'cp-picker-overlay' || target.id === 'cp-picker-tip') return;
    const rect = target.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      overlayEl.style.display = 'none';
      return;
    }
    overlayEl.style.display = 'block';
    overlayEl.style.top = `${Math.round(rect.top)}px`;
    overlayEl.style.left = `${Math.round(rect.left)}px`;
    overlayEl.style.width = `${Math.round(rect.width)}px`;
    overlayEl.style.height = `${Math.round(rect.height)}px`;
  }

  function onMouseMove(e) {
    if (!active) return;
    const target = e.target;
    if (!target || target === lastTarget) return;
    if (target.id && target.id.startsWith('cp-')) return;
    lastTarget = target;
    highlightTarget(target);
  }

  function onClick(e) {
    if (!active) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();

    const target = e.target;
    cancelPicker();

    if (!target || typeof rootNs.extractFromElement !== 'function') return;

    const extracted = rootNs.extractFromElement(target, {
      includeImages: Boolean(pickerOptions.includeImages),
      isFullDocument: false
    });

    try {
      chrome.runtime.sendMessage({
        type: 'PICKER_SELECTED',
        payload: {
          text: extracted.text || '',
          images: extracted.images || [],
          frameUrl: location.href
        }
      });
    } catch {
      // Ignore runtime messaging failures
    }
  }

  function onKeyDown(e) {
    if (!active) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      cancelPicker();
      try {
        chrome.runtime.sendMessage({ type: 'CANCEL_PICKER' });
      } catch {
        // Ignore
      }
    }
  }

  function startPicker(options = {}) {
    if (active) cancelPicker();
    active = true;
    pickerOptions = { includeImages: Boolean(options.includeImages) };
    lastTarget = null;
    ensureUi();
    document.addEventListener('mousemove', onMouseMove, true);
    document.addEventListener('click', onClick, true);
    document.addEventListener('keydown', onKeyDown, true);
  }

  function cancelPicker() {
    if (!active) {
      removeUi();
      return;
    }
    active = false;
    lastTarget = null;
    document.removeEventListener('mousemove', onMouseMove, true);
    document.removeEventListener('click', onClick, true);
    document.removeEventListener('keydown', onKeyDown, true);
    removeUi();
  }

  rootNs.picker = {
    start: startPicker,
    cancel: cancelPicker
  };
})();
