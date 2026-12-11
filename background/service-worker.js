import { MESSAGE_TYPES, STORAGE_KEYS } from '../shared/constants.js';
import {
  findMatchingSiteRule,
  loadState
} from '../shared/storage.js';
import { combineFrameExtractions } from '../shared/html-cleaner.js';
import { streamChatCompletion, testApiConnection } from '../shared/ai-client.js';
import { computePopupBounds } from '../shared/web-handoff.js';
import {
  isAuthorizedRuntimeMessage,
  isSafePublicImageUrl,
  isSidepanelSender
} from '../shared/security.js';

const CONTEXT_MENU_ID = 'coursepilot-ask-selection';
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const CONTENT_ALLOWED_MESSAGES = new Set([
  MESSAGE_TYPES.PICKER_SELECTED,
  MESSAGE_TYPES.CANCEL_PICKER
]);

function getSidepanelPrefix() {
  return chrome.runtime.getURL('sidepanel/');
}

function enforceStorageAccessLevel() {
  try {
    chrome.storage?.local?.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' })?.catch?.(() => {});
  } catch {
    // Ignore if unavailable
  }
}

enforceStorageAccessLevel();

function initBehaviorAndMenus() {
  enforceStorageAccessLevel();
  try {
    chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true }).catch(() => {});
  } catch {
    // Ignore if unavailable
  }

  try {
    chrome.contextMenus.removeAll(() => {
      void chrome.runtime.lastError;
      chrome.contextMenus.create(
        {
          id: CONTEXT_MENU_ID,
          title: 'CoursePilot：解析选中题目',
          contexts: ['selection']
        },
        () => {
          void chrome.runtime.lastError;
        }
      );
    });
  } catch {
    // Ignore menu setup issues
  }
}

chrome.runtime.onInstalled.addListener(() => {
  initBehaviorAndMenus();
});

chrome.runtime.onStartup.addListener(() => {
  initBehaviorAndMenus();
});

function getHostnameFromUrl(url) {
  try {
    if (!url) return '';
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function isInjectableUrl(url) {
  return /^(https?|file):/i.test(String(url || ''));
}

async function getActiveTab() {
  const normalFocused = await chrome.tabs.query({
    active: true,
    windowType: 'normal',
    lastFocusedWindow: true
  });
  if (normalFocused[0]) return normalFocused[0];

  const anyNormal = await chrome.tabs.query({ active: true, windowType: 'normal' });
  if (anyNormal[0]) return anyNormal[0];

  const [fallback] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return fallback || null;
}

async function ensureContentScripts(tabId) {
  try {
    const probe = await chrome.scripting.executeScript({
      target: { tabId, allFrames: false },
      func: () => Boolean(window.__COURSE_PILOT__?.initialized)
    });
    if (probe?.[0]?.result) return;
  } catch {
    // Proceed to inject
  }

  try {
    await chrome.scripting.insertCSS({
      target: { tabId, allFrames: true },
      files: ['content/content.css']
    });
  } catch {
    // Ignore CSS errors
  }

  await chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    files: [
      'content/dom-extract.js',
      'content/picker.js',
      'content/main.js'
    ]
  });
}

async function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

async function readResponseBytesWithLimit(resp, maxBytes) {
  const contentLength = Number(resp.headers.get('content-length'));
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    try {
      await resp.body?.cancel?.();
    } catch {
      // Ignore
    }
    return null;
  }

  if (resp.body && typeof resp.body.getReader === 'function') {
    const reader = resp.body.getReader();
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          return null;
        }
        chunks.push(value);
      }
    } catch {
      return null;
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return merged.buffer;
  }

  const buf = await resp.arrayBuffer();
  return buf.byteLength <= maxBytes ? buf : null;
}

