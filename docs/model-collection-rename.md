# Requirements source and test form draft rename

The model names now distinguish uploaded requirements from editable test forms.

| Previous model | Current model | MongoDB collection rename |
| --- | --- | --- |
| `CustomerDocument` | `CustomerRequirementsSource` | `customerdocuments` → `customer_requirements_sources` |
| `Form` | `TestFormDraft` | `forms` → `test_form_drafts` |

API routes and stored fields, including `sourceDocumentId` and `formId`, stay the
same. The same-database rename preserves record IDs, links, and indexes.

## Migrate an existing database

Stop the backend and confirm that `MONGODB_URI` points to the intended
database. From `server/`, preview the changes, then apply them:

```powershell
npm run migrate:collection-names
npm run migrate:collection-names -- --apply
```

The migration refuses to overwrite an existing target. Once it succeeds,
start the updated backend and verify an existing source, draft, and chat.
Fresh databases can start directly with the new collection names. The local
`testflow` database has already been migrated.
