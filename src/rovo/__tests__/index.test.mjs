/**
 * Tests for the Rovo actions. Jira and storage are fakes; no network is used.
 *
 * Run from the project root:
 *   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./src/rovo/__tests__/setup.mjs --test "src/rovo/__tests__/*.test.mjs"
 */
import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { escalateCase, getLabVariances, listCriticalCases, maskPatientId } from '../index';
import { jira, reply } from './stubs/forge-api.mjs';
import { store } from './stubs/forge-kvs.mjs';

const context = { accountId: '712020:caller' };

const row = (marker, status, value, extra = {}) => ({
  patientId: 'PT-0000-001',
  sampleId: 'S-0001',
  collectedAt: '2026-12-01T08:00:00Z',
  marker,
  type: 'numeric',
  value,
  unit: 'mmol/L',
  refLow: 3.5,
  refHigh: 5.1,
  critLow: 2.8,
  critHigh: 6.2,
  expected: null,
  status,
  ...extra,
});

// Deliberately out of order, to prove the action sorts.
const LAB_CASE = {
  issueKey: 'LAB-1',
  patientIds: ['PT-0000-001'],
  parsedAt: '2026-12-12T01:00:00.000Z',
  attachmentId: '10042',
  rows: [
    row('Sodium', 'Normal', 4),
    row('Glucose', 'Abnormal', 128),
    row('Calcium', 'Abnormal', 3.1),
    row('CYP2C19', 'Critical', '*2/*2', { type: 'genotype', expected: 'Wild-Type' }),
    row('Potassium', 'Critical', 6.8),
  ],
};

/** Answers like Jira for a user who can see and edit the issue. */
function workingJira({ path, method }) {
  if (path.startsWith('/rest/api/3/search/jql')) {
    return reply({
      issues: [{ key: 'LAB-3', fields: { summary: 'Panel for PT-0000-001', assignee: 'x' } }],
    });
  }
  if (path.startsWith('/rest/api/3/user')) {
    return reply({ active: true });
  }
  if (path.endsWith('/editmeta')) {
    return reply({ fields: { priority: { allowedValues: [{ id: '2', name: 'High' }] } } });
  }
  if (path.endsWith('/comment')) {
    return reply({ id: '10100' }, 201);
  }
  if (method === 'PUT') {
    return reply(null, 204);
  }
  return reply({ fields: { priority: { id: '3', name: 'Medium' } } });
}

/** The JQL sent to the fake Jira. */
const sentJql = () => new URL(jira.calls[0].path, 'https://example.test').searchParams.get('jql');

beforeEach(() => {
  jira.reset(workingJira);
  store.clear();
  store.set('case:LAB-1', structuredClone(LAB_CASE));
});

describe('maskPatientId', () => {
  it('keeps only the prefix and last three characters', () => {
    assert.equal(maskPatientId('PT-0000-001'), 'PT-****-001');
  });

  it('hides an ID of any other shape', () => {
    assert.equal(maskPatientId('12345'), '****');
    assert.equal(maskPatientId(undefined), '****');
  });
});

