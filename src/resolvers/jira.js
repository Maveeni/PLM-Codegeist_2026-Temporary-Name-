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

/**
 * Returns the issues matching a JQL query that the current user can see.
 * Only the first page is read, so at most `maxResults` issues come back.
 */
export async function searchIssues(jql, fields, maxResults) {
  const response = await api
    .asUser()
    .requestJira(route`/rest/api/3/search/jql?jql=${jql}&fields=${fields}&maxResults=${maxResults}`, {
      headers: { Accept: 'application/json' },
    });

  if (!response.ok) {
    throw new AppError('JIRA_ERROR', `Jira returned an error (${response.status}) while searching for issues.`);
  }
  return (await response.json()).issues ?? [];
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

/** Throws unless the account ID belongs to an active Jira user. */
export async function assertActiveUser(accountId) {
  const response = await api
    .asUser()
    .requestJira(route`/rest/api/3/user?accountId=${accountId}`, {
      headers: { Accept: 'application/json' },
    });

  if (response.status === 404) {
    throw new AppError('INVALID_INPUT', 'The reviewer was not found in Jira.');
  }
  if (!response.ok) {
    throw new AppError('JIRA_ERROR', `Jira returned an error (${response.status}) while checking the reviewer.`);
  }
  if (!(await response.json()).active) {
    throw new AppError('INVALID_INPUT', 'The reviewer account is inactive. Choose someone else.');
  }
}

/**
 * Works out whether an escalated issue's priority should change:
 *   - "High" if this issue's project offers it, otherwise the highest one it offers;
 *   - but an issue that is already above that keeps its priority (never downgrade).
 *
 * Returns { newId, name, unchanged }. `name` is the priority the issue will end up
 * with (null if it has none). `newId` is only set when the priority must change.
 */
async function pickEscalationPriority(issueKey) {
  const response = await api
    .asUser()
    .requestJira(route`/rest/api/3/issue/${issueKey}/editmeta`, {
      headers: { Accept: 'application/json' },
    });

  if (!response.ok) {
    throw new AppError('JIRA_ERROR', `Jira returned an error (${response.status}) while reading ${issueKey}.`);
  }

  const issue = await fetchIssue(issueKey, 'priority');
  const current = issue.fields?.priority ?? null;
  const keepCurrent = { newId: null, name: current?.name ?? null, unchanged: true };

  // Jira lists the allowed priorities from highest to lowest.
  const allowed = (await response.json()).fields?.priority?.allowedValues ?? [];
  // An empty list means priority can't be edited on this issue.
  if (allowed.length === 0) {
    return keepCurrent;
  }

  const highIndex = allowed.findIndex((priority) => priority.name === 'High');
  const targetIndex = highIndex === -1 ? 0 : highIndex;

  const currentIndex = allowed.findIndex((priority) => priority.id === current?.id);

  // A smaller index means a higher priority. -1 means "not in the list".
  if (currentIndex !== -1 && currentIndex <= targetIndex) {
    return keepCurrent;
  }
  const { id, name } = allowed[targetIndex];
  return { newId: id, name, unchanged: false };
}

/**
 * Raises the issue's priority and adds a label, in a single edit.
 * Returns { priority, priorityUnchanged }: the priority name now on the issue,
 * and whether it was left as it was.
 */
export async function markIssueEscalated(issueKey, label) {
  const priority = await pickEscalationPriority(issueKey);

  // "add" keeps the labels already on the issue.
  const body = { update: { labels: [{ add: label }] } };
  if (priority.newId) {
    body.fields = { priority: { id: priority.newId } };
  }

  const response = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    throw new AppError('JIRA_ERROR', `Jira could not update ${issueKey} (${response.status}). Check that you can edit this issue.`);
  }
  return { priority: priority.name, priorityUnchanged: priority.unchanged };
}

/**
 * Posts a comment that @mentions the reviewer. Returns the new comment's ID.
 * Comments use Atlassian Document Format (ADF): a tree of nodes, not plain text.
 */
export async function addMentionComment(issueKey, mentionAccountId, summary, reason) {
  const body = {
    type: 'doc',
    version: 1,
    content: [
      {
        type: 'paragraph',
        content: [
          { type: 'mention', attrs: { id: mentionAccountId } },
          { type: 'text', text: ` ${summary}` },
        ],
      },
      { type: 'paragraph', content: [{ type: 'text', text: `Reason: ${reason}` }] },
    ],
  };

  const response = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}/comment`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ body }),
  });

  if (!response.ok) {
    throw new AppError('JIRA_ERROR', `Jira could not add the comment to ${issueKey} (${response.status}).`);
  }
  return (await response.json()).id;
}