async function resolveSingleImage(item) {
  if (typeof item === 'string' && item.startsWith('data:image/')) {
    return item.length <= Math.ceil(MAX_IMAGE_BYTES * 1.4) ? item : null;
  }
  const url = typeof item === 'string' ? item : item?.url;
  if (!url || !isSafePublicImageUrl(url)) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  let resp;
  try {
    resp = await fetch(url, { signal: controller.signal });
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }

  if (!resp.ok) return null;
  // Re-check final URL after any HTTP redirect to block redirect-based SSRF
  if (resp.url && !isSafePublicImageUrl(resp.url)) {
    try {
      await resp.body?.cancel?.();
    } catch {
      // Ignore
    }
    return null;
  }

  const contentType = (resp.headers.get('content-type') || '').toLowerCase();
  if (!contentType.startsWith('image/')) {
    try {
      await resp.body?.cancel?.();
    } catch {
      // Ignore
    }
    return null;
  }

  const buf = await readResponseBytesWithLimit(resp, MAX_IMAGE_BYTES);
  if (!buf) return null;

  const b64 = await arrayBufferToBase64(buf);
  return `data:${contentType.split(';')[0]};base64,${b64}`;
}

async function resolveImagesToDataUrls(rawImages) {
  if (!Array.isArray(rawImages) || rawImages.length === 0) return [];
  const candidates = rawImages.slice(0, 5);
  const settled = await Promise.allSettled(candidates.map((item) => resolveSingleImage(item)));
  return settled
    .filter((r) => r.status === 'fulfilled' && typeof r.value === 'string' && r.value.length > 0)
    .map((r) => r.value);
}

async function setPendingAction(action) {
  try {
    await chrome.storage.session.set({ [STORAGE_KEYS.PENDING_ACTION]: action });
  } catch {
    // Ignore session storage errors
  }
  try {
    await chrome.runtime.sendMessage(action);
  } catch {
    // Side panel might not be open yet; it will read session storage on mount
  }
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== CONTEXT_MENU_ID) return;
  const text = String(info.selectionText || '').trim();
  if (!text) return;

  if (tab?.id) {
    try {
      await chrome.sidePanel.open({ tabId: tab.id });
    } catch {
      // Ignore if sidePanel.open fails
    }
  }

  await setPendingAction({
    type: MESSAGE_TYPES.CONTEXT_MENU_ASK,
    text,
    hostname: getHostnameFromUrl(tab?.url),
    timestamp: Date.now()
  });
});

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command !== 'extract-and-solve') return;

  // Open sidePanel synchronously before any await when tab is provided so user gesture is preserved
  if (tab?.id) {
    try {
      chrome.sidePanel.open({ tabId: tab.id }).catch(() => {});
    } catch {
      // Ignore
    }
  } else {
    const activeTab = await getActiveTab();
    if (!activeTab?.id) return;
    try {
      await chrome.sidePanel.open({ tabId: activeTab.id });
    } catch {
      // Ignore
    }
  }

  await setPendingAction({
    type: MESSAGE_TYPES.COMMAND_EVENT,
    command: 'extract-and-solve',
    timestamp: Date.now()
  });
});

async function handleGetActiveTabInfo() {
  const tab = await getActiveTab();
  if (!tab) return { ok: false, error: '未找到活动标签页' };
  const hostname = getHostnameFromUrl(tab.url);
  const state = await loadState();
  const matchedRule = findMatchingSiteRule(hostname, state.siteRules);
  return {
    ok: true,
    tabId: tab.id,
    url: tab.url || '',
    hostname,
    title: tab.title || '',
    injectable: isInjectableUrl(tab.url),
    matchedRule
  };
}

