/**
 * The functions behind the Rovo agent's actions.
 *
 * A Rovo action is a plain function that receives (payload, context):
 *   payload          the action's inputs, plus payload.context when the user is
 *                    looking at a Jira issue or project
 *   context          who is calling: context.accountId
 *
 * Whatever a function returns is read by the AI agent and repeated to the user.
 * So nothing returned here may contain a patient ID, a name or a raw lab value.
 *
 * Every function answers with { ok: true, data } or
 * { ok: false, error: { code, message } }, the same shape as our resolvers.
 */
import { escalateCase as escalateStoredCase, getCase } from '../resolvers/cases';
import { AppError, safeResolver } from '../resolvers/errors';
import { searchIssues } from '../resolvers/jira';

const DEFAULT_PROJECT_KEY = 'LAB';
const ESCALATION_REASON = 'Escalated via Rovo after user confirmation';
const MAX_LISTED_CASES = 50;

const ISSUE_KEY_PATTERN = /^[A-Z][A-Z0-9_]+-[0-9]+$/;
// The project key goes into a JQL query, so only real key characters are allowed.
const PROJECT_KEY_PATTERN = /^[A-Z][A-Z0-9_]{1,9}$/;
// Text shaped like one of our patient IDs, such as PT-0000-001.
const PATIENT_ID_IN_TEXT = /\bPT-[0-9]{4}-[0-9]{3,}\b/gi;

/** Lower number = more urgent. Normal rows are not listed. */
const URGENCY = { Critical: 0, Abnormal: 1 };

/** Turns PT-0000-001 into PT-****-001. */
export function maskPatientId(patientId) {
  const match = /^([A-Za-z]+-)(.+)(.{3})$/.exec(String(patientId));
  // An ID in any other shape is hidden completely.
  return match ? `${match[1]}${match[2].replace(/[A-Za-z0-9]/g, '*')}${match[3]}` : '****';
}

/** Says which way a marker is off, without revealing the value itself. */
function describeDirection(row) {
  if (row.type === 'genotype') {
    return row.value === row.expected ? null : 'genotype mismatch';
  }
  if (typeof row.value !== 'number') {
    return null;
  }
  // A missing limit is null, so check the type before comparing.
  const above = (limit) => typeof limit === 'number' && row.value > limit;
  const below = (limit) => typeof limit === 'number' && row.value < limit;

  if (above(row.critHigh) || above(row.refHigh)) {
    return 'above range';
  }
  if (below(row.critLow) || below(row.refLow)) {
    return 'below range';
  }
  return null;
}

/**
 * The issue key to work on. The agent fills in inputs from the chat and can get
 * them wrong, so fall back to the issue the user is looking at.
 */
function readIssueKey(payload) {
  const candidates = [payload?.issueKey, payload?.context?.jira?.issueKey];
  const issueKey = candidates.find((key) => typeof key === 'string' && ISSUE_KEY_PATTERN.test(key));
  if (!issueKey) {
    throw new AppError('INVALID_INPUT', 'A valid issueKey (such as LAB-1) is required.');
  }
  return issueKey;
}

/** Gives an action the same error handling as our resolvers. */
const rovoAction = (name, fn) => (payload, context) =>
  safeResolver(name, fn)({ payload, context });

export const getLabVariances = rovoAction('getLabVariances', async ({ payload }) => {
  const issueKey = readIssueKey(payload);
  // getCase also checks that this user is allowed to see the issue.
  const labCase = await getCase({ payload: { issueKey } });
  if (!labCase) {
    throw new AppError(
      'NOT_PARSED',
      `${issueKey} hasn't been parsed yet. Open the issue's Mitz panel and parse the lab file first.`
    );
  }

  const count = (status) => labCase.rows.filter((row) => row.status === status).length;

  // Build each result field by field, so a new row field can't leak by accident.
  const variances = labCase.rows
    .filter((row) => row.status in URGENCY)
    .sort((a, b) => URGENCY[a.status] - URGENCY[b.status])
    .map((row) => ({
      patient: maskPatientId(row.patientId),
      marker: row.marker,
      type: row.type,
      status: row.status,
      direction: describeDirection(row),
    }));

  return {
    issueKey,
    parsedAt: labCase.parsedAt,
    counts: { critical: count('Critical'), abnormal: count('Abnormal'), normal: count('Normal') },
    variances,
  };
});

export const listCriticalCases = rovoAction('listCriticalCases', async ({ payload }) => {
  const projectKey =
    payload?.projectKey || payload?.context?.jira?.projectKey || DEFAULT_PROJECT_KEY;
  if (typeof projectKey !== 'string' || !PROJECT_KEY_PATTERN.test(projectKey)) {
    throw new AppError('INVALID_INPUT', 'A valid projectKey (such as LAB) is required.');
  }

  const issues = await searchIssues(
    `project = "${projectKey}" AND labels = "critical-result" AND statusCategory != Done ` +
      'ORDER BY priority DESC, updated DESC',
    'summary',
    MAX_LISTED_CASES
  );

  return {
    projectKey,
    count: issues.length,
    issues: issues.map((issue) => ({
      key: issue.key,
      // People type summaries by hand, so hide anything shaped like a patient ID.
      summary: String(issue.fields?.summary ?? '').replace(PATIENT_ID_IN_TEXT, maskPatientId),
    })),
  };
});

export const escalateCase = rovoAction('escalateCase', async ({ payload, context }) => {
  const issueKey = readIssueKey(payload);
  // The reviewer is whoever is chatting with the agent. That ID comes from Forge,
  // never from the agent's inputs.
  return escalateStoredCase({
    payload: { issueKey, reviewerAccountId: context?.accountId, reason: ESCALATION_REASON },
    context,
  });
});
