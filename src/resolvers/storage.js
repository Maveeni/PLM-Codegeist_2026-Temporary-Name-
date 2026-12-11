/**
 * Everything that reads or writes Forge Key-Value Storage.
 *
 * Keys:
 *   case:<issueKey>                       the parsed lab results for one issue
 *   patient:<patientId>                   list of issue keys with that patient
 *   audit:<issueKey>:<timestamp>:<random> one audit entry
 *
 * Patient names are never stored.
 */
import { kvs, WhereConditions } from '@forge/kvs';
import { AppError } from './errors';

// Forge limits a single stored value to 240 KiB.
const MAX_VALUE_BYTES = 240 * 1024;

export const getStoredCase = async (issueKey) => (await kvs.get(`case:${issueKey}`)) ?? null;

export async function saveCase(labCase) {
  if (Buffer.byteLength(JSON.stringify(labCase)) > MAX_VALUE_BYTES) {
    throw new AppError('CASE_TOO_LARGE', 'The lab file has too many rows to store. Split it into smaller files.');
  }
  await kvs.set(`case:${labCase.issueKey}`, labCase);
}

export const getPatientIssueKeys = async (patientId) => (await kvs.get(`patient:${patientId}`)) ?? [];

/** Adds the issue to the patient's list, unless it is already there. */
export async function addIssueToPatient(patientId, issueKey) {
  const issueKeys = await getPatientIssueKeys(patientId);
  if (!issueKeys.includes(issueKey)) {
    await kvs.set(`patient:${patientId}`, [...issueKeys, issueKey]);
  }
}

/**
 * Records who did what, and when.
 *
 * Each entry gets its own key. If we kept one list per issue instead, two people
 * acting at the same moment could overwrite each other's entry.
 */
export async function addAuditEntry(issueKey, accountId, action) {
  const entry = { accountId, action, timestamp: new Date().toISOString() };
  // The random suffix keeps keys unique if two entries share a millisecond.
  const suffix = Math.random().toString(36).slice(2, 8);
  await kvs.set(`audit:${issueKey}:${entry.timestamp}:${suffix}`, entry);
  return entry;
}

/** Returns every audit entry for an issue, newest first. */
export async function listAuditEntries(issueKey) {
  const entries = [];
  let cursor;

  // Storage returns results one page at a time, so follow the cursor to the end.
  do {
    let query = kvs
      .query()
      // The trailing ":" stops LAB-1 from also matching LAB-10.
      .where('key', WhereConditions.beginsWith(`audit:${issueKey}:`))
      .limit(100);
    if (cursor) {
      query = query.cursor(cursor);
    }
    const page = await query.getMany();
    entries.push(...page.results.map((result) => result.value));
    cursor = page.nextCursor;
  } while (cursor);

  return entries.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
}