async function handleExtractPage(message) {
  const tab = await getActiveTab();
  if (!tab?.id) {
    return { ok: false, error: '未找到当前活动标签页' };
  }
  if (!isInjectableUrl(tab.url)) {
    return { ok: false, error: '当前页面为浏览器内置页或受限页面，无法提取内容' };
  }

  const visionMode = message?.visionMode || 'none';
  const includeImages = visionMode === 'images';
  const hostname = getHostnameFromUrl(tab.url);
  const state = await loadState();
  const matchedRule = findMatchingSiteRule(hostname, state.siteRules);

  await ensureContentScripts(tab.id);

  const frameExecutions = await chrome.scripting.executeScript({
    target: { tabId: tab.id, allFrames: true },
    func: (opts) => window.__COURSE_PILOT__?.extractQuiz?.(opts) || null,
    args: [{ siteRule: matchedRule, includeImages }]
  });

  const frameResults = frameExecutions.map((r) => r.result).filter(Boolean);
  const combined = combineFrameExtractions(frameResults);
  let images = includeImages ? await resolveImagesToDataUrls(combined.images) : [];

  if (visionMode === 'screenshot') {
    try {
      const screenshotUrl = await chrome.tabs.captureVisibleTab(tab.windowId, {
        format: 'jpeg',
        quality: 82
      });
      if (screenshotUrl) {
        images = [screenshotUrl];
      }
    } catch (err) {
      return {
        ok: false,
        error: `视口截图失败：${err?.message || String(err)}`
      };
    }
  }

  return {
    ok: true,
    text: combined.text,
    images,
    frameCount: combined.frameCount,
    matchedRule,
    hostname,
    tabTitle: tab.title || ''
  };
}

async function handleStartPicker(message) {
  const tab = await getActiveTab();
  if (!tab?.id || !isInjectableUrl(tab.url)) {
    return { ok: false, error: '当前页面不支持框选区域' };
  }
  await ensureContentScripts(tab.id);
  const includeImages = message?.visionMode === 'images';
  try {
    await chrome.storage.session.set({ [STORAGE_KEYS.PICKER_TAB_ID]: tab.id });
  } catch {
    // Ignore session storage errors
  }
  await chrome.scripting.executeScript({
    target: { tabId: tab.id, allFrames: true },
    func: (opts) => window.__COURSE_PILOT__?.startPicker?.(opts),
    args: [{ includeImages }]
  });
  return { ok: true };
}

async function handleCancelPicker(tabIdOverride) {
  try {
    await chrome.storage.session.remove([STORAGE_KEYS.PICKER_TAB_ID]);
  } catch {
    // Ignore
  }
  const tabId = tabIdOverride || (await getActiveTab())?.id;
  if (!tabId) return { ok: true };
  try {
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: () => window.__COURSE_PILOT__?.cancelPicker?.()
    });
  } catch {
    // Ignore
  }
  return { ok: true };
}

async function handleCaptureScreenshotPng() {
  const tab = await getActiveTab();
  if (!tab?.id) {
    return { ok: false, error: '未找到当前活动标签页' };
  }
  if (!isInjectableUrl(tab.url)) {
    return { ok: false, error: '当前页面为浏览器内置页，无法截图' };
  }
  const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, {
    format: 'png'
  });
  return {
    ok: true,
    dataUrl,
    hostname: getHostnameFromUrl(tab.url),
    tabTitle: tab.title || ''
  };
}

