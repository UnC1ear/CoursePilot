import {
  DEFAULT_SYSTEM_PROMPTS,
  MESSAGE_TYPES,
  STORAGE_KEYS,
  WEB_PROVIDERS
} from '../shared/constants.js';
import {
  exportSiteRules,
  loadState,
  saveProfiles,
  saveSettings,
  saveSiteRules,
  validateSiteRulesImport
} from '../shared/storage.js';
import { splitIntoChunks } from '../shared/html-cleaner.js';
import { buildChatMessages } from '../shared/ai-client.js';
import { renderMarkdownSafe } from '../shared/markdown.js';
import {
  buildWebTextPayload,
  normalizeWebUrl,
  resolveWebProvider
} from '../shared/web-handoff.js';
import { isPendingActionFresh } from '../shared/security.js';

const appState = {
  profiles: [],
  settings: null,
  siteRules: [],
  editingProfileId: '',
  activeHostname: '',
  attachedImages: [],
  lastWebPayload: null,
  conversationHistory: [],
  followUpItems: [],
  lastAnswerRaw: '',
  lastReasoningRaw: '',
  isStreaming: false,
  abortRequested: false,
  solveSessionId: 0,
  activePort: null,
  activeRequestResolver: null,
  answerRenderRaf: 0,
  followUpRenderRaf: 0,
  handledActionKeys: new Set()
};

const el = (id) => document.getElementById(id);

function sendBgMessage(payload) {
  return chrome.runtime.sendMessage(payload);
}

function getActiveProfile() {
  return (
    appState.profiles.find((p) => p.id === appState.settings.activeProfileId) ||
    appState.profiles[0]
  );
}

function getEffectiveSystemPrompt() {
  const custom = String(appState.settings?.customSystemPrompt || '').trim();
  if (custom) return custom;
  return appState.settings?.answerMode === 'concise'
    ? DEFAULT_SYSTEM_PROMPTS.concise
    : DEFAULT_SYSTEM_PROMPTS.standard;
}

function switchTab(tabName) {
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    const active = btn.dataset.tab === tabName;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  document.querySelectorAll('.tab-panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === `tab-${tabName}`);
  });
  if (tabName === 'solve') {
    refreshActiveTabInfo();
  }
}

function updateSolveBadges() {
  const profile = getActiveProfile();
  const hasKey = Boolean(profile?.apiKey && profile.apiKey.trim());
  el('no-key-callout').classList.toggle('hidden', hasKey);

  const visionNeeded = appState.settings.visionMode !== 'none';
  const visionUnsupported = visionNeeded && !profile?.supportsVision;
  el('vision-warn-callout').classList.toggle('hidden', !visionUnsupported);

  const text = el('extracted-text').value.trim();
  el('extract-meta').textContent = `${text.length} 字符`;

  const chunkBadge = el('chunk-estimate-badge');
  if (text.length > 0) {
    const chunks = splitIntoChunks(text, appState.settings.chunkMaxChars);
    if (chunks.length > 1) {
      chunkBadge.textContent = `预计分 ${chunks.length} 段发送`;
      chunkBadge.classList.remove('hidden');
    } else {
      chunkBadge.classList.add('hidden');
    }
  } else {
    chunkBadge.classList.add('hidden');
  }
}

function renderAttachedImages() {
  const bar = el('attached-images-bar');
  const list = el('attached-images-list');
  const countEl = el('attached-images-count');

  list.textContent = '';
  if (!appState.attachedImages.length) {
    bar.classList.add('hidden');
    return;
  }

  bar.classList.remove('hidden');
  countEl.textContent = `已附带 ${appState.attachedImages.length} 张图片`;
  for (const dataUrl of appState.attachedImages) {
    const img = document.createElement('img');
    img.src = dataUrl;
    img.alt = '题目图片';
    list.appendChild(img);
  }
}

function renderSolveProfileSelect() {
  const select = el('solve-profile-select');
  select.textContent = '';
  for (const p of appState.profiles) {
    const opt = document.createElement('option');
    opt.value = p.id;
    opt.textContent = p.name;
    select.appendChild(opt);
  }
  select.value = appState.settings.activeProfileId;
  el('solve-mode-select').value = appState.settings.answerMode;
  el('solve-vision-select').value = appState.settings.visionMode;
  updateSolveBadges();
}

async function refreshActiveTabInfo() {
  try {
    const info = await sendBgMessage({ type: MESSAGE_TYPES.GET_ACTIVE_TAB_INFO });
    if (info?.ok) {
      appState.activeHostname = info.hostname || '';
      el('header-domain').textContent = info.hostname || '本地/未知页';

      const ruleBadge = el('matched-rule-badge');
      if (info.matchedRule) {
        ruleBadge.textContent = `命中站点规则: ${info.matchedRule.name || info.matchedRule.domain}`;
        ruleBadge.classList.remove('hidden');
      } else {
        ruleBadge.classList.add('hidden');
      }
    }
  } catch {
    el('header-domain').textContent = '未连接';
  }
}

