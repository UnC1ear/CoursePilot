import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isAuthorizedRuntimeMessage,
  isPendingActionFresh,
  isPrivateOrLocalHostname,
  isSafePublicImageUrl,
  isSidepanelSender,
  validateApiEndpoint
} from '../shared/security.js';
import { MESSAGE_TYPES } from '../shared/constants.js';

test('isAuthorizedRuntimeMessage enforces sidepanel vs content-script sender allowlist', () => {
  const runtimeId = 'ext-id-123';
  const sidepanelPrefix = 'chrome-extension://ext-id-123/sidepanel/';
  const contentAllowed = new Set([MESSAGE_TYPES.PICKER_SELECTED, MESSAGE_TYPES.CANCEL_PICKER]);

  const sidepanelSender = {
    id: runtimeId,
    url: 'chrome-extension://ext-id-123/sidepanel/index.html'
  };
  const contentSender = {
    id: runtimeId,
    tab: { id: 42, url: 'https://exam.example.com/quiz' },
    url: 'https://exam.example.com/quiz'
  };
  const foreignSender = {
    id: 'other-extension',
    url: 'chrome-extension://other-extension/sidepanel/index.html'
  };

  assert.equal(isSidepanelSender(sidepanelSender, runtimeId, sidepanelPrefix), true);
  assert.equal(isSidepanelSender(contentSender, runtimeId, sidepanelPrefix), false);
  assert.equal(isSidepanelSender(foreignSender, runtimeId, sidepanelPrefix), false);

  // Sidepanel can invoke privileged messages
  assert.equal(
    isAuthorizedRuntimeMessage(sidepanelSender, MESSAGE_TYPES.EXTRACT_PAGE, runtimeId, sidepanelPrefix, contentAllowed),
    true
  );
  assert.equal(
    isAuthorizedRuntimeMessage(sidepanelSender, MESSAGE_TYPES.CAPTURE_SCREENSHOT_PNG, runtimeId, sidepanelPrefix, contentAllowed),
    true
  );
  assert.equal(
    isAuthorizedRuntimeMessage(sidepanelSender, MESSAGE_TYPES.TEST_API_CONNECTION, runtimeId, sidepanelPrefix, contentAllowed),
    true
  );

  // Content scripts are restricted strictly to picker messages
  assert.equal(
    isAuthorizedRuntimeMessage(contentSender, MESSAGE_TYPES.PICKER_SELECTED, runtimeId, sidepanelPrefix, contentAllowed),
    true
  );
  assert.equal(
    isAuthorizedRuntimeMessage(contentSender, MESSAGE_TYPES.CANCEL_PICKER, runtimeId, sidepanelPrefix, contentAllowed),
    true
  );
  assert.equal(
    isAuthorizedRuntimeMessage(contentSender, MESSAGE_TYPES.EXTRACT_PAGE, runtimeId, sidepanelPrefix, contentAllowed),
    false
  );
  assert.equal(
    isAuthorizedRuntimeMessage(contentSender, MESSAGE_TYPES.CAPTURE_SCREENSHOT_PNG, runtimeId, sidepanelPrefix, contentAllowed),
    false
  );
  assert.equal(
    isAuthorizedRuntimeMessage(contentSender, MESSAGE_TYPES.TEST_API_CONNECTION, runtimeId, sidepanelPrefix, contentAllowed),
    false
  );
  assert.equal(
    isAuthorizedRuntimeMessage(contentSender, MESSAGE_TYPES.OPEN_OR_FOCUS_WEB_AI, runtimeId, sidepanelPrefix, contentAllowed),
    false
  );

  // Foreign extension is always rejected
  assert.equal(
    isAuthorizedRuntimeMessage(foreignSender, MESSAGE_TYPES.PICKER_SELECTED, runtimeId, sidepanelPrefix, contentAllowed),
    false
  );
});

test('isSafePublicImageUrl blocks loopback, private, link-local, and non-http(s) URLs', () => {
  assert.equal(isSafePublicImageUrl('https://cdn.example.edu/q1.png'), true);
  assert.equal(isSafePublicImageUrl('http://images.example.com/fig.jpg'), true);

  const blocked = [
    'http://localhost/secret.png',
    'http://sub.localhost/a.png',
    'http://127.0.0.1:8080/a.png',
    'http://127.0.1.1/a.png',
    'http://10.0.0.1/internal.png',
    'http://172.16.5.10/internal.png',
    'http://192.168.1.1/router.png',
    'http://169.254.169.254/latest/meta-data/',
    'http://100.64.0.1/cgnat.png',
    'http://0.0.0.0/a.png',
    'http://[::1]/a.png',
    'http://[fe80::1]/a.png',
    'http://[fc00::1]/a.png',
    'http://[::ffff:127.0.0.1]/a.png',
    'http://printer.local/a.png',
    'http://2130706433/a.png',
    'file:///etc/passwd',
    'javascript:alert(1)'
  ];

  for (const url of blocked) {
    assert.equal(isSafePublicImageUrl(url), false, `Expected blocked: ${url}`);
  }
  assert.equal(isPrivateOrLocalHostname('172.32.0.1'), false);
});

test('validateApiEndpoint enforces https except localhost', () => {
  assert.equal(validateApiEndpoint('https://api.deepseek.com/v1/chat/completions').ok, true);
  assert.equal(validateApiEndpoint('http://localhost:11434/v1/chat/completions').ok, true);
  assert.equal(validateApiEndpoint('http://127.0.0.1:8000/v1/chat/completions').ok, true);
  assert.equal(validateApiEndpoint('http://[::1]:8000/v1/chat/completions').ok, true);

  assert.equal(validateApiEndpoint('http://api.deepseek.com/v1/chat/completions').ok, false);
  assert.equal(validateApiEndpoint('http://192.168.1.10:8000/v1/chat/completions').ok, false);
  assert.equal(validateApiEndpoint('ftp://example.com/v1').ok, false);
  assert.equal(validateApiEndpoint('not a url').ok, false);
});

test('isPendingActionFresh enforces TTL window', () => {
  const now = 1_700_000_000_000;
  assert.equal(isPendingActionFresh({ type: 'X', timestamp: now - 5000 }, now, 30000), true);
  assert.equal(isPendingActionFresh({ type: 'X', timestamp: now - 31000 }, now, 30000), false);
  assert.equal(isPendingActionFresh({ type: 'X' }, now, 30000), false);
  assert.equal(isPendingActionFresh(null, now, 30000), false);
});