async function openOrReusePopupWindow(urlObj) {
  try {
    const stored = await chrome.storage.session.get([STORAGE_KEYS.WEB_POPUP_WINDOW_ID]);
    const savedId = stored?.[STORAGE_KEYS.WEB_POPUP_WINDOW_ID];
    if (typeof savedId === 'number') {
      try {
        const win = await chrome.windows.get(savedId, { populate: true });
        if (win && win.type === 'popup') {
          const tab = win.tabs?.[0];
          if (tab?.id) {
            let tabOrigin = '';
            try {
              tabOrigin = new URL(tab.url || '').origin;
            } catch {
              tabOrigin = '';
            }
            if (tabOrigin !== urlObj.origin) {
              await chrome.tabs.update(tab.id, { url: urlObj.href });
            }
          }
          await chrome.windows.update(win.id, { focused: true });
          return { ok: true, reused: true, mode: 'popup', windowId: win.id };
        }
      } catch {
        // Saved popup window was closed; fall through
      }
    }
  } catch {
    // Ignore session storage errors
  }

  const matches = await chrome.tabs.query({ url: `${urlObj.origin}/*` });
  for (const t of matches) {
    if (t.windowId === undefined) continue;
    try {
      const win = await chrome.windows.get(t.windowId);
      if (win?.type === 'popup') {
        await chrome.tabs.update(t.id, { active: true });
        await chrome.windows.update(win.id, { focused: true });
        try {
          await chrome.storage.session.set({ [STORAGE_KEYS.WEB_POPUP_WINDOW_ID]: win.id });
        } catch {
          // Ignore
        }
        return { ok: true, reused: true, mode: 'popup', windowId: win.id };
      }
    } catch {
      // Ignore
    }
  }

  let hostWindow = null;
  try {
    const normalTab = await getActiveTab();
    if (normalTab?.windowId !== undefined) {
      hostWindow = await chrome.windows.get(normalTab.windowId);
    }
  } catch {
    // Ignore
  }
  if (!hostWindow) {
    try {
      hostWindow = await chrome.windows.getLastFocused({ windowTypes: ['normal'] });
    } catch {
      hostWindow = {};
    }
  }

  const bounds = computePopupBounds(hostWindow || {});
  const created = await chrome.windows.create({
    url: urlObj.href,
    type: 'popup',
    width: bounds.width,
    height: bounds.height,
    left: bounds.left,
    top: bounds.top,
    focused: true
  });

  if (created?.id !== undefined) {
    try {
      await chrome.storage.session.set({ [STORAGE_KEYS.WEB_POPUP_WINDOW_ID]: created.id });
    } catch {
      // Ignore
    }
  }

  return { ok: true, reused: false, mode: 'popup', windowId: created?.id };
}