function setStreamingUi(streaming, statusText) {
  appState.isStreaming = streaming;
  el('stream-spinner').classList.toggle('hidden', !streaming);
  el('btn-stop-stream').classList.toggle('hidden', !streaming);
  el('btn-extract-solve').disabled = streaming;
  el('btn-solve-edited').disabled = streaming;
  el('btn-followup-send').disabled = streaming || appState.conversationHistory.length === 0;
  if (statusText) {
    el('answer-status-text').textContent = statusText;
  }
}

function renderAnswerOutput() {
  if (appState.answerRenderRaf) {
    cancelAnimationFrame(appState.answerRenderRaf);
    appState.answerRenderRaf = 0;
  }
  const out = el('answer-output');
  if (!appState.lastAnswerRaw) {
    out.className = 'markdown-body empty-state';
    out.innerHTML = '<p>提取页面题目后，AI 将在此流式输出清晰答案与简明解析。</p>';
    el('btn-copy-answer').disabled = true;
  } else {
    out.className = 'markdown-body';
    out.innerHTML = renderMarkdownSafe(appState.lastAnswerRaw);
    el('btn-copy-answer').disabled = false;
  }

  const reasoningBox = el('reasoning-details');
  const reasoningOut = el('reasoning-output');
  if (appState.lastReasoningRaw) {
    reasoningBox.classList.remove('hidden');
    reasoningOut.textContent = appState.lastReasoningRaw;
  } else {
    reasoningBox.classList.add('hidden');
    reasoningOut.textContent = '';
  }
}

function scheduleRenderAnswerOutput() {
  if (appState.answerRenderRaf) return;
  appState.answerRenderRaf = requestAnimationFrame(() => {
    appState.answerRenderRaf = 0;
    renderAnswerOutput();
  });
}

function renderFollowUpHistory() {
  if (appState.followUpRenderRaf) {
    cancelAnimationFrame(appState.followUpRenderRaf);
    appState.followUpRenderRaf = 0;
  }
  const container = el('followup-history');
  container.textContent = '';
  if (!appState.followUpItems.length) {
    container.classList.add('hidden');
    return;
  }
  container.classList.remove('hidden');
  for (const item of appState.followUpItems) {
    const div = document.createElement('div');
    div.className = `followup-item ${item.role === 'user' ? 'followup-user' : 'followup-assistant'}`;
    const roleLabel = document.createElement('div');
    roleLabel.className = 'followup-role';
    roleLabel.textContent = item.role === 'user' ? '追问' : 'AI 回答';
    const body = document.createElement('div');
    body.className = 'markdown-body';
    body.innerHTML = renderMarkdownSafe(item.content || '...');
    div.appendChild(roleLabel);
    div.appendChild(body);
    container.appendChild(div);
  }
}

function scheduleRenderFollowUpHistory() {
  if (appState.followUpRenderRaf) return;
  appState.followUpRenderRaf = requestAnimationFrame(() => {
    appState.followUpRenderRaf = 0;
    renderFollowUpHistory();
  });
}

function runSingleStreamRequest(profile, messages, onDelta) {
  return new Promise((resolve, reject) => {
    const port = chrome.runtime.connect({ name: 'ai-stream' });
    appState.activePort = port;
    const requestId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    let content = '';
    let reasoningContent = '';
    let settled = false;

    const cleanup = () => {
      if (appState.activePort === port) {
        appState.activePort = null;
      }
      appState.activeRequestResolver = null;
      try {
        port.disconnect();
      } catch {
        // Ignore
      }
    };

    appState.activeRequestResolver = () => {
      if (!settled) {
        settled = true;
        cleanup();
        resolve({ content, reasoningContent, aborted: true });
      }
    };

    port.onMessage.addListener((msg) => {
      if (!msg || msg.requestId !== requestId) return;
      if (msg.type === MESSAGE_TYPES.AI_STREAM_DELTA) {
        content += msg.content || '';
        reasoningContent += msg.reasoningContent || '';
        onDelta({ content: msg.content || '', reasoningContent: msg.reasoningContent || '' });
      } else if (msg.type === MESSAGE_TYPES.AI_STREAM_DONE) {
        if (!settled) {
          settled = true;
          cleanup();
          resolve({
            content: msg.content ?? content,
            reasoningContent: msg.reasoningContent ?? reasoningContent,
            aborted: Boolean(msg.aborted)
          });
        }
      } else if (msg.type === MESSAGE_TYPES.AI_STREAM_ERROR) {
        if (!settled) {
          settled = true;
          cleanup();
          reject(new Error(msg.error || 'AI 请求失败'));
        }
      }
    });

    port.onDisconnect.addListener(() => {
      if (!settled) {
        settled = true;
        cleanup();
        reject(new Error('与后台服务的连接意外断开'));
      }
    });

    port.postMessage({
      type: MESSAGE_TYPES.AI_STREAM_START,
      requestId,
      profileId: profile.id,
      messages
    });
  });
}

function stopStreaming() {
  appState.abortRequested = true;
  if (appState.activePort) {
    try {
      appState.activePort.postMessage({ type: MESSAGE_TYPES.AI_STREAM_ABORT });
    } catch {
      // Ignore
    }
  }
  if (appState.activeRequestResolver) {
    appState.activeRequestResolver();
  }
}

