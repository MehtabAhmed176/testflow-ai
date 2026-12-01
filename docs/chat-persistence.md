# Form chat persistence

Opening a saved form at `/forms/:formId` restores its most recently updated
conversation. The next message continues that conversation. Previous form
proposals are available for read-only review. To apply a change from an earlier
proposal, request a fresh proposal against the current draft.

If history fails to load, use **Reload chat**. If Gemini fails to produce a
valid reply, the assistant shows **“Gemini couldn’t reply. Please try again.”**
The original message stays visible and can be retried.

## API

### Read the latest conversation

`GET /api/forms/:formId/chat` returns `200` with the conversation UUID and its
messages in display order:

```json
{
  "conversationId": "ac3c014b-8d49-48f2-9fa9-9eae1ded5007",
  "messages": [
    {
      "id": "0",
      "role": "user",
      "text": "What does this form collect?",
      "createdAt": "2026-11-27T10:00:00.000Z"
    },
    {
      "id": "1",
      "role": "assistant",
      "text": "It collects the sample ID.",
      "proposedForm": null,
      "createdAt": "2026-11-27T10:00:00.000Z"
    }
  ]
}
```

A saved form with no chat history returns `200` with a JSON body of `null`.
An invalid form ID returns `400`, and a missing form returns `404`.

### Send a message

`POST /api/forms/:formId/chat` accepts a JSON body with these fields:

| Field | Description |
| --- | --- |
| `message` | Required nonempty user message. |
| `currentForm` | Required editable form with `title`, `description`, and `fields`. Include any unsaved edits. |
| `conversationId` | Optional UUID. Omit it to start a conversation, or pass it to continue one. |
| `selectedFieldId` | Optional ID of a field in `currentForm`. |

After saving the complete turn, the endpoint returns `200` with
`{ conversationId, result: { reply, proposedForm } }`. The proposal is either an
editable form or `null`. Chat proposals require explicit review and application.

| Status | Meaning |
| --- | --- |
| `400` | Invalid form ID, request body, or selected field. |
| `404` | The form, its linked source document, or the supplied conversation could not be found. A UUID belonging to another form also returns `404`. |
| `409` | A reply is already being generated for this conversation or the history changed while the reply was being generated. Reload chat before retrying. |
| `422` | The linked source document has no readable extracted text. |
| `502` or `503` | The provider could not return a valid reply or was unavailable or misconfigured. |

## Storage and recovery

MongoDB stores each conversation in one document linked to its form. After the
assistant reply and any proposed form pass validation, the server writes the
user and assistant messages together in one atomic operation. For an existing
conversation, the write checks that no messages were appended while the reply
was being generated. A failed generation or write leaves no partial turn.

Saved history survives a backend restart. Conversations held only in memory
before persistence was introduced have no stored history to restore.

## Verification

From `server`, with local MongoDB listening on port `27017`:

```powershell
$env:AI_PROVIDER = "claude"
node --import tsx --test tests/formChat.test.mjs tests/gemini.test.mjs
```

The backend tests use temporary MongoDB databases and mocked AI responses.
They check history loading, concurrent writes, and failed Gemini replies.

From `client`:

```powershell
node --test tests/formChat.test.mjs
```
