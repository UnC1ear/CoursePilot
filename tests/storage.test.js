import test from 'node:test';
import assert from 'node:assert/strict';
import {
  exportSiteRules,
  findMatchingSiteRule,
  matchDomainPattern,
  validateSiteRulesImport
} from '../shared/storage.js';

test('matchDomainPattern supports exact, wildcard subdomain, and glob patterns', () => {
  assert.equal(matchDomainPattern('mooc.edu.cn', 'mooc.edu.cn'), true);
  assert.equal(matchDomainPattern('MOOC.EDU.CN', 'mooc.edu.cn'), true);
  assert.equal(matchDomainPattern('other.edu.cn', 'mooc.edu.cn'), false);

  assert.equal(matchDomainPattern('i.chaoxing.com', '*.chaoxing.com'), true);
  assert.equal(matchDomainPattern('chaoxing.com', '*.chaoxing.com'), true);
  assert.equal(matchDomainPattern('notchaoxing.com', '*.chaoxing.com'), false);

  assert.equal(matchDomainPattern('study.icourse163.org', '*icourse*'), true);
});

test('findMatchingSiteRule prefers exact domain match over wildcard and skips disabled', () => {
  const rules = [
    { id: '1', domain: '*.edu.cn', containerSelector: '.wild', enabled: true },
    { id: '2', domain: 'exam.edu.cn', containerSelector: '.disabled', enabled: false },
    { id: '3', domain: 'quiz.edu.cn', containerSelector: '.exact', enabled: true }
  ];

  assert.equal(findMatchingSiteRule('quiz.edu.cn', rules)?.id, '3');
  assert.equal(findMatchingSiteRule('exam.edu.cn', rules)?.id, '1');
  assert.equal(findMatchingSiteRule('example.com', rules), null);
});

test('validateSiteRulesImport validates valid and malformed JSON inputs', () => {
  const valid = validateSiteRulesImport(
    JSON.stringify([
      { domain: '*.mooc.cn', containerSelector: '.paper', excludeSelector: '.ad' }
    ])
  );
  assert.equal(valid.ok, true);
  assert.equal(valid.rules.length, 1);
  assert.equal(valid.rules[0].enabled, true);

  const exported = exportSiteRules(valid.rules);
  assert.match(exported, /"containerSelector": "\.paper"/);

  assert.equal(validateSiteRulesImport('{bad json').ok, false);
  assert.equal(validateSiteRulesImport('{"domain":"a.com"}').ok, false);
  assert.equal(validateSiteRulesImport('[{"domain":"a.com"}]').ok, false);
});
