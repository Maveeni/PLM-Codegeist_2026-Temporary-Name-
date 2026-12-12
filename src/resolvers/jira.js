/**
 * Everything that talks to Jira.
 *
 * All requests use asUser(), so Jira applies the current user's own permissions:
 * a user can never read an issue or file through this app that they couldn't
 * open in Jira.
 */
import api, { route } from '@forge/api';
import { AppError } from './errors';

// A lab CSV is tiny. This stops a huge upload from exhausting the function's memory.
const MAX_FILE_BYTES = 2 * 1024 * 1024;

/**
 * Fetches an issue as the current user, asking only for the given field.
 * Throws ISSUE_NOT_FOUND if it doesn't exist or the user can't see it.
 */
async function fetchIssue(issueKey, field) {
  const response = await api
    .asUser()
    .requestJira(route`/rest/api/3/issue/${issueKey}?fields=${field}`, {
      headers: { Accept: 'application/json' },
    });

  // Jira answers 404 (or 403) when the user isn't allowed to see the issue.
  if (response.status === 404 || response.status === 403) {
    throw new AppError('ISSUE_NOT_FOUND', `Issue ${issueKey} was not found, or you don't have access to it.`);
  }
  if (!response.ok) {
    throw new AppError('JIRA_ERROR', `Jira returned an error (${response.status}) while reading ${issueKey}.`);
  }
  return response.json();
}

/** Throws unless the current user can see this issue. */
export async function assertIssueAccess(issueKey) {
  await fetchIssue(issueKey, 'created');
}

/** Same check as above, but returns true/false instead of throwing. */
export async function canViewIssue(issueKey) {
  try {
    await assertIssueAccess(issueKey);
    return true;
  } catch (error) {
    if (error.code === 'ISSUE_NOT_FOUND') {
      return false;
    }
    throw error;
  }
}

/** Returns the most recently uploaded .csv or .json attachment on the issue. */
export async function findNewestLabAttachment(issueKey) {
  const issue = await fetchIssue(issueKey, 'attachment');
  const attachments = issue.fields?.attachment ?? [];

  if (attachments.length === 0) {
    throw new AppError('NO_ATTACHMENT', `${issueKey} has no attachments. Attach a .csv or .json lab file.`);
  }

  const labFiles = attachments.filter((file) => /\.(csv|json)$/i.test(file.filename));
  if (labFiles.length === 0) {
    // Deliberately don't echo the filenames: they could contain a patient name.
    throw new AppError('WRONG_FILE_TYPE', `${issueKey} has no .csv or .json attachment. Only those file types can be parsed.`);
  }

  // `created` is an ISO date string with a timezone, so compare as real dates.
  labFiles.sort((a, b) => Date.parse(b.created) - Date.parse(a.created));
  return labFiles[0];
}

/** Downloads an attachment and returns its contents as text. */
export async function downloadAttachmentText(attachment) {
  if (attachment.size > MAX_FILE_BYTES) {
    throw new AppError('CASE_TOO_LARGE', 'The lab file is larger than 2 MB. Split it into smaller files.');
  }

  // redirect=false makes Jira send the file itself rather than a redirect link.
  const response = await api
    .asUser()
    .requestJira(route`/rest/api/3/attachment/content/${attachment.id}?redirect=false`);

  if (!response.ok) {
    throw new AppError('JIRA_ERROR', `Jira returned an error (${response.status}) while downloading the lab file.`);
  }

  const text = await response.text();
  if (text.trim() === '') {
    throw new AppError('EMPTY_FILE', 'The newest lab file is empty.');
  }
  return text;
}
