/**
 * The backend logic behind each resolver. index.js just registers these.
 */
import { AppError } from './errors';
import {
  addMentionComment,
  assertActiveUser,
  assertIssueAccess,
  canViewIssue,
  downloadAttachmentText,
  findNewestLabAttachment,
  markIssueEscalated,
} from './jira';
import { parseLab } from './parserAdapter';
import {
  addAuditEntry,
  addIssueToPatient,
  getPatientIssueKeys,
  getStoredCase,
  listAuditEntries,
  saveCase,
} from './storage';

// The only fields we keep from a lab file. Anything else (for example a
// "patientName" column) is dropped and never reaches storage.
const ROW_FIELDS = [
  'patientId', 'sampleId', 'collectedAt', 'marker', 'type', 'value', 'unit',
  'refLow', 'refHigh', 'critLow', 'critHigh', 'expected', 'status',
];

const STATUSES = ['Critical', 'Abnormal', 'Normal'];

// Actions the frontend is allowed to record. "parse" is logged by the backend itself.
const LOGGABLE_ACTIONS = ['unmask', 'escalate'];

// An ID such as PT-0000-001. No spaces, so a full name can't pass as an ID.
const PATIENT_ID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;

// An Atlassian account ID, such as 712020:1a2b3c4d-....
const ACCOUNT_ID_PATTERN = /^[A-Za-z0-9:_-]{1,128}$/;

const ESCALATION_LABEL = 'critical-result';
const MAX_REASON_LENGTH = 500;

// A Jira issue key such as LAB-12.
const ISSUE_KEY_PATTERN = /^[A-Z][A-Z0-9_]+-[0-9]+$/;

function requireIssueKey(payload) {
  const issueKey = payload?.issueKey;
  if (typeof issueKey !== 'string' || !ISSUE_KEY_PATTERN.test(issueKey)) {
    throw new AppError('INVALID_INPUT', 'A valid issueKey (such as LAB-1) is required.');
  }
  return issueKey;
}

/** The user's ID comes from Forge itself, never from the frontend, so it can't be faked. */
function requireAccountId(context) {
  if (!context?.accountId) {
    throw new AppError('INVALID_INPUT', 'You must be signed in to do this.');
  }
  return context.accountId;
}

/** Runs the parser and strips each row down to the allowed fields. */
async function parseRows(text) {
  let parsed;
  try {
    parsed = await parseLab(text);
  } catch (error) {
    // The parser's own message might quote the file, so don't pass it on.
    throw new AppError('PARSE_FAILED', 'The lab file could not be read. Check that it matches the lab row format.');
  }

  if (!Array.isArray(parsed)) {
    throw new AppError('PARSE_FAILED', 'The lab file could not be read. Check that it matches the lab row format.');
  }
  if (parsed.length === 0) {
    throw new AppError('EMPTY_FILE', 'The newest lab file has no lab rows.');
  }

  return parsed.map((row) => {
    if (!PATIENT_ID_PATTERN.test(row?.patientId ?? '') || !STATUSES.includes(row.status)) {
      throw new AppError('PARSE_FAILED', 'A lab row has a missing or invalid patientId or status.');
    }
    return Object.fromEntries(ROW_FIELDS.map((field) => [field, row[field] ?? null]));
  });
}

export async function parseAttachment({ payload, context }) {
  const issueKey = requireIssueKey(payload);
  const accountId = requireAccountId(context);

  const attachment = await findNewestLabAttachment(issueKey);
  const rows = await parseRows(await downloadAttachmentText(attachment));
  const patientIds = [...new Set(rows.map((row) => row.patientId))];

  // We store the attachment's ID but not its filename, which could contain a name.
  const labCase = {
    issueKey,
    patientIds,
    rows,
    parsedAt: new Date().toISOString(),
    attachmentId: attachment.id,
  };

  await saveCase(labCase);
  // One at a time: each update reads and then rewrites a list.
  for (const patientId of patientIds) {
    await addIssueToPatient(patientId, issueKey);
  }
  await addAuditEntry(issueKey, accountId, 'parse');

  return labCase;
}

export async function getCase({ payload }) {
  const issueKey = requireIssueKey(payload);
  // Storage knows nothing about Jira permissions, so we check them ourselves.
  await assertIssueAccess(issueKey);
  return getStoredCase(issueKey);
}

