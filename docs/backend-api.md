# Backend API

Resolvers the frontend can call with `invoke` from `@forge/bridge`.

```js
import { invoke } from '@forge/bridge';

const result = await invoke('parseAttachment', { issueKey: 'LAB-1' });
if (result.ok) {
  setCase(result.data);
} else {
  setError(result.error.message); // safe to show to the user
}
```

Every resolver below returns one of:

```js
{ ok: true, data }
{ ok: false, error: { code, message } }
```

In a Jira issue panel, get the issue key from `useProductContext()`: `context.extension.issue.key`.

> **Current limitation:** the real parser isn't merged yet. `parseAttachment` still needs a non-empty `.csv` or `.json` attachment, but it ignores the contents and returns the same four synthetic rows for patient `PT-0000-001`.

## parseAttachment

Reads the newest `.csv` or `.json` attachment on the issue, parses it, saves the result and logs a `parse` audit entry. Calling it again overwrites the saved case.

**Input**

```js
{ issueKey: 'LAB-1' }
```

**`data`**: a [case](#case).

**Errors:** `INVALID_INPUT`, `ISSUE_NOT_FOUND`, `NO_ATTACHMENT`, `WRONG_FILE_TYPE`, `EMPTY_FILE`, `PARSE_FAILED`, `CASE_TOO_LARGE`, `JIRA_ERROR`

## getCase

Returns the saved case without re-reading the attachment.

**Input**

```js
{ issueKey: 'LAB-1' }
```

**`data`**: a [case](#case), or `null` if the issue hasn't been parsed yet.

**Errors:** `INVALID_INPUT`, `ISSUE_NOT_FOUND`, `JIRA_ERROR`

## getPatientHistory

Every saved case containing this patient, oldest sample first. Issues the current user can't see are left out.

**Input**

```js
{ patientId: 'PT-0000-001' }
```

**`data`** (empty array if there is no history)

```js
[
  {
    issueKey: 'LAB-1',
    parsedAt: '2026-12-12T01:00:00.000Z',
    rows: [ /* only this patient's rows */ ]
  }
]
```

**Errors:** `INVALID_INPUT`, `JIRA_ERROR`

## getAudit

The audit trail for an issue, newest first.

**Input**

```js
{ issueKey: 'LAB-1' }
```

**`data`**

```js
[
  { accountId: '712020:abc...', action: 'unmask', timestamp: '2026-12-12T01:05:00.000Z' },
  { accountId: '712020:abc...', action: 'parse', timestamp: '2026-12-12T01:00:00.000Z' }
]
```

`action` is `parse`, `unmask` or `escalate`. To show a person's name, pass `accountId` to the UI Kit `<User accountId={...} />` component.

**Errors:** `INVALID_INPUT`, `ISSUE_NOT_FOUND`, `JIRA_ERROR`

## escalateCase

Escalates a parsed case that has at least one Critical marker. **It changes the Jira issue**, so ask the user to confirm first. It:

1. Sets priority **High**, or the highest the issue offers if there is no `High`. An issue already at or above that keeps its priority.
2. Adds the label `critical-result`, keeping existing labels.
3. Posts a comment that @mentions the reviewer, with the issue key, the number of Critical markers and the reason.
4. Logs an `escalate` audit entry. Don't also call `logAction`.

**Input**

```js
{ issueKey: 'LAB-1', reviewerAccountId: '712020:abc...', reason: 'Needs physician sign-off today' }
```

Get `reviewerAccountId` from the UI Kit `UserPicker`. `reason` is 1-500 characters, and is rejected if it contains a patient ID, sample ID or lab value from the case. **Names can't be detected**, so tell the user not to type them.

**`data`**

```js
{
  issueKey: 'LAB-1',
  priority: 'High',
  priorityUnchanged: false,
  label: 'critical-result',
  criticalCount: 1,
  commentId: '10100'
}
```

`priority` is the name of the priority now on the issue. `priorityUnchanged` is `true` if escalating left it as it was: it was already high enough, or it can't be edited on this issue (so it may be lower than High). The label and comment are still added. `priority` is `null` only if the issue has no priority at all.

Calling it again posts another comment. If it fails with `JIRA_ERROR` while commenting, the priority and label may already have changed.

**Errors:** `INVALID_INPUT`, `ISSUE_NOT_FOUND`, `NOT_PARSED`, `NO_CRITICAL_RESULTS`, `UNSAFE_REASON`, `JIRA_ERROR`

## logAction

Records an `unmask` or `escalate` in the audit trail. It **only logs**; it doesn't change the Jira issue. The user is taken from the Forge context, so don't send an account ID.

**Input**

```js
{ issueKey: 'LAB-1', action: 'unmask' } // or 'escalate'
```

**`data`**: the new entry, `{ accountId, action, timestamp }`.

**Errors:** `INVALID_INPUT`, `ISSUE_NOT_FOUND`, `JIRA_ERROR`

## Masking patient IDs

The backend returns the **full** `patientId`. The frontend must mask it by default (for example `PT-****-001`). When the user asks to reveal it:

```js
const result = await invoke('logAction', { issueKey, action: 'unmask' });
if (result.ok) setRevealed(true); // reveal only once it has been logged
```

## Case

```js
{
  issueKey: 'LAB-1',
  patientIds: ['PT-0000-001'],
  parsedAt: '2026-12-12T01:00:00.000Z',
  attachmentId: '10042',
  rows: [
    // Sorted Critical -> Abnormal -> Normal
    {
      patientId: 'PT-0000-001',
      sampleId: 'S-0001',
      collectedAt: '2026-12-01T08:00:00Z',
      marker: 'Potassium',
      type: 'numeric',       // or 'genotype'
      value: 6.8,            // a string for genotype rows
      unit: 'mmol/L',
      refLow: 3.5,
      refHigh: 5.1,
      critLow: 2.8,
      critHigh: 6.2,
      expected: null,        // set for genotype rows, e.g. 'Wild-Type'
      status: 'Critical'     // 'Critical' | 'Abnormal' | 'Normal'
    }
  ]
}
```

Fields that don't apply to a row are `null`.

## Error codes

| Code | Meaning |
| --- | --- |
| `INVALID_INPUT` | A required input is missing or malformed. |
| `ISSUE_NOT_FOUND` | The issue doesn't exist, or the user can't see it. |
| `NO_ATTACHMENT` | The issue has no attachments. |
| `WRONG_FILE_TYPE` | There are attachments, but none is `.csv` or `.json`. |
| `EMPTY_FILE` | The newest lab file is blank or has no rows. |
| `PARSE_FAILED` | The file couldn't be parsed, or a row has an invalid `patientId` or `status`. |
| `CASE_TOO_LARGE` | The file is over 2 MB, or the parsed result is over the 240 KiB storage limit. |
| `NOT_PARSED` | The issue has no saved case yet. |
| `NO_CRITICAL_RESULTS` | The saved case has no Critical markers. |
| `UNSAFE_REASON` | The escalation reason repeats a patient ID, sample ID or lab value. |
| `JIRA_ERROR` | Jira returned an unexpected error. |
| `INTERNAL_ERROR` | Anything else. Details are in `forge logs`. |

If the user hasn't yet allowed the app to access Jira on their behalf, Forge shows its own consent prompt.

## Storage keys

For other backend code, such as the Rovo actions:

| Key | Value |
| --- | --- |
| `case:<issueKey>` | a case |
| `patient:<patientId>` | array of issue keys |
| `audit:<issueKey>:<timestamp>:<random>` | one audit entry |

Patient names are never stored: only the row fields shown above are kept, and attachment filenames are discarded.
