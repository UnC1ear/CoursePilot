const LOCALHOST_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

/**
 * Determine whether a hostname points to loopback, private, link-local,
 * or non-routable local network space.
 * @param {string} rawHost
 * @returns {boolean}
 */
export function isPrivateOrLocalHostname(rawHost) {
  const host = String(rawHost || '').trim().toLowerCase().replace(/\.$/, '');
  if (!host) return true;

  if (
    LOCALHOST_HOSTS.has(host) ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }

  // IPv6 literal (URL.hostname preserves brackets, e.g. "[::1]")
  if (host.startsWith('[') && host.endsWith(']')) {
    const inner = host.slice(1, -1);
    if (inner === '::' || inner === '::1') return true;
    // IPv4-mapped IPv6 (e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1)
    if (inner.startsWith('::ffff:')) {
      const mapped = inner.slice(7);
      if (mapped.includes('.')) {
        return isPrivateOrLocalHostname(mapped);
      }
      // Hex form ::ffff:xxxx:xxxx -> convert to dotted IPv4
      const hexParts = mapped.split(':');
      if (hexParts.length === 2) {
        const hi = parseInt(hexParts[0], 16);
        const lo = parseInt(hexParts[1], 16);
        if (Number.isFinite(hi) && Number.isFinite(lo)) {
          const ipv4 = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
          return isPrivateOrLocalHostname(ipv4);
        }
      }
      return true;
    }
    // Unique local (fc00::/7) and link-local (fe80::/10)
    if (/^(fc|fd|fe[89ab])/i.test(inner)) return true;
    return false;
  }

  // IPv4 dotted-quad check
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [a, b, c, d] = ipv4Match.slice(1).map(Number);
    if (a > 255 || b > 255 || c > 255 || d > 255) return true;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 127) return true; // 127.0.0.0/8
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    return false;
  }

  // Single-integer or non-standard numeric IP (e.g. 2130706433 or 0x7f000001)
  if (/^(0x[0-9a-f]+|\d+)$/i.test(host)) {
    return true;
  }

  return false;
}

/**
 * Check whether an image URL is safe for the background worker to fetch
 * (public http/https only, blocking loopback/private/link-local SSRF targets).
 * @param {string} rawUrl
 * @returns {boolean}
 */
export function isSafePublicImageUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    return !isPrivateOrLocalHostname(parsed.hostname);
  } catch {
    return false;
  }
}

/**
 * Validate an AI API endpoint before sending an API key in Authorization header.
 * Enforces https:// except for explicit localhost development endpoints.
 * @param {string} endpoint
 * @returns {{ ok: boolean, error?: string }}
 */
export function validateApiEndpoint(endpoint) {
  let parsed;
  try {
    parsed = new URL(String(endpoint || '').trim());
  } catch {
    return { ok: false, error: '无效的 API Base URL' };
  }

  if (parsed.protocol === 'https:') {
    return { ok: true };
  }

  if (parsed.protocol === 'http:') {
    const host = parsed.hostname.toLowerCase();
    if (LOCALHOST_HOSTS.has(host)) {
      return { ok: true };
    }
    return {
      ok: false,
      error: '为保护 API Key 安全，仅允许使用 https://（本地调试可使用 http://localhost 或 http://127.0.0.1）'
    };
  }

  return { ok: false, error: 'API Base URL 必须使用 https:// 协议' };
}

/**
 * Check whether a runtime message/port sender is the extension's trusted sidepanel page.
 * @param {object} sender
 * @param {string} runtimeId
 * @param {string} sidepanelPrefix e.g. chrome.runtime.getURL('sidepanel/')
 * @returns {boolean}
 */
export function isSidepanelSender(sender, runtimeId, sidepanelPrefix) {
  if (!sender || !runtimeId || !sidepanelPrefix) return false;
  if (sender.id !== runtimeId) return false;
  if (sender.tab) return false;
  return typeof sender.url === 'string' && sender.url.startsWith(sidepanelPrefix);
}

/**
 * Authorize an incoming chrome.runtime.onMessage call in the background service worker.
 * @param {object} sender
 * @param {string} messageType
 * @param {string} runtimeId
 * @param {string} sidepanelPrefix
 * @param {Set<string>} contentAllowedTypes
 * @returns {boolean}
 */
export function isAuthorizedRuntimeMessage(
  sender,
  messageType,
  runtimeId,
  sidepanelPrefix,
  contentAllowedTypes
) {
  if (!sender || sender.id !== runtimeId) return false;
  if (isSidepanelSender(sender, runtimeId, sidepanelPrefix)) return true;
  if (sender.tab && contentAllowedTypes?.has(messageType)) return true;
  return false;
}

/**
 * Check whether a pending session action is still within its freshness TTL.
 * @param {object} action
 * @param {number} now
 * @param {number} ttlMs
 * @returns {boolean}
 */
export function isPendingActionFresh(action, now = Date.now(), ttlMs = 30000) {
  if (!action || typeof action !== 'object') return false;
  const ts = Number(action.timestamp);
  if (!Number.isFinite(ts)) return false;
  const age = now - ts;
  return age >= -5000 && age <= ttlMs;
}
