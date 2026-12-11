export const MESSAGE_TYPES = Object.freeze({
  EXTRACT_PAGE: 'EXTRACT_PAGE',
  START_PICKER: 'START_PICKER',
  CANCEL_PICKER: 'CANCEL_PICKER',
  PICKER_SELECTED: 'PICKER_SELECTED',
  CONTEXT_MENU_ASK: 'CONTEXT_MENU_ASK',
  COMMAND_EVENT: 'COMMAND_EVENT',
  AI_STREAM_START: 'AI_STREAM_START',
  AI_STREAM_ABORT: 'AI_STREAM_ABORT',
  AI_STREAM_DELTA: 'AI_STREAM_DELTA',
  AI_STREAM_DONE: 'AI_STREAM_DONE',
  AI_STREAM_ERROR: 'AI_STREAM_ERROR',
  TEST_API_CONNECTION: 'TEST_API_CONNECTION',
  GET_ACTIVE_TAB_INFO: 'GET_ACTIVE_TAB_INFO',
  CAPTURE_SCREENSHOT_PNG: 'CAPTURE_SCREENSHOT_PNG',
  OPEN_OR_FOCUS_WEB_AI: 'OPEN_OR_FOCUS_WEB_AI'
});

export const WEB_PROVIDERS = Object.freeze([
  { id: 'deepseek', name: 'DeepSeek 网页版', url: 'https://chat.deepseek.com/' },
  { id: 'kimi', name: 'Kimi', url: 'https://kimi.moonshot.cn/' },
  { id: 'doubao', name: '豆包', url: 'https://www.doubao.com/chat/' },
  { id: 'chatgpt', name: 'ChatGPT', url: 'https://chatgpt.com/' },
  { id: 'gemini', name: 'Gemini', url: 'https://gemini.google.com/app' },
  { id: 'custom', name: '自定义网址', url: '' }
]);

export const DEFAULT_PROFILES = [
  {
    id: 'deepseek-chat',
    name: 'DeepSeek Chat（日常推荐）',
    baseUrl: 'https://api.deepseek.com',
    apiKey: '',
    model: 'deepseek-chat',
    supportsVision: false,
    temperature: 0.2,
    maxTokens: 4096
  },
  {
    id: 'deepseek-reasoner',
    name: 'DeepSeek Reasoner（深度推理）',
    baseUrl: 'https://api.deepseek.com',
    apiKey: '',
    model: 'deepseek-reasoner',
    supportsVision: false,
    temperature: 0.2,
    maxTokens: 8192
  },
  {
    id: 'vision-template',
    name: '自定义视觉模型（图片题兜底）',
    baseUrl: 'https://api.openai.com/v1',
    apiKey: '',
    model: 'gpt-4o-mini',
    supportsVision: true,
    temperature: 0.2,
    maxTokens: 4096
  }
];

export const DEFAULT_SYSTEM_PROMPTS = Object.freeze({
  standard: [
    '你是一位严谨、高效的线上课程学习助教，擅长解答各类学科测验与考试题目。',
    '请仔细阅读提供的网页题目内容（可能包含单选、多选、判断、填空、简答及 LaTeX 公式）：',
    '1. 按原题号逐题作答；若页面未标注题号，请按顺序编号。',
    '2. 每题先用醒目粗体给出明确结论，例如：**答案：A** 或 **答案：A, C** 或 **答案：正确**，填空题按空位顺序写出答案。',
    '3. 紧接着用 1~3 句简明扼要地给出关键依据或解析，不要长篇大论。',
    '4. 忠实保留题目中给出的选项字母与文字，不要擅自篡改选项编号；若题目信息残缺或存在图片未提供，请明确指出缺失部分。'
  ].join('\n'),
  concise: [
    '你是一位极简答题助手。请只按题号输出最终答案，格式如：',
    '1. **A**',
    '2. **B, D**',
    '3. **正确**',
    '不要输出解析或多余客套话，除非题目条件缺失或严重歧义需要一句提示。'
  ].join('\n')
});

export const DEFAULT_SETTINGS = Object.freeze({
  solveEngine: 'web',
  webProviderId: 'deepseek',
  webOpenMode: 'popup',
  customWebUrl: '',
  activeProfileId: 'deepseek-chat',
  answerMode: 'standard',
  customSystemPrompt: '',
  visionMode: 'none',
  chunkMaxChars: 8000
});

export const DEFAULT_SITE_RULES = [];

export const STORAGE_KEYS = Object.freeze({
  PROFILES: 'cp_profiles',
  SETTINGS: 'cp_settings',
  SITE_RULES: 'cp_site_rules',
  PENDING_ACTION: 'cp_pending_action',
  WEB_POPUP_WINDOW_ID: 'cp_web_popup_window_id',
  PICKER_TAB_ID: 'cp_picker_tab_id'
});