export async function getPatientHistory({ payload }) {
  const patientId = payload?.patientId;
  if (typeof patientId !== 'string' || !PATIENT_ID_PATTERN.test(patientId)) {
    throw new AppError('INVALID_INPUT', 'A valid patientId is required.');
  }

  const issueKeys = await getPatientIssueKeys(patientId);
  const history = await Promise.all(
    issueKeys.map(async (issueKey) => {
      // Silently leave out issues this user isn't allowed to see.
      if (!(await canViewIssue(issueKey))) {
        return null;
      }
      const labCase = await getStoredCase(issueKey);
      // A file can hold several patients, so return only this patient's rows.
      const rows = labCase?.rows.filter((row) => row.patientId === patientId) ?? [];
      return rows.length ? { issueKey, parsedAt: labCase.parsedAt, rows } : null;
    })
  );

  // Oldest sample first, so the frontend can compare follow-ups in order.
  const oldestSample = (item) => item.rows.map((row) => String(row.collectedAt)).sort()[0];
  return history.filter(Boolean).sort((a, b) => oldestSample(a).localeCompare(oldestSample(b)));
}

export async function getAudit({ payload }) {
  const issueKey = requireIssueKey(payload);
  await assertIssueAccess(issueKey);
  return listAuditEntries(issueKey);
}

export async function logAction({ payload, context }) {
  const issueKey = requireIssueKey(payload);
  const accountId = requireAccountId(context);
  if (!LOGGABLE_ACTIONS.includes(payload.action)) {
    throw new AppError('INVALID_INPUT', `action must be one of: ${LOGGABLE_ACTIONS.join(', ')}.`);
  }
  await assertIssueAccess(issueKey);
  return addAuditEntry(issueKey, accountId, payload.action);
}

/**
 * The reason is typed by a person and ends up in a Jira comment, so refuse it if
 * it repeats anything from the lab file. This cannot recognise patient names,
 * because we never store them.
 */
function requireSafeReason(payload, rows) {
  if (typeof payload.reason !== 'string') {
    throw new AppError('INVALID_INPUT', 'A reason is required.');
  }
  // Collapse line breaks and repeated spaces into single spaces.
  const reason = payload.reason.replace(/\s+/g, ' ').trim();
  if (reason === '' || reason.length > MAX_REASON_LENGTH) {
    throw new AppError('INVALID_INPUT', `A reason of 1 to ${MAX_REASON_LENGTH} characters is required.`);
  }

  // Read "6,8" as "6.8" so a comma decimal can't slip through.
  const lowered = reason.toLowerCase().replace(/(\d),(\d)/g, '$1.$2');
  const numbersInReason = (lowered.match(/\d+(\.\d+)?/g) ?? []).map(Number);

  // True if the text appears on its own, not as part of a longer word.
  const mentions = (text) => {
    const escaped = String(text).toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|[^a-z0-9])${escaped}($|[^a-z0-9])`).test(lowered);
  };

  const unsafe = rows.some(
    (row) =>
      lowered.includes(row.patientId.toLowerCase()) ||
      (row.sampleId && mentions(row.sampleId)) ||
      (typeof row.value === 'number' && numbersInReason.includes(row.value)) ||
      (typeof row.value === 'string' && row.value !== '' && mentions(row.value))
  );
  if (unsafe) {
    // Don't say what matched: the message could end up in a screenshot or log.
    throw new AppError('UNSAFE_REASON', 'The reason must not contain patient IDs, sample IDs or lab values.');
  }
  return reason;
}

/**
 * Raises the priority, labels the issue, @mentions a reviewer and logs it.
 * The comment holds only a count of Critical markers and the user's reason.
 */
export async function escalateCase({ payload, context }) {
  const issueKey = requireIssueKey(payload);
  const accountId = requireAccountId(context);
  const { reviewerAccountId } = payload;
  if (typeof reviewerAccountId !== 'string' || !ACCOUNT_ID_PATTERN.test(reviewerAccountId)) {
    throw new AppError('INVALID_INPUT', 'A valid reviewerAccountId is required.');
  }

  await assertIssueAccess(issueKey);
  const labCase = await getStoredCase(issueKey);
  if (!labCase) {
    throw new AppError('NOT_PARSED', `${issueKey} has no parsed lab results. Parse the lab file first.`);
  }
  const criticalCount = labCase.rows.filter((row) => row.status === 'Critical').length;
  if (criticalCount === 0) {
    throw new AppError('NO_CRITICAL_RESULTS', `${issueKey} has no Critical markers to escalate.`);
  }

  // Check every input before changing anything in Jira.
  const reason = requireSafeReason(payload, labCase.rows);
  await assertActiveUser(reviewerAccountId);

  const { priority, priorityUnchanged } = await markIssueEscalated(issueKey, ESCALATION_LABEL);
  const summary = `please review ${issueKey}. Critical markers: ${criticalCount}.`;
  const commentId = await addMentionComment(issueKey, reviewerAccountId, summary, reason);
  await addAuditEntry(issueKey, accountId, 'escalate');

  return { issueKey, priority, priorityUnchanged, label: ESCALATION_LABEL, criticalCount, commentId };
}