async function solveQuizText(text, images = []) {
  const cleanText = String(text || '').trim();
  if (!cleanText && images.length === 0) {
    el('answer-status-text').textContent = '未提取到有效的题目内容，请尝试“框选区域”或手动粘贴';
    return;
  }

  const profile = getActiveProfile();
  if (!profile?.apiKey?.trim()) {
    switchTab('settings');
    el('test-conn-result').textContent = '请先填写 API Key 并保存配置';
    el('test-conn-result').className = 'status-line err';
    el('test-conn-result').classList.remove('hidden');
    return;
  }

  if (appState.isStreaming) {
    stopStreaming();
  }
  const sessionId = ++appState.solveSessionId;

  const maxChars = appState.settings.chunkMaxChars || 8000;
  const chunks = cleanText ? splitIntoChunks(cleanText, maxChars) : ['请根据图片解答题目。'];
  const systemPrompt = getEffectiveSystemPrompt();

  appState.abortRequested = false;
  appState.lastAnswerRaw = '';
  appState.lastReasoningRaw = '';
  appState.conversationHistory = [];
  appState.followUpItems = [];
  renderAnswerOutput();
  renderFollowUpHistory();

  try {
    for (let i = 0; i < chunks.length; i++) {
      if (appState.abortRequested || sessionId !== appState.solveSessionId) break;

      const label = chunks.length > 1 ? `正在解答（分段 ${i + 1}/${chunks.length}）...` : '正在思考并生成答案...';
      setStreamingUi(true, label);

      if (chunks.length > 1) {
        if (i > 0) appState.lastAnswerRaw += '\n\n---\n\n';
        appState.lastAnswerRaw += `### 分段 ${i + 1}/${chunks.length}\n\n`;
        renderAnswerOutput();
      }

      const chunkImages = i === 0 ? images : [];
      const messages = buildChatMessages({
        systemPrompt,
        quizText: chunks[i],
        images: chunkImages
      });

      const res = await runSingleStreamRequest(profile, messages, (delta) => {
        if (sessionId !== appState.solveSessionId) return;
        if (delta.reasoningContent) {
          appState.lastReasoningRaw += delta.reasoningContent;
        }
        if (delta.content) {
          appState.lastAnswerRaw += delta.content;
        }
        scheduleRenderAnswerOutput();
      });

      if (sessionId !== appState.solveSessionId) return;
      renderAnswerOutput();
      if (res.aborted) break;
    }

    if (sessionId !== appState.solveSessionId) return;

    // Store bounded sanitized history for follow-ups (preserving images when present)
    const historyText =
      cleanText.length > maxChars
        ? `${cleanText.slice(0, maxChars)}\n\n[... 已截断，原题目共 ${cleanText.length} 字符]`
        : cleanText || '请根据图片解答题目。';
    const validImages = Array.isArray(images)
      ? images.filter((u) => typeof u === 'string' && u.length > 0)
      : [];
    const userHistoryContent =
      validImages.length > 0
        ? [
            { type: 'text', text: historyText },
            ...validImages.map((url) => ({ type: 'image_url', image_url: { url } }))
          ]
        : historyText;

    appState.conversationHistory = [
      { role: 'user', content: userHistoryContent },
      { role: 'assistant', content: appState.lastAnswerRaw }
    ];

    renderAnswerOutput();
    setStreamingUi(false, appState.abortRequested ? '已停止生成' : '解答完成');
  } catch (err) {
    if (sessionId !== appState.solveSessionId) return;
    renderAnswerOutput();
    setStreamingUi(false, `请求失败：${err.message}`);
  }
}

async function handleExtract(autoSolve) {
  if (appState.isStreaming) {
    stopStreaming();
  }
  setStreamingUi(true, '正在从当前页面及 iframe 提取题目...');
  try {
    const res = await sendBgMessage({
      type: MESSAGE_TYPES.EXTRACT_PAGE,
      visionMode: appState.settings.visionMode
    });
    if (!res?.ok) {
      setStreamingUi(false, res?.error || '提取失败');
      return;
    }

    el('extracted-text').value = res.text || '';
    appState.attachedImages = Array.isArray(res.images) ? res.images : [];
    renderAttachedImages();
    updateSolveBadges();
    await refreshActiveTabInfo();

    if (!res.text && appState.attachedImages.length === 0) {
      el('extracted-details').open = true;
      setStreamingUi(false, '未自动识别到文本，请尝试“框选区域”或切换为“视口截图”');
      return;
    }

    if (autoSolve) {
      await solveQuizText(res.text, appState.attachedImages);
    } else {
      el('extracted-details').open = true;
      setStreamingUi(false, `提取成功（来自 ${res.frameCount || 1} 个文档区域）`);
    }
  } catch (err) {
    setStreamingUi(false, `提取出错：${err.message}`);
  }
}