describe('getLabVariances', () => {
  it('returns Critical then Abnormal rows with a direction', async () => {
    const result = await getLabVariances({ issueKey: 'LAB-1' }, context);

    assert.equal(result.ok, true);
    assert.deepEqual(result.data.counts, { critical: 2, abnormal: 2, normal: 1 });
    assert.deepEqual(
      result.data.variances.map((v) => [v.marker, v.status, v.direction]),
      [
        ['CYP2C19', 'Critical', 'genotype mismatch'],
        ['Potassium', 'Critical', 'above range'],
        ['Glucose', 'Abnormal', 'above range'],
        ['Calcium', 'Abnormal', 'below range'],
      ]
    );
  });

  it('returns no patient ID, sample ID or raw value', async () => {
    const result = await getLabVariances({ issueKey: 'LAB-1' }, context);
    const text = JSON.stringify(result);

    for (const secret of ['PT-0000-001', 'S-0001', '6.8', '128', '3.1', '*2/*2']) {
      assert.equal(text.includes(secret), false, `leaked ${secret}`);
    }
    assert.equal(result.data.variances[0].patient, 'PT-****-001');
  });

  it('says clearly when the issue is not parsed', async () => {
    const result = await getLabVariances({ issueKey: 'LAB-9' }, context);

    assert.equal(result.error.code, 'NOT_PARSED');
    assert.match(result.error.message, /LAB-9 hasn't been parsed yet/);
  });

  it('falls back to the issue the user is viewing', async () => {
    const payload = { issueKey: 'this one', context: { jira: { issueKey: 'LAB-1' } } };
    const result = await getLabVariances(payload, context);

    assert.equal(result.data.issueKey, 'LAB-1');
  });

  it('rejects a request with no usable issue key', async () => {
    const result = await getLabVariances({}, context);

    assert.equal(result.error.code, 'INVALID_INPUT');
    assert.equal(jira.calls.length, 0);
  });

  it('returns nothing for an issue the user cannot see', async () => {
    jira.reset(() => reply({}, 404));
    const result = await getLabVariances({ issueKey: 'LAB-1' }, context);

    assert.equal(result.error.code, 'ISSUE_NOT_FOUND');
    assert.equal(result.data, undefined);
  });
});

describe('listCriticalCases', () => {
  it('searches open critical cases in LAB by default', async () => {
    const result = await listCriticalCases({}, context);

    assert.equal(
      sentJql(),
      'project = "LAB" AND labels = "critical-result" AND statusCategory != Done ORDER BY priority DESC, updated DESC'
    );
    assert.deepEqual(result.data, {
      projectKey: 'LAB',
      count: 1,
      issues: [{ key: 'LAB-3', summary: 'Panel for PT-****-001' }],
    });
  });

  it('uses the given project key, or the one the user is viewing', async () => {
    await listCriticalCases({ projectKey: 'OPS' }, context);
    assert.match(sentJql(), /^project = "OPS" /);

    jira.reset(workingJira);
    await listCriticalCases({ context: { jira: { projectKey: 'QA' } } }, context);
    assert.match(sentJql(), /^project = "QA" /);
  });

  it('refuses a project key that could change the query', async () => {
    const result = await listCriticalCases({ projectKey: 'LAB" OR project != "X' }, context);

    assert.equal(result.error.code, 'INVALID_INPUT');
    assert.equal(jira.calls.length, 0);
  });

  it('reports a Jira failure', async () => {
    jira.reset(() => reply({}, 500));
    const result = await listCriticalCases({}, context);

    assert.equal(result.error.code, 'JIRA_ERROR');
  });
});

describe('escalateCase', () => {
  it('escalates with the caller as reviewer and the fixed reason', async () => {
    const result = await escalateCase({ issueKey: 'LAB-1', reviewerAccountId: 'someone-else' }, context);

    assert.deepEqual(result.data, {
      issueKey: 'LAB-1',
      priority: 'High',
      priorityUnchanged: false,
      label: 'critical-result',
      criticalCount: 2,
      commentId: '10100',
    });

    const comment = JSON.parse(jira.calls.find((call) => call.path.endsWith('/comment')).body);
    assert.equal(comment.body.content[0].content[0].attrs.id, context.accountId);
    assert.equal(
      comment.body.content[1].content[0].text,
      'Reason: Escalated via Rovo after user confirmation'
    );

    const audit = [...store.keys()].filter((key) => key.startsWith('audit:LAB-1:'));
    assert.equal(audit.length, 1);
    assert.equal(store.get(audit[0]).action, 'escalate');
  });

  it('changes nothing without a signed-in user', async () => {
    const result = await escalateCase({ issueKey: 'LAB-1' }, {});

    assert.equal(result.error.code, 'INVALID_INPUT');
    assert.equal(jira.calls.length, 0);
  });

  it('changes nothing when the issue is not parsed', async () => {
    const result = await escalateCase({ issueKey: 'LAB-9' }, context);

    assert.equal(result.error.code, 'NOT_PARSED');
    assert.equal(jira.calls.some((call) => call.method !== 'GET'), false);
  });
});
