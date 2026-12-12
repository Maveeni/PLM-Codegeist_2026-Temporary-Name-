/**
 * The backend logic behind each resolver. index.js just registers these.
 */
import { AppError } from './errors';
import { assertIssueAccess, canViewIssue, downloadAttachmentText, findNewestLabAttachment } from './jira';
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