async function handleFollowUpSubmit(e) {
  e.preventDefault();
  if (appState.isStreaming) return;
  const input = el('followup-input');
  const question = input.value.trim();
  if (!question) return;

  const profile = getActiveProfile();
  if (!profile?.apiKey?.trim()) return;

  input.value = '';
  appState.followUpItems.push({ role: 'user', content: question });
  const assistantItem = { role: 'assistant', content: '' };
  appState.followUpItems.push(assistantItem);
  renderFollowUpHistory();

  const messages = buildChatMessages({
    systemPrompt: getEffectiveSystemPrompt(),
    history: appState.conversationHistory,
    followUp: question
  });

  appState.abortRequested = false;
  const sessionId = ++appState.solveSessionId;
  setStreamingUi(true, '正在回答追问...');
  try {
    const res = await runSingleStreamRequest(profile, messages, (delta) => {
      if (sessionId !== appState.solveSessionId) return;
      if (delta.content) {
        assistantItem.content += delta.content;
        scheduleRenderFollowUpHistory();
      }
    });
    if (sessionId !== appState.solveSessionId) return;
    renderFollowUpHistory();
    appState.conversationHistory.push({ role: 'user', content: question });
    appState.conversationHistory.push({ role: 'assistant', content: assistantItem.content });
    setStreamingUi(false, res.aborted ? '已停止追问' : '追问解答完成');
  } catch (err) {
    if (sessionId !== appState.solveSessionId) return;
    assistantItem.content = `请求失败：${err.message}`;
    renderFollowUpHistory();
    setStreamingUi(false, `追问失败：${err.message}`);
  }
}

// ==================== Settings Tab ====================

function renderProfileList() {
  const container = el('profile-list');
  container.textContent = '';
  for (const p of appState.profiles) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `profile-pill${p.id === appState.editingProfileId ? ' active' : ''}`;
    btn.textContent = p.name;
    btn.addEventListener('click', () => loadProfileIntoForm(p.id));
    container.appendChild(btn);
  }
  el('btn-delete-profile').disabled = appState.profiles.length <= 1;
}

function loadProfileIntoForm(profileId) {
  const prof = appState.profiles.find((p) => p.id === profileId) || appState.profiles[0];
  if (!prof) return;
  appState.editingProfileId = prof.id;
  el('prof-name').value = prof.name || '';
  el('prof-baseurl').value = prof.baseUrl || '';
  el('prof-apikey').value = prof.apiKey || '';
  el('prof-model').value = prof.model || '';
  el('prof-maxtokens').value = String(prof.maxTokens || 4096);
  el('prof-temp').value = String(prof.temperature ?? 0.2);
  el('prof-vision').checked = Boolean(prof.supportsVision);
  el('custom-system-prompt').value = appState.settings.customSystemPrompt || '';
  el('test-conn-result').classList.add('hidden');
  renderProfileList();
}

function readProfileFromForm() {
  const rawMaxTokens = el('prof-maxtokens').value.trim();
  const parsedMaxTokens = Number(rawMaxTokens);
  const rawTemp = el('prof-temp').value.trim();
  const parsedTemp = Number(rawTemp);
  return {
    id: appState.editingProfileId,
    name: el('prof-name').value.trim() || '未命名配置',
    baseUrl: el('prof-baseurl').value.trim(),
    apiKey: el('prof-apikey').value.trim(),
    model: el('prof-model').value.trim(),
    maxTokens:
      rawMaxTokens !== '' && Number.isFinite(parsedMaxTokens) && parsedMaxTokens > 0
        ? Math.round(parsedMaxTokens)
        : 4096,
    temperature: rawTemp !== '' && Number.isFinite(parsedTemp) ? parsedTemp : 0.2,
    supportsVision: el('prof-vision').checked
  };
}