async function handleOpenOrFocusWebAi(message) {
  let urlObj;
  try {
    urlObj = new URL(String(message?.url || '').trim());
  } catch {
    return { ok: false, error: '无效的网页版 AI 地址' };
  }
  if (urlObj.protocol !== 'http:' && urlObj.protocol !== 'https:') {
    return { ok: false, error: '仅支持 http:// 或 https:// 协议的网址' };
  }

  const openMode = message?.openMode === 'tab' ? 'tab' : 'popup';
  if (openMode === 'popup') {
    return openOrReusePopupWindow(urlObj);
  }

  const currentTab = await getActiveTab();
  const matches = await chrome.tabs.query({ url: `${urlObj.origin}/*` });
  if (matches.length > 0) {
    const preferred =
      matches.find((t) => currentTab && t.windowId === currentTab.windowId) || matches[0];
    await chrome.tabs.update(preferred.id, { active: true });
    if (preferred.windowId !== undefined) {
      try {
        await chrome.windows.update(preferred.windowId, { focused: true });
      } catch {
        // Ignore window focus failure
      }
    }
    return { ok: true, reused: true, mode: 'tab', tabId: preferred.id };
  }

  const created = await chrome.tabs.create({ url: urlObj.href, active: true });
  return { ok: true, reused: false, mode: 'tab', tabId: created?.id };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !message.type) return false;

  if (
    !isAuthorizedRuntimeMessage(
      sender,
      message.type,
      chrome.runtime.id,
      getSidepanelPrefix(),
      CONTENT_ALLOWED_MESSAGES
    )
  ) {
    return false;
  }

  if (message.type === MESSAGE_TYPES.GET_ACTIVE_TAB_INFO) {
    handleGetActiveTabInfo()
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }

  if (message.type === MESSAGE_TYPES.EXTRACT_PAGE) {
    handleExtractPage(message)
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }

  if (message.type === MESSAGE_TYPES.START_PICKER) {
    handleStartPicker(message)
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }

  if (message.type === MESSAGE_TYPES.CANCEL_PICKER) {
    handleCancelPicker(sender?.tab?.id)
      .then(sendResponse)
      .catch(() => sendResponse({ ok: true }));
    return true;
  }

  if (message.type === MESSAGE_TYPES.PICKER_SELECTED) {
    (async () => {
      const senderTabId = sender?.tab?.id;
      let expectedTabId = null;
      try {
        const stored = await chrome.storage.session.get([STORAGE_KEYS.PICKER_TAB_ID]);
        expectedTabId = stored?.[STORAGE_KEYS.PICKER_TAB_ID] ?? null;
      } catch {
        expectedTabId = null;
      }

      if (!senderTabId || senderTabId !== expectedTabId) {
        sendResponse({ ok: false, error: '未处于框选状态' });
        return;
      }

      await handleCancelPicker(senderTabId);
      const images = await resolveImagesToDataUrls(message.payload?.images || []);
      await setPendingAction({
        type: 'PICKER_DATA_READY',
        text: message.payload?.text || '',
        images,
        hostname: getHostnameFromUrl(sender?.tab?.url),
        timestamp: Date.now()
      });
      sendResponse({ ok: true });
    })();
    return true;
  }

  if (message.type === MESSAGE_TYPES.TEST_API_CONNECTION) {
    testApiConnection(message.profile)
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }

  if (message.type === MESSAGE_TYPES.CAPTURE_SCREENSHOT_PNG) {
    handleCaptureScreenshotPng()
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: `截图失败：${err?.message || String(err)}` }));
    return true;
  }

  if (message.type === MESSAGE_TYPES.OPEN_OR_FOCUS_WEB_AI) {
    handleOpenOrFocusWebAi(message)
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }

  return false;
});

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'ai-stream') return;
  if (!isSidepanelSender(port.sender, chrome.runtime.id, getSidepanelPrefix())) {
    port.disconnect();
    return;
  }

  let activeController = null;
  let disconnected = false;

  const safePost = (payload) => {
    if (disconnected) return;
    try {
      port.postMessage(payload);
    } catch {
      disconnected = true;
    }
  };

  port.onDisconnect.addListener(() => {
    disconnected = true;
    if (activeController) {
      activeController.abort();
      activeController = null;
    }
  });

  port.onMessage.addListener(async (msg) => {
    if (!msg) return;

    if (msg.type === MESSAGE_TYPES.AI_STREAM_ABORT) {
      if (activeController) {
        activeController.abort();
        activeController = null;
      }
      return;
    }

    if (msg.type === MESSAGE_TYPES.AI_STREAM_START) {
      if (activeController) {
        activeController.abort();
      }
      const controller = new AbortController();
      activeController = controller;
      const requestId = msg.requestId;

      try {
        const state = await loadState();
        const profile =
          state.profiles.find((p) => p.id === msg.profileId) ||
          state.profiles.find((p) => p.id === state.settings?.activeProfileId) ||
          state.profiles[0];
        if (!profile) {
          throw new Error('未找到可用的 AI 模型配置');
        }

        const result = await streamChatCompletion({
          profile,
          messages: msg.messages,
          signal: controller.signal,
          onDelta: (delta) => {
            safePost({
              type: MESSAGE_TYPES.AI_STREAM_DELTA,
              requestId,
              content: delta.content,
              reasoningContent: delta.reasoningContent
            });
          }
        });
        safePost({
          type: MESSAGE_TYPES.AI_STREAM_DONE,
          requestId,
          content: result.content,
          reasoningContent: result.reasoningContent
        });
      } catch (err) {
        if (err?.name === 'AbortError') {
          safePost({
            type: MESSAGE_TYPES.AI_STREAM_DONE,
            requestId,
            aborted: true
          });
        } else {
          safePost({
            type: MESSAGE_TYPES.AI_STREAM_ERROR,
            requestId,
            error: err?.message || String(err)
          });
        }
      } finally {
        if (activeController === controller) {
          activeController = null;
        }
      }
    }
  });
});
