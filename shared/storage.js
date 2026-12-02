import {
  DEFAULT_PROFILES,
  DEFAULT_SETTINGS,
  DEFAULT_SITE_RULES,
  STORAGE_KEYS
} from './constants.js';

/**
 * Match a hostname against a domain pattern (exact, *.domain, or glob with *).
 * @param {string} hostname
 * @param {string} pattern
 * @returns {boolean}
 */
export function matchDomainPattern(hostname, pattern) {
  const host = String(hostname || '').trim().toLowerCase();
  const pat = String(pattern || '').trim().toLowerCase();
  if (!host || !pat) return false;

  if (!pat.includes('*')) {
    return host === pat;
  }

  // Support *.example.com matching both sub.example.com and example.com
  if (pat.startsWith('*.') && !pat.slice(2).includes('*')) {
    const base = pat.slice(2);
    return host === base || host.endsWith('.' + base);
  }

  const escaped = pat.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  const regex = new RegExp(`^${escaped}$`, 'i');
  return regex.test(host);
}

/**
 * Find the best matching enabled site rule for a hostname.
 * Exact domain matches take precedence over wildcard patterns.
 * @param {string} hostname
 * @param {Array} siteRules
 * @returns {object|null}
 */
export function findMatchingSiteRule(hostname, siteRules) {
  if (!hostname || !Array.isArray(siteRules)) return null;
  const enabledRules = siteRules.filter((rule) => rule && rule.enabled !== false && rule.domain && rule.containerSelector);

  const exact = enabledRules.find(
    (rule) => !String(rule.domain).includes('*') && matchDomainPattern(hostname, rule.domain)
  );
  if (exact) return exact;

  return enabledRules.find((rule) => matchDomainPattern(hostname, rule.domain)) || null;
}

/**
 * Validate and normalize imported site rules JSON.
 * @param {string|Array} rawJson
 * @returns {{ ok: boolean, rules?: Array, error?: string }}
 */
export function validateSiteRulesImport(rawJson) {
  let parsed;
  if (typeof rawJson === 'string') {
    try {
      parsed = JSON.parse(rawJson);
    } catch (err) {
      return { ok: false, error: `JSON 格式错误：${err.message}` };
    }
  } else {
    parsed = rawJson;
  }

  if (!Array.isArray(parsed)) {
    return { ok: false, error: '站点规则必须是一个 JSON 数组' };
  }

  const normalized = [];
  for (let i = 0; i < parsed.length; i++) {
    const item = parsed[i];
    if (!item || typeof item !== 'object') {
      return { ok: false, error: `第 ${i + 1} 条规则不是有效对象` };
    }
    const domain = String(item.domain || '').trim();
    const containerSelector = String(item.containerSelector || '').trim();
    if (!domain || !containerSelector) {
      return { ok: false, error: `第 ${i + 1} 条规则缺少 domain 或 containerSelector` };
    }
    normalized.push({
      id: String(item.id || `rule-${Date.now()}-${i}`).trim(),
      name: String(item.name || domain).trim(),
      domain,
      containerSelector,
      excludeSelector: String(item.excludeSelector || '').trim(),
      enabled: item.enabled !== false
    });
  }

  return { ok: true, rules: normalized };
}

/**
 * Export site rules as formatted JSON string.
 * @param {Array} siteRules
 * @returns {string}
 */
export function exportSiteRules(siteRules) {
  const list = Array.isArray(siteRules) ? siteRules : [];
  return JSON.stringify(list, null, 2);
}

function getLocalStorage() {
  return globalThis.chrome?.storage?.local || null;
}

/**
 * Load extension state from chrome.storage.local with default fallbacks.
 */
export async function loadState() {
  const storage = getLocalStorage();
  const defaults = {
    profiles: DEFAULT_PROFILES.map((p) => ({ ...p })),
    settings: { ...DEFAULT_SETTINGS },
    siteRules: [...DEFAULT_SITE_RULES]
  };

  if (!storage) return defaults;

  const data = await storage.get([
    STORAGE_KEYS.PROFILES,
    STORAGE_KEYS.SETTINGS,
    STORAGE_KEYS.SITE_RULES
  ]);

  const profiles = Array.isArray(data[STORAGE_KEYS.PROFILES]) && data[STORAGE_KEYS.PROFILES].length > 0
    ? data[STORAGE_KEYS.PROFILES]
    : defaults.profiles;

  const settings = {
    ...defaults.settings,
    ...(data[STORAGE_KEYS.SETTINGS] && typeof data[STORAGE_KEYS.SETTINGS] === 'object'
      ? data[STORAGE_KEYS.SETTINGS]
      : {})
  };

  const siteRules = Array.isArray(data[STORAGE_KEYS.SITE_RULES])
    ? data[STORAGE_KEYS.SITE_RULES]
    : defaults.siteRules;

  return { profiles, settings, siteRules };
}

export async function saveProfiles(profiles) {
  const storage = getLocalStorage();
  if (!storage) return;
  await storage.set({ [STORAGE_KEYS.PROFILES]: profiles });
}

export async function saveSettings(settings) {
  const storage = getLocalStorage();
  if (!storage) return;
  await storage.set({ [STORAGE_KEYS.SETTINGS]: settings });
}

export async function saveSiteRules(siteRules) {
  const storage = getLocalStorage();
  if (!storage) return;
  await storage.set({ [STORAGE_KEYS.SITE_RULES]: siteRules });
}
