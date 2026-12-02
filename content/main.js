(function () {
  'use strict';

  const rootNs = (window.__COURSE_PILOT__ = window.__COURSE_PILOT__ || {});

  if (rootNs.initialized) return;
  rootNs.initialized = true;

  rootNs.extractQuiz = function (options) {
    return typeof rootNs.extractPageQuiz === 'function'
      ? rootNs.extractPageQuiz(options)
      : { text: '', images: [], frameUrl: location.href, isTop: window === window.top };
  };

  rootNs.startPicker = function (options) {
    if (rootNs.picker) rootNs.picker.start(options);
  };

  rootNs.cancelPicker = function () {
    if (rootNs.picker) rootNs.picker.cancel();
  };

  rootNs.getSelectionText = function () {
    try {
      return String(window.getSelection()?.toString() || '').trim();
    } catch {
      return '';
    }
  };
})();