function renderSiteRules() {
  const list = el('site-rules-list');
  list.textContent = '';
  if (!appState.siteRules.length) {
    const empty = document.createElement('div');
    empty.className = 'section-desc';
    empty.textContent = '暂无自定义站点规则（当前全部页面使用智能通用提取）。';
    list.appendChild(empty);
    return;
  }

  for (const rule of appState.siteRules) {
    const row = document.createElement('div');
    row.className = 'rule-item';

    const meta = document.createElement('div');
    meta.className = 'rule-item-meta';
    const dom = document.createElement('div');
    dom.className = 'rule-item-domain';
    dom.textContent = `${rule.domain}${rule.enabled === false ? '（已停用）' : ''}`;
    const sel = document.createElement('div');
    sel.className = 'rule-item-selector';
    sel.textContent = `容器: ${rule.containerSelector}${rule.excludeSelector ? ` | 排除: ${rule.excludeSelector}` : ''}`;
    meta.appendChild(dom);
    meta.appendChild(sel);

    const actions = document.createElement('div');
    actions.className = 'inline-btns';

    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'btn btn-xs btn-secondary';
    toggleBtn.textContent = rule.enabled === false ? '启用' : '停用';
    toggleBtn.addEventListener('click', async () => {
      rule.enabled = rule.enabled === false;
      await saveSiteRules(appState.siteRules);
      renderSiteRules();
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn btn-xs btn-danger';
    delBtn.textContent = '删除';
    delBtn.addEventListener('click', async () => {
      appState.siteRules = appState.siteRules.filter((r) => r.id !== rule.id);
      await saveSiteRules(appState.siteRules);
      renderSiteRules();
    });

    actions.appendChild(toggleBtn);
    actions.appendChild(delBtn);
    row.appendChild(meta);
    row.appendChild(actions);
    list.appendChild(row);
  }
}

// ==================== Web Free Mode ====================

function populateWebProviderSelects() {
  for (const selectId of ['web-provider-select', 'setting-web-provider']) {
    const select = el(selectId);
    if (!select) continue;
    select.textContent = '';
    for (const p of WEB_PROVIDERS) {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = p.name;
      select.appendChild(opt);
    }
  }
}

function renderEngineMode() {
  const isWeb = appState.settings.solveEngine !== 'api';
  document.querySelectorAll('.engine-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.engine === (isWeb ? 'web' : 'api'));
  });
  el('web-mode-panel').classList.toggle('hidden', !isWeb);
  el('api-mode-panel').classList.toggle('hidden', isWeb);

  const providerId = appState.settings.webProviderId || 'deepseek';
  const openMode = appState.settings.webOpenMode === 'tab' ? 'tab' : 'popup';
  el('web-provider-select').value = providerId;
  el('web-mode-select').value = appState.settings.answerMode || 'standard';
  el('web-custom-url-row').classList.toggle('hidden', providerId !== 'custom');
  el('web-custom-url-input').value = appState.settings.customWebUrl || '';
  el('btn-web-open-only').textContent = openMode === 'popup' ? '唤起右侧小窗' : '仅打开网页版';

  el('setting-web-provider').value = providerId;
  el('setting-web-open-mode').value = openMode;
  el('setting-web-custom-row').classList.toggle('hidden', providerId !== 'custom');
  el('setting-web-custom-url').value = appState.settings.customWebUrl || '';
}

function setWebStatus(text, tone = '') {
  const box = el('web-status-text');
  box.textContent = text;
  box.className = `web-status-text${tone ? ` ${tone}` : ''}`;
}

function renderWebPreview() {
  const imgEl = el('web-preview-img');
  const txtEl = el('web-preview-text');
  const retryBtn = el('btn-web-retry-copy');
  const payload = appState.lastWebPayload;

  if (!payload) {
    imgEl.classList.add('hidden');
    imgEl.removeAttribute('src');
    txtEl.classList.add('hidden');
    txtEl.textContent = '';
    retryBtn.classList.add('hidden');
    return;
  }

  retryBtn.classList.remove('hidden');
  if (payload.kind === 'image') {
    imgEl.src = payload.dataUrl;
    imgEl.classList.remove('hidden');
    txtEl.classList.add('hidden');
    txtEl.textContent = '';
  } else {
    imgEl.classList.add('hidden');
    imgEl.removeAttribute('src');
    txtEl.textContent = payload.text;
    txtEl.classList.remove('hidden');
  }
}

async function copyPngToClipboard(dataUrl) {
  const resp = await fetch(dataUrl);
  const blob = await resp.blob();
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
}

async function openWebProviderTab() {
  const provider = resolveWebProvider(appState.settings);
  const openMode = appState.settings.webOpenMode === 'tab' ? 'tab' : 'popup';
  const res = await sendBgMessage({
    type: MESSAGE_TYPES.OPEN_OR_FOCUS_WEB_AI,
    url: provider.url,
    openMode
  });
  return { provider, res };
}

async function executeWebHandoff(payload) {
  appState.lastWebPayload = payload;
  renderWebPreview();

  try {
    if (payload.kind === 'image') {
      await copyPngToClipboard(payload.dataUrl);
    } else {
      await navigator.clipboard.writeText(payload.text);
    }
  } catch {
    setWebStatus(
      '已捕获内容，但当前面板未获得焦点无法写入剪贴板。请点击下方「再次复制并跳转」。',
      'warn'
    );
    return;
  }

  const { provider, res } = await openWebProviderTab();
  if (!res?.ok) {
    setWebStatus(`已复制到剪贴板，但打开网页失败：${res?.error || '未知错误'}`, 'warn');
    return;
  }

  const kindLabel = payload.kind === 'image' ? '题目截图' : '题目文本与提示词';
  const targetDesc =
    res.mode === 'popup'
      ? `唤起右侧 ${provider.name} 小窗`
      : `${res.reused ? '切换到' : '打开了'} ${provider.name}`;
  setWebStatus(
    `✅ ${kindLabel}已复制到剪贴板并${targetDesc}，在输入框按 Ctrl+V 回车即可解答！`,
    'ok'
  );
}

async function handleWebScreenshot() {
  setWebStatus('正在截取当前页面视口...', '');
  try {
    const res = await sendBgMessage({ type: MESSAGE_TYPES.CAPTURE_SCREENSHOT_PNG });
    if (!res?.ok || !res.dataUrl) {
      setWebStatus(res?.error || '视口截图失败', 'warn');
      return;
    }
    await executeWebHandoff({ kind: 'image', dataUrl: res.dataUrl });
  } catch (err) {
    setWebStatus(`截图失败：${err.message}`, 'warn');
  }
}

async function handleWebExtractText({ fallbackToScreenshot = false } = {}) {
  setWebStatus('正在提取当前页面及封闭 Shadow DOM 题目...', '');
  try {
    const res = await sendBgMessage({
      type: MESSAGE_TYPES.EXTRACT_PAGE,
      visionMode: 'none'
    });
    if (!res?.ok) {
      setWebStatus(res?.error || '提取失败', 'warn');
      return;
    }

    const formatted = buildWebTextPayload({
      quizText: res.text,
      answerMode: appState.settings.answerMode,
      customSystemPrompt: appState.settings.customSystemPrompt
    });

    if (!formatted) {
      if (fallbackToScreenshot) {
        await handleWebScreenshot();
        return;
      }
      setWebStatus(
        '未在页面识别到题目文字（可能是纯图片题），请点击「截图发往网页版」或「框选题目区域」。',
        'warn'
      );
      return;
    }

    await executeWebHandoff({ kind: 'text', text: formatted });
  } catch (err) {
    setWebStatus(`提取出错：${err.message}`, 'warn');
  }
}

async function consumePendingAction() {
  try {
    const data = await chrome.storage.session.get([STORAGE_KEYS.PENDING_ACTION]);
    const action = data?.[STORAGE_KEYS.PENDING_ACTION];
    if (!action) return;
    await chrome.storage.session.remove([STORAGE_KEYS.PENDING_ACTION]);
    if (!isPendingActionFresh(action)) return;
    await handleIncomingAction(action);
  } catch {
    // Ignore session storage unavailability
  }
}

async function handleIncomingAction(action) {
  if (!action || !action.type) return;

  if (action.timestamp !== undefined) {
    const dedupKey = `${action.type}:${action.timestamp}`;
    if (appState.handledActionKeys.has(dedupKey)) return;
    appState.handledActionKeys.add(dedupKey);
    if (appState.handledActionKeys.size > 50) {
      const oldest = appState.handledActionKeys.values().next().value;
      appState.handledActionKeys.delete(oldest);
    }
  }

  if (appState.isStreaming) {
    stopStreaming();
  }

  const isWeb = appState.settings?.solveEngine !== 'api';

  if (action.type === MESSAGE_TYPES.CONTEXT_MENU_ASK) {
    switchTab('solve');
    if (isWeb) {
      const formatted = buildWebTextPayload({
        quizText: action.text || '',
        answerMode: appState.settings.answerMode,
        customSystemPrompt: appState.settings.customSystemPrompt
      });
      if (formatted) {
        await executeWebHandoff({ kind: 'text', text: formatted });
      }
      return;
    }
    el('extracted-text').value = action.text || '';
    appState.attachedImages = [];
    renderAttachedImages();
    updateSolveBadges();
    await solveQuizText(action.text, []);
  } else if (action.type === 'PICKER_DATA_READY') {
    switchTab('solve');
    if (isWeb) {
      const formatted = buildWebTextPayload({
        quizText: action.text || '',
        answerMode: appState.settings.answerMode,
        customSystemPrompt: appState.settings.customSystemPrompt
      });
      if (formatted) {
        await executeWebHandoff({ kind: 'text', text: formatted });
      } else {
        setWebStatus('框选区域未包含文字，建议改用「截图发往网页版」。', 'warn');
      }
      return;
    }
    el('extracted-text').value = action.text || '';
    appState.attachedImages = Array.isArray(action.images) ? action.images : [];
    renderAttachedImages();
    updateSolveBadges();
    await solveQuizText(action.text, appState.attachedImages);
  } else if (
    action.type === MESSAGE_TYPES.COMMAND_EVENT &&
    action.command === 'extract-and-solve'
  ) {
    switchTab('solve');
    if (isWeb) {
      await handleWebExtractText({ fallbackToScreenshot: true });
      return;
    }
    await handleExtract(true);
  }
}

async function init() {
  const loaded = await loadState();
  appState.profiles = loaded.profiles;
  appState.settings = loaded.settings;
  appState.siteRules = loaded.siteRules;
  appState.editingProfileId = appState.settings.activeProfileId;

  populateWebProviderSelects();
  renderEngineMode();
  renderSolveProfileSelect();
  loadProfileIntoForm(appState.editingProfileId);
  renderSiteRules();
  el('setting-chunk-chars').value = String(appState.settings.chunkMaxChars || 8000);

  await refreshActiveTabInfo();

  // Tab navigation
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  // Engine switcher & Web Free Mode bindings
  document.querySelectorAll('.engine-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      appState.settings.solveEngine = btn.dataset.engine === 'api' ? 'api' : 'web';
      await saveSettings(appState.settings);
      renderEngineMode();
    });
  });

  el('web-provider-select').addEventListener('change', async (e) => {
    appState.settings.webProviderId = e.target.value;
    await saveSettings(appState.settings);
    renderEngineMode();
  });

  el('web-mode-select').addEventListener('change', async (e) => {
    appState.settings.answerMode = e.target.value;
    el('solve-mode-select').value = e.target.value;
    await saveSettings(appState.settings);
  });

  el('web-custom-url-input').addEventListener('change', async (e) => {
    appState.settings.customWebUrl = normalizeWebUrl(e.target.value) || e.target.value.trim();
    await saveSettings(appState.settings);
    renderEngineMode();
  });

  el('btn-web-screenshot').addEventListener('click', handleWebScreenshot);
  el('btn-web-extract-text').addEventListener('click', () =>
    handleWebExtractText({ fallbackToScreenshot: false })
  );
  el('btn-web-picker').addEventListener('click', async () => {
    setWebStatus('请在网页中点击要提取的题目区域（按 Esc 取消）...', '');
    await sendBgMessage({
      type: MESSAGE_TYPES.START_PICKER,
      visionMode: 'none'
    });
  });
  el('btn-web-retry-copy').addEventListener('click', () => {
    if (appState.lastWebPayload) {
      executeWebHandoff(appState.lastWebPayload);
    }
  });
  el('btn-web-open-only').addEventListener('click', async () => {
    const { provider, res } = await openWebProviderTab();
    if (!res?.ok) {
      setWebStatus(`打开网页失败：${res?.error || '未知错误'}`, 'warn');
    } else {
      const targetDesc =
        res.mode === 'popup'
          ? `唤起右侧 ${provider.name} 小窗`
          : `${res.reused ? '切换到' : '打开了'} ${provider.name}`;
      setWebStatus(`已${targetDesc}。`, 'ok');
    }
  });

  el('btn-api-send-web').addEventListener('click', async () => {
    const formatted = buildWebTextPayload({
      quizText: el('extracted-text').value,
      answerMode: appState.settings.answerMode,
      customSystemPrompt: appState.settings.customSystemPrompt
    });
    if (!formatted) return;
    appState.settings.solveEngine = 'web';
    await saveSettings(appState.settings);
    renderEngineMode();
    await executeWebHandoff({ kind: 'text', text: formatted });
  });

  // Settings Tab -> Web Free Mode bindings
  el('setting-web-provider').addEventListener('change', (e) => {
    el('setting-web-custom-row').classList.toggle('hidden', e.target.value !== 'custom');
  });

  el('btn-save-web-settings').addEventListener('click', async () => {
    const providerId = el('setting-web-provider').value;
    const openMode = el('setting-web-open-mode').value === 'tab' ? 'tab' : 'popup';
    const rawCustom = el('setting-web-custom-url').value.trim();
    const normalized = rawCustom ? normalizeWebUrl(rawCustom) : '';
    if (providerId === 'custom' && rawCustom && !normalized) {
      el('web-save-msg').textContent = '请输入有效的 http/https 网址';
      return;
    }
    appState.settings.webProviderId = providerId;
    appState.settings.webOpenMode = openMode;
    appState.settings.customWebUrl = normalized || rawCustom;
    await saveSettings(appState.settings);
    renderEngineMode();
    el('web-save-msg').textContent = '已保存';
    setTimeout(() => {
      el('web-save-msg').textContent = '';
    }, 1500);
  });

  // Solve Tab (API mode) bindings
  el('solve-profile-select').addEventListener('change', async (e) => {
    appState.settings.activeProfileId = e.target.value;
    await saveSettings(appState.settings);
    updateSolveBadges();
  });

  el('solve-mode-select').addEventListener('change', async (e) => {
    appState.settings.answerMode = e.target.value;
    el('web-mode-select').value = e.target.value;
    await saveSettings(appState.settings);
  });

  el('solve-vision-select').addEventListener('change', async (e) => {
    appState.settings.visionMode = e.target.value;
    await saveSettings(appState.settings);
    updateSolveBadges();
  });

  el('btn-jump-settings').addEventListener('click', () => switchTab('settings'));
  el('btn-extract-solve').addEventListener('click', () => handleExtract(true));
  el('btn-extract-only').addEventListener('click', () => handleExtract(false));
  el('btn-start-picker').addEventListener('click', async () => {
    setStreamingUi(false, '请在网页中点击要提取的题目区域（Esc 取消）');
    await sendBgMessage({
      type: MESSAGE_TYPES.START_PICKER,
      visionMode: appState.settings.visionMode
    });
  });

  el('extracted-text').addEventListener('input', updateSolveBadges);
  el('btn-clear-images').addEventListener('click', () => {
    appState.attachedImages = [];
    renderAttachedImages();
  });

  el('btn-solve-edited').addEventListener('click', () => {
    solveQuizText(el('extracted-text').value, appState.attachedImages);
  });

  el('btn-stop-stream').addEventListener('click', stopStreaming);

  el('btn-copy-answer').addEventListener('click', async () => {
    if (!appState.lastAnswerRaw) return;
    await navigator.clipboard.writeText(appState.lastAnswerRaw);
    const btn = el('btn-copy-answer');
    const prev = btn.textContent;
    btn.textContent = '已复制';
    setTimeout(() => {
      btn.textContent = prev;
    }, 1400);
  });

  el('btn-clear-answer').addEventListener('click', () => {
    if (appState.isStreaming) stopStreaming();
    appState.lastAnswerRaw = '';
    appState.lastReasoningRaw = '';
    appState.conversationHistory = [];
    appState.followUpItems = [];
    renderAnswerOutput();
    renderFollowUpHistory();
    el('answer-status-text').textContent = '等待提取题目';
    el('btn-followup-send').disabled = true;
  });

  el('followup-form').addEventListener('submit', handleFollowUpSubmit);

  // Settings Tab bindings
  el('btn-toggle-key-vis').addEventListener('click', () => {
    const input = el('prof-apikey');
    const isPwd = input.type === 'password';
    input.type = isPwd ? 'text' : 'password';
    el('btn-toggle-key-vis').textContent = isPwd ? '隐藏' : '显示';
  });

  el('btn-add-profile').addEventListener('click', async () => {
    const newProfile = {
      id: `custom-${Date.now()}`,
      name: `自定义配置 ${appState.profiles.length + 1}`,
      baseUrl: 'https://api.deepseek.com',
      apiKey: '',
      model: 'deepseek-chat',
      supportsVision: false,
      temperature: 0.2,
      maxTokens: 4096
    };
    appState.profiles.push(newProfile);
    await saveProfiles(appState.profiles);
    renderSolveProfileSelect();
    loadProfileIntoForm(newProfile.id);
  });

  el('btn-delete-profile').addEventListener('click', async () => {
    if (appState.profiles.length <= 1) return;
    appState.profiles = appState.profiles.filter((p) => p.id !== appState.editingProfileId);
    if (!appState.profiles.some((p) => p.id === appState.settings.activeProfileId)) {
      appState.settings.activeProfileId = appState.profiles[0].id;
      await saveSettings(appState.settings);
    }
    await saveProfiles(appState.profiles);
    renderSolveProfileSelect();
    loadProfileIntoForm(appState.profiles[0].id);
  });

  el('profile-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const updated = readProfileFromForm();
    const idx = appState.profiles.findIndex((p) => p.id === updated.id);
    if (idx >= 0) {
      appState.profiles[idx] = updated;
    } else {
      appState.profiles.push(updated);
    }
    appState.settings.activeProfileId = updated.id;
    appState.settings.customSystemPrompt = el('custom-system-prompt').value.trim();

    await saveProfiles(appState.profiles);
    await saveSettings(appState.settings);
    renderProfileList();
    renderSolveProfileSelect();

    const statusEl = el('test-conn-result');
    statusEl.textContent = '配置已保存并设为当前模型';
    statusEl.className = 'status-line ok';
    statusEl.classList.remove('hidden');
  });

  el('btn-test-conn').addEventListener('click', async () => {
    const profile = readProfileFromForm();
    const statusEl = el('test-conn-result');
    statusEl.textContent = '正在测试连通性...';
    statusEl.className = 'status-line';
    statusEl.classList.remove('hidden');

    const res = await sendBgMessage({
      type: MESSAGE_TYPES.TEST_API_CONNECTION,
      profile
    });
    if (res?.ok) {
      statusEl.textContent = `连接成功！模型 ${res.model}，耗时 ${res.latencyMs}ms`;
      statusEl.className = 'status-line ok';
    } else {
      statusEl.textContent = `连接失败：${res?.error || '未知错误'}`;
      statusEl.className = 'status-line err';
    }
  });

  el('btn-fill-domain').addEventListener('click', async () => {
    await refreshActiveTabInfo();
    if (appState.activeHostname) {
      el('rule-domain').value = appState.activeHostname;
    }
  });

  el('rule-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const domain = el('rule-domain').value.trim();
    const containerSelector = el('rule-container').value.trim();
    const excludeSelector = el('rule-exclude').value.trim();
    if (!domain || !containerSelector) return;

    appState.siteRules.push({
      id: `rule-${Date.now()}`,
      name: domain,
      domain,
      containerSelector,
      excludeSelector,
      enabled: true
    });
    await saveSiteRules(appState.siteRules);
    el('rule-domain').value = '';
    el('rule-container').value = '';
    el('rule-exclude').value = '';
    renderSiteRules();
  });

  el('btn-export-rules').addEventListener('click', () => {
    const json = exportSiteRules(appState.siteRules);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'coursepilot-site-rules.json';
    a.click();
    URL.revokeObjectURL(url);
  });

  el('btn-import-rules').addEventListener('click', () => {
    el('import-rules-file').click();
  });

  el('import-rules-file').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const text = await file.text();
    const validated = validateSiteRulesImport(text);
    if (!validated.ok) {
      el('test-conn-result').textContent = `导入失败：${validated.error}`;
      el('test-conn-result').className = 'status-line err';
      el('test-conn-result').classList.remove('hidden');
      return;
    }
    appState.siteRules = validated.rules;
    await saveSiteRules(appState.siteRules);
    renderSiteRules();
  });

  el('btn-save-advanced').addEventListener('click', async () => {
    const val = Number(el('setting-chunk-chars').value);
    appState.settings.chunkMaxChars = Number.isFinite(val) ? Math.max(1000, Math.min(50000, val)) : 8000;
    await saveSettings(appState.settings);
    el('advanced-save-msg').textContent = '已保存';
    updateSolveBadges();
    setTimeout(() => {
      el('advanced-save-msg').textContent = '';
    }, 1500);
  });

  // Listen for live background events & pending actions (trusted background sender only)
  chrome.runtime.onMessage.addListener((msg, sender) => {
    if (!sender || sender.id !== chrome.runtime.id || sender.tab) return;
    if (
      msg &&
      (msg.type === MESSAGE_TYPES.CONTEXT_MENU_ASK ||
        msg.type === 'PICKER_DATA_READY' ||
        msg.type === MESSAGE_TYPES.COMMAND_EVENT)
    ) {
      chrome.storage.session?.remove?.([STORAGE_KEYS.PENDING_ACTION]).catch(() => {});
      handleIncomingAction(msg);
    }
  });

  chrome.tabs.onActivated.addListener(() => {
    refreshActiveTabInfo();
  });

  await consumePendingAction();
}

init();
