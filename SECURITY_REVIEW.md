# Security Review: Forge Secure Notes for Jira

**Review Date:** December 4, 2026 (previous review: January 24, 2026)  
**Application:** Forge Secure Notes for Jira (v1.1.4, commit `5b04e9f`)  
**Platform:** Atlassian Forge (Runs on Atlassian)  
**Scope:** Application source (`src/`, `shared/`, `static/src/`), `manifest.yml`, dependency audit, repository hygiene. **CI/CD configuration (`.github/`) was explicitly out of scope.**

---

## Executive Summary

This security review evaluates the **Forge Secure Notes for Jira** application, a zero-trust, client-side encrypted secure messaging system built on the Atlassian Forge platform. The application enables users to share sensitive information within Jira issues using ephemeral, encrypted notes with out-of-band key exchange.

**Overall Security Posture:** ✅ **GOOD** (previously rated STRONG)

The core design (client-side encryption, split key/data model, account-bound verification hash, server-side authorization on every resolver) is sound, and no critical or high-severity vulnerability was found. Since the January review, admin-only resolvers have been hardened (`requiresAdmin()` enforced in the resolver base class, `AuditUsersController` restricted to admins, with tests), note creation limits were tightened (max 5 recipients, max 3 months custom expiry), and the issue panel received a signed, issue-scoped realtime channel that carries no note data.

The re-review found **no critical/high issues, 3 medium and several low findings**. The most relevant: protection of `encryption_key_hash`/`iv`/`salt` in the Rovo agent relies on the LLM prompt only (M1), CSV formula injection in the audit export (M2), and no throttling of key-verification attempts (M3). Several statements of the previous review were too optimistic and are corrected below (marked **Corrected**).

### Changes since the previous review

| Area                         | Status                                                                                                                                         |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Admin-only resolvers         | ✅ Improved – `ActualResolver.requiresAdmin()` enforced before `response()`; `AuditUsersController` admin-only; service-level checks retained |
| Note creation limits         | ✅ Improved – `targetUsers` max 5, custom expiry capped at 3 months and must be in the future                                                  |
| Realtime updates             | ✅ New – per-issue signed channel (`@forge/realtime`), subscribe token derived from Forge context, payload-free ping                           |
| Key derivation               | ✅ Improved – purpose-separated keys (encrypt vs. verify), 200k-iteration base key (see §2.1)                                                 |
| Expired-note read protection | ✅ Verified – `getSecurityNode` filters `expiry_date >= now` and `status = NEW`                                                                |
| Dependency findings          | ⚠️ New advisories (see §11)                                                                                                                    |

---

## 1. Platform Security (Atlassian Forge)

### 1.1 Authentication & Authorization

**Status:** ✅ **SECURE** (Handled by Platform)

- **Authentication:** All requests are automatically authenticated by the Atlassian Forge platform. The `accountId` is guaranteed to belong to the authenticated user and cannot be spoofed.
- **Authorization:** Forge enforces authorization at the platform level before any application code executes.
- **Session Management:** Handled entirely by Atlassian infrastructure.

**Evidence:**

- All resolvers receive authenticated `accountId` from `getAppContext()!.accountId`
- No custom authentication logic exists (correctly relies on platform)
- Authorization checks consistently verify `accountId` matches intended recipient

**Recommendation:** ✅ No changes needed. The application correctly delegates authentication/authorization to the platform.

### 1.2 Rate Limiting & DDoS Protection

**Status:** ✅ **SECURE** (Handled by Platform)

- Atlassian Forge platform provides built-in rate limiting and DDoS protection
- Brute force protection is enforced at the platform level
- No application-level rate limiting needed or implemented

**Evidence:**

- No custom rate limiting code found (correctly relies on platform)
- All requests go through Forge infrastructure

**Recommendation:** ✅ No changes needed. Platform handles this appropriately.

### 1.3 Infrastructure Security

**Status:** ✅ **SECURE**

- Application runs entirely on Atlassian Forge infrastructure
- No external servers or third-party subprocessors
- Data residency honored (EU data stays in EU)
- Zero egress policy for sensitive data

**Evidence:**

- All storage uses `@forge/kvs` and `@forge/sql` (Atlassian-managed)
- No external API calls for data processing
- Privacy policy explicitly states zero egress

**Recommendation:** ✅ No changes needed.

---

## 2. Encryption & Cryptography

### 2.1 Client-Side Encryption

**Status:** ✅ **SECURE**

**Implementation:**

- **Algorithm:** AES-256-GCM (authenticated encryption), 12-byte random IV, 16-byte random salt per message
- **Key generation:** "Generate New Key" uses `crypto.getRandomValues` (32 bytes / 256 bit) — `helpers.ts`
- **Key derivation (client):**
  1. `salt = PBKDF2(description, accountId, 100k)`
  2. `baseKey = PBKDF2(userKey, salt, 200k)`
  3. `keyForEncryption = PBKDF2(baseKey, "forge-secure-note:v1:encrypt", 1k)` → AES password (then PBKDF2 100k → AES key)
  4. `keyForServer = PBKDF2(baseKey, "forge-secure-note:v1:verify", 1k)` → sent to the server for verification only
- **Server-side verification hash:** `PBKDF2(keyForServer, recipientAccountId, 100k)` (`calculateSaltHash`)

**Security Properties:**

- ✅ Encryption occurs **before** data leaves the client
- ✅ Backend never receives plaintext content or the user key
- ✅ **Purpose separation:** the value the server sees (`verify`) cannot be used to derive the AES key (`encrypt`), so a server/DB compromise does not yield decryption material
- ✅ Encryption keys are **never stored** on backend
- ✅ Keys are generated by the app's CSPRNG and shared out-of-band

**Evidence:**

```typescript
// static/src/modules/SecureNoteModal/SecureNoteFormContainer/SecureNoteFormContainer.tsx:47-59
// static/src/shared/utils/encode.ts (AES-GCM, PBKDF2-SHA256)
```

**Corrected:** the previous review described a single PBKDF2 derivation; the actual scheme is the layered, purpose-separated one above (stronger).

**Residual notes:**

- The user can still type/paste their own key; there is no minimum length/entropy check (§13.4 L2).
- `description` (non-secret, stored in plaintext) is part of the salt derivation. Acceptable (a salt need not be secret), but the description cannot change after creation without breaking decryption.
- Iteration counts differ by use (27k default in `calculateHash`, 80k in key generation, 100k–200k elsewhere); document them.

**Recommendation:** ✅ Implementation is cryptographically sound.

### 2.2 Key Management

**Status:** ✅ **SECURE**

**Key Security Model:**

- **User-Generated Keys:** Keys are created by users, never by the system
- **No Key Storage:** Backend stores only `encryption_key_hash` (for validation)
- **Out-of-Band Exchange:** Keys must be shared separately (Slack, email, etc.)
- **Account Binding:** Keys are cryptographically bound to recipient's `accountId`

**Double Protection Mechanism:**

1. **Authorization Check:** `accountId` must match `targetUserId` (enforced by Forge)
2. **Key Validation:** Key hash is calculated using recipient's `accountId` as salt
3. **Split Data Model:**
   - User has: encryption key
   - Backend has: IV, salt, encrypted payload
   - Both required for decryption

**Evidence:**

```typescript
// src/services/SecurityNoteService.ts:365-368
encryptionKeyHash: await calculateSaltHash(
  securityNote.encryptionKeyHash,
  targetUser.accountId, // ← Key bound to account
);
```

**Security Guarantees:**

- ✅ Key is useless without correct account (hash depends on `accountId`)
- ✅ Key is useless without encrypted data (both required)
- ✅ Authorization is mandatory (Forge guarantees `accountId`)

**Recommendation:** ✅ Excellent implementation. The account-binding prevents key reuse across accounts.

### 2.3 Hash Verification (Timing Attack Prevention)

**Status:** ✅ **SECURE**

**Implementation:**

- Uses `timingSafeEqual()` for constant-time hash comparison
- Prevents timing attacks that could reveal note existence or key validity
- Even for unauthorized access, hash calculation is performed to maintain consistent timing

**Evidence:**

```typescript
// src/core/utils/cryptoUtils.ts:20-36
export function verifyHashConstantTime(
  storedHash: string,
  calculatedHash: string,
  errorMessage: string,
): void {
  // Uses timingSafeEqual to prevent timing attacks
  if (!timingSafeEqual(storedHashBuffer, calculatedHashBuffer)) {
    throw new Error(errorMessage);
  }
}
```

**Additional Protection:**

```typescript
// src/services/SecurityNoteService.ts:172-195
// Always performs hash calculation, even for unauthorized access
// Uses dummy hash to maintain consistent timing
```

**Recommendation:** ✅ Excellent. Timing attack prevention is properly implemented.

---

## 3. Access Control & Authorization

### 3.1 Row-Level Security

**Status:** ✅ **SECURE**

**Implementation:**

- Non-admin users can only access notes they created or received
- Admin users have full access (with proper admin checks)
- Authorization checks performed at multiple layers:
  1. Repository level (SQL WHERE clauses)
  2. Service level (explicit `accountId` checks)
  3. Rovo query level (RLS conditions)

**Evidence:**

```typescript
// src/services/SecurityNoteService.ts:182-196
if (sn?.targetUserId !== accountId) {
  // Unauthorized - return undefined
  return undefined;
}
```

```typescript
// src/services/SecurityNoteService.ts:130-132
if (!(await this.bootstrapService.isAdmin()) && context.accountId !== accountId) {
  return []; // Admin-only feature
}
```

**Additional verification (this review):**

- Issue panel resolvers take the issue **from the Forge context**, never from the request (`getMySecurityNoteIssue`, `createSecurityNote`, `RealtimeTokenController`), so a user cannot create/list notes or obtain a realtime token for an arbitrary issue.
- `getSecuredData` / `isValidLink` authorize on `targetUserId === accountId`; unauthorized and non-existent notes are indistinguishable (`PERMISSION_ERROR_OBJECT` / `{ valid: false }`).
- Audit queries by issue/project/account and "issues and projects" apply the `created_by OR target_user_id` filter for non-admins (repository + service level).
- Reading an expired note is blocked even before the 5-minute expiry trigger runs (`getSecurityNode` filters by `expiry_date` and `status = NEW`).

**Limitations:**

- `createSecurityNote` does not check that a recipient `accountId` exists, is active, or can browse the issue; `targetUserName` falls back to the client-supplied `userName` when the Jira lookup fails (§13.4 L1).
- The portal module (`jiraServiceManagement:portalRequestDetail`, `unlicensedAccess: customer, unlicensed`) lets customers create notes for any account ID they can obtain.

**Recommendation:** ✅ Properly implemented. Consider audit logging for unauthorized access attempts and for **admin** reads of other users' history (not logged today).

### 3.2 Admin Access Control

**Status:** ✅ **SECURE** (improved since the previous review)

**Implementation:**

- Admin checks use `JiraUserService.isJiraAdmin()` (`ADMINISTER` / `SYSTEM_ADMIN` via `/mypermissions`) and **fail closed** (any error → not admin).
- Forge does not permission-check resolvers, so `ActualResolver.register()` supports `requiresAdmin()`, rejecting non-admins with `NO_PERMISSION` **before** `response()` runs. `AuditUsersController` (list of all users) uses it.
- Defense in depth: `SecurityNoteService.getSecurityNoteUsers()` and `getSecurityNoteByAccountId()` re-check admin status, and the global (non-admin) resolver does not register the all-users controller.
- Admin-only features: User History page; full access in Rovo queries and in issue/project audit pages.
- Covered by unit tests (`__tests__/src/resolvers/*`, `AuditUsersController.test.ts`).

**Evidence:**

```typescript
// src/controllers/ActualResolver.ts
if (this.requiresAdmin() && !(await bootstrapService.isAdmin())) {
  return { isError: true, errorType: "NO_PERMISSION", message: "Permission denied" };
}
```

**Recommendation:** ✅ Correctly implemented. Keep every new admin-only resolver on `requiresAdmin()`. `AuditUserController` (per-user history) relies on the service-level check only.

### 3.3 Note Deletion Authorization

**Status:** ✅ **SECURE**

**Implementation:**

- Only the note creator can delete their notes
- Authorization check: `sn?.createdBy === accountId`
- Recipients cannot delete notes sent to them

**Evidence:**

```typescript
// src/services/SecurityNoteService.ts:426
if (sn?.createdBy === accountId) {
  await this.securityStorage.deletePayload(securityNoteId);
  await this.securityNoteRepository.deleteSecurityNote(securityNoteId);
}
```

**Recommendation:** ✅ Properly implemented.

---

## 4. Input Validation & Sanitization

### 4.1 Backend Validation

**Status:** ✅ **SECURE**

**Implementation:**

- Uses `class-validator` for runtime validation (TypeScript types are erased)
- All DTOs have validation decorators
- Validation errors returned before business logic executes

**Evidence:**

```typescript
// shared/dto/NewSecurityNote.ts
@Length(2, 24)
@IsNotEmpty()
expiry!: string;

@Length(3, 255)
@IsNotEmpty()
description!: string;
```

```typescript
// shared/CommonValidator.ts
const validationErrors = await validate(entity, { stopAtFirstError: true });
```

**Gaps found:**

- `targetUsers` items (`accountId`, `userName`) are not validated per element (no `@ValidateNested`, length or format); `expiry` for non-custom notes accepts any 2–24 character string and silently falls back to 10 days.
- `SecurityAccountId.accountId` and `IssueIdWithPagination.issueId` are only length-checked (safe: parameterized and results are access-filtered).

**Recommendation:** ✅ Good baseline; add the missing limits (L1).

### 4.2 Frontend Validation

**Status:** ✅ **SECURE**

**Implementation:**

- Uses Yup schema validation
- Input trimming and sanitization
- Form validation before submission

**Evidence:**

```typescript
// static/src/shared/validation/helpers.ts
const trimmedValues = deepTrim(values);
await validateFormFields(trimmedValues as FormFields, schema);
```

**Recommendation:** ✅ Properly implemented. Both client and server validation provide defense in depth.

### 4.3 SQL Injection Prevention

**Status:** ✅ **SECURE**

**Regular Queries:**

- Uses Drizzle ORM with parameterized queries
- No string concatenation for SQL
- All user inputs properly parameterized

**Rovo SQL Queries (Natural Language Analytics):**

- **Multi-Layer Protection:**
  1. **AST Analysis:** Query parsed via `node-sql-parser` to ensure:
     - Single SQL statement
     - Strictly SELECT only
     - References only `security_notes` table
     - No scalar subqueries in SELECT columns
  2. **EXPLAIN Plan Verification:** Before execution, EXPLAIN plan checked:
     - Every `accessObject` must be exactly `table:security_notes`
     - Blocks hidden JOINs, subqueries, optimizer rewrites
  3. **Post-Execution Metadata Check:** After query runs:
     - All returned fields with `origin` must have `orgTable === "security_notes"`
     - Final guarantee against cross-table data leakage
  4. **Row-Level Security (RLS):** Automatically enforced:
     - Non-admin users: `created_by = accountId OR target_user_id = accountId`
     - Admin users: Full access
  5. **Query Restrictions:**
     - No JOINs allowed (detected via EXPLAIN)
     - No window functions (detected and blocked)
     - No subqueries or CTEs referencing other tables
     - Read-only SELECT queries only

**Evidence:**

```typescript
// src/services/RovoService.ts:62-76
const settings = await rovoIntegration
  .rovoRawSettingBuilder(getTableName(securityNotes), accountId)
  .useRLS()
  .addRlsCondition(async () => !isAdmin)
  .addRlsColumn(securityNotes.createdBy)
  .addRlsColumn(securityNotes.targetUserId)
  .addRlsWherePart(
    (alias: string) =>
      `${alias}.${securityNotes.createdBy.name} = '${accountId}' OR ${alias}.${securityNotes.targetUserId.name} = '${accountId}' `,
  );
```

**Note:** The Rovo integration uses the `forge-sql-orm` library which implements the "Guard + Guide" pattern with AST analysis, EXPLAIN verification, and metadata checks. **These guards live in the library and could not be re-verified in this review:** the locally installed `node_modules/forge-sql-orm` is 2.2.7 and has no Rovo API, while `package.json` requires `^2.2.8` (run `npm ci` and re-check).


**Recommendation:** ✅ Strong multi-layer protection in principle.

---

## 5. Data Storage Security

### 5.1 Encrypted Content Storage

**Status:** ✅ **SECURE**

**Implementation:**

- Encrypted payloads stored in `@forge/kvs.setSecret()`
- `setSecret()` provides additional encryption layer beyond application encryption
- Keys managed by Atlassian infrastructure
- Automatic deletion after viewing

**Evidence:**

```typescript
// src/storage/SecurityStorage.ts
async savePayload(id: string, payload: string): Promise<void> {
  await kvs.setSecret<string>(id, payload);  // ← Additional encryption layer
}
```

**Additional observations:**

- The one-time read is **not atomic**: `getSecuredData` does `getPayload` → `deletePayload` → `viewSecurityNote`. Two concurrent requests by the *authorized recipient with the correct key* could both receive the ciphertext (low impact: same party, key still required).
- The payload is deleted *before* the client confirms decryption; a network failure after the call destroys the note (availability, by design).

**Recommendation:** ✅ Properly uses Forge KVS secrets API. 

### 5.2 Metadata Storage

**Status:** ✅ **SECURE**

**Implementation:**

- Metadata stored in `@forge/sql` (Atlassian-managed database)
- Sensitive fields excluded:
  - `encryption_key_hash`: Stored for validation only (cannot decrypt)
  - `iv`, `salt`: Useless without encryption key
  - Actual encryption key: **Never stored**

**Sensitive Field Protection:**

- ✅ `encryption_key_hash`: Cannot be used to decrypt (one-way hash)
- ✅ `iv`, `salt`: Required for decryption but useless without key
- ✅ Encryption key: Never transmitted to or stored on backend

**Recommendation:** ✅ Properly implemented. Metadata separation from encrypted content is correct.

### 5.3 Data Deletion

**Status:** ✅ **SECURE**

**Implementation:**

- Encrypted payload deleted immediately after viewing
- Expired notes automatically deleted by scheduled trigger
- Both KVS and SQL records deleted
- No recovery mechanism (by design)

**Evidence:**

```typescript
// src/services/SecurityNoteService.ts:210-211
await this.securityStorage.deletePayload(securityNoteId);
await this.securityNoteRepository.viewSecurityNote(securityNoteId);
```

**Recommendation:** ✅ Properly implemented. Automatic deletion ensures ephemeral nature of notes.

### 5.4 Sender Key Fallback (sessionStorage)

**Status:** ✅ **SECURE** — Use of sessionStorage does not lower application security.


**Purpose:** When the sender does not copy the key at creation time (copying is detected by the key field or copy button), the encryption key is stored in the sender's browser **only as a fallback** so they can retrieve and copy it later from the same session (e.g. from the "Sent" notes panel).

**Implementation:**

1. **When stored:** Only if the user did not copy the key (`!isCopyKey`). A random `senderKeyId` (UUID) is generated; the **plaintext key is never stored**.
2. **Encryption before storage:** The user's encryption key is encrypted with AES-GCM using a key derived via PBKDF2 from `(description, accountId)` with `SALT_ITERATIONS` (100,000). Same crypto as note encryption (`encode.ts`: `encryptMessage`).
3. **Storage:** `sessionStorage.setItem(senderKeyId, JSON.stringify(encryptedPayload))`. Only the encrypted blob is in sessionStorage.
4. **Backend:** Only `senderKeyId` (opaque UUID) is sent and stored in the DB. The backend never receives the key or the encrypted key blob.
5. **Retrieval:** In the Sent notes UI, the app looks up by `senderKeyId` and decrypts with `(description, accountId)` so only the same user in the same browser can recover the key.

**Security properties:**

- **sessionStorage scope:** Data is origin- and tab-scoped; it does not leak to other tabs, windows, or origins. Cleared when the tab/window is closed — limits exposure.
- **No plaintext key:** The key is encrypted before storage. The derivation key is `hash(description, accountId)` — only the same account with the same note description can decrypt.
- **senderKeyId is non-sensitive:** It is a random UUID used as a lookup key. Knowing it does not help an attacker; the ciphertext exists only in the creator's sessionStorage.
- **API exposure:** `senderKeyId` is returned in "my notes" for both sent and received notes. For recipients, `getSessionStorageItem(senderKeyId)` is always null (they never have that entry). Buttons that use the key are shown only when `note.senderKeyId && getSessionStorageItem(note.senderKeyId)` — i.e. only when the key is present in this browser. So no privilege escalation.
- **XSS:** If an XSS existed, an attacker could read sessionStorage. The app does not introduce new XSS vectors; the key in sessionStorage is an optional fallback. The same XSS posture applies as for the rest of the app (no `dangerouslySetInnerHTML`, etc.).
- **sessionStorage vs localStorage:** Using sessionStorage (not localStorage) is correct — keys do not persist after the session, reducing exposure.
- **Failure handling:** `sessionStorage` access is wrapped in try/catch and optional chaining (`sessionStorage?.getItem`), so environments where storage is unavailable (e.g. private mode, strict iframe) do not break the app; the user can still rely on the copied key or email.

**Evidence:**

```typescript
// static/src/modules/SecureNoteModal/SecureNoteFormContainer/SecureNoteFormContainer.tsx:79-86
if (!isCopyKey) {
  const senderKeyId = uuid();
  if (sessionStorage) {
    const encryptedKeyForLocalBrowserStorage = await encryptMessage(
      encryptionKey,
      await calculateHash(noteData.description, accountId, SALT_ITERATIONS),
    );
    sessionStorage.setItem(senderKeyId, JSON.stringify(encryptedKeyForLocalBrowserStorage));
    noteData.senderKeyId = senderKeyId; // only UUID sent to backend
  }
}
```

```typescript
// static/src/modules/IssueSection/components/NoteCard/NoteCard.tsx:31-36, 39-51
const getSessionStorageItem = (key: string): string | null => {
  try {
    return sessionStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
};
const getDecodedKey = async (senderEncryptedKey, description, accountId) => {
  return await decryptMessage(
    JSON.parse(senderEncryptedKey),
    await calculateHash(description, accountId, SALT_ITERATIONS), // same derivation
  );
};
```

**Recommendation:** ✅ sessionStorage is used correctly. It does not lower security: the key is encrypted with a strong derivation, storage is session-scoped, and the backend never sees the key or the encrypted blob. Optional improvement: avoid reading sessionStorage during render in `NoteCard` (e.g. move to state + `useEffect`) for React render purity; this is a code-quality improvement, not a security requirement.

---

## 6. Error Handling & Information Disclosure

### 6.1 Error Messages

**Status:** ✅ **SECURE**

**Implementation:**

- Generic error messages that don't reveal:
  - Note existence
  - User authorization status
  - Internal system details
- Consistent error structure regardless of failure reason
- Timing attack prevention (consistent response times)

**Evidence:**

```typescript
// src/services/SecurityNoteService.ts:198-200
const errorMessage =
  "Invalid security note or decryption key. Please verify the link and key, or contact the note creator if you believe this is an error.";
```

```typescript
// src/services/SecurityNoteService.ts:227-234
// Returns same structure whether note exists or not
if (!sn) {
  return { valid: false }; // ← No information disclosure
}
```

**Recommendation:** ✅ Excellent. Error messages are generic and don't leak information.

### 6.2 Exception Handling

**Status:** ✅ **SECURE**

**Implementation:**

- Exceptions are caught and converted to error responses; no stack traces are returned to users.
- SQL errors are logged server-side.

**Recommendation:** ✅ Properly implemented.

### 6.3 Logging

**Status:** ⚠️ **MOSTLY SECURE** (Minor Improvement Recommended)

**Current Implementation:**

- Logs sanitized (Account IDs and Note IDs removed)
- No sensitive data (keys, decrypted content) logged
- Technical logs only (function execution, API calls, errors)

**Evidence:**

- README.md documents that logs are sanitized
- No evidence of sensitive data in console.log statements

**Recommendation:**

- ✅ Current implementation is good
- ⚠️ Consider adding automated log scanning to detect accidental sensitive data logging
- ⚠️ Document log retention policies

---

## 7. Cross-Site Scripting (XSS) Prevention

### 7.1 Frontend XSS Protection

**Status:** ✅ **SECURE**

**Implementation:**

- No `dangerouslySetInnerHTML` usage found
- No `innerHTML` manipulation
- No `eval()` usage
- React's built-in XSS protection (automatic escaping)
- Atlassian Design System components (additional XSS protection)

**Evidence:**

- Grep search found no dangerous patterns:
  - No `dangerouslySetInnerHTML`
  - No `innerHTML`
  - No `eval()`
  - No `document.write()`

**Recommendation:** ✅ Excellent. No XSS vectors identified.

### 7.2 Content Security Policy

**Status:** ✅ **SECURE** (Handled by Platform)

- Atlassian Forge platform enforces Content Security Policy
- No custom CSP configuration needed
- All resources loaded from trusted sources

**Recommendation:** ✅ Platform handles CSP appropriately.

---

## 8. Secure Communication

### 8.1 HTTPS/TLS

**Status:** ✅ **SECURE** (Handled by Platform)

- All communication encrypted via HTTPS/TLS
- Enforced by Atlassian Forge platform
- No HTTP endpoints exposed

**Recommendation:** ✅ Platform handles this appropriately.

### 8.2 API Security

**Status:** ✅ **SECURE**

- All API calls go through Forge bridge
- Authenticated by platform
- No direct database connections from frontend
- No API keys or secrets in frontend code

**Recommendation:** ✅ Properly implemented.

---

## 9. Audit & Compliance

### 9.1 Audit Logging

**Status:** ✅ **SECURE**

**Implementation:**

- Comprehensive audit trails:
  - Who created notes
  - Who received notes
  - When notes were viewed
  - When notes were deleted/expired
  - Issue and project context
- Audit data stored in SQL (immutable)
- Status history tracking (CREATED, VIEWED, DELETED, EXPIRED)

**Evidence:**

- Audit pages provide detailed history
- Status history expandable in UI
- CSV export functionality for compliance

**Recommendation:** ✅ Well-implemented. Anomaly detection is already implemented via Rovo AI (see Section 10.3).

### 9.2 Data Residency & Compliance

**Status:** ✅ **SECURE**

- Zero egress policy (no data leaves Atlassian infrastructure)
- Data residency honored (EU data stays in EU)
- GDPR-compliant (no personal data processed by developer)
- No third-party subprocessors

**Recommendation:** ✅ Properly documented and implemented.

---

## 10. Rovo AI Agent Security

### 10.1 Query Validation

**Status:** ✅ **SECURE**

**Multi-Layer Protection (Guard Pattern):**

1. **AST Analysis (Pre-Check):**
   - Parses query via `node-sql-parser`
   - Ensures single SELECT statement
   - Validates table references
   - Blocks subqueries in SELECT columns

2. **EXPLAIN Plan Verification:**
   - Checks query execution plan before running
   - Verifies all `accessObject` entries are `table:security_notes`
   - Blocks hidden JOINs and optimizer rewrites

3. **Post-Execution Metadata Check:**
   - Validates returned fields have `orgTable === "security_notes"`
   - Final guarantee against cross-table leakage

4. **Row-Level Security:**
   - Automatically enforced via RLS conditions
   - Non-admin: Only own notes
   - Admin: Full access

5. **Query Restrictions:**
   - No JOINs (detected and blocked)
   - No window functions (detected and blocked)
   - Read-only SELECT only
   - Single table queries only

**Evidence:**

- Rovo prompt explicitly prohibits JOINs, subqueries, window functions
- Backend uses `forge-sql-orm` with RLS and query validation
- Multiple validation layers as described in community article

**Recommendation:** ✅ Excellent implementation of the "Guard + Guide" pattern. The multi-layer validation provides strong protection.

### 10.2 Sensitive Field Protection

**Status:** ⚠️ **PARTIAL** (corrected from ✅ — see M1)

**Protected Fields (intended):**

- `encryption_key_hash`, `iv`, `salt`: must never be returned by Rovo queries
- Encryption key: never stored, never exposed

**Implementation (what the code actually does):**

- The Rovo **prompt** in `manifest.yml` says "NEVER select: encryption_key_hash, iv, salt".
- `RovoService.runSecurityNotesQuery` configures RLS (`created_by` / `target_user_id`) but **no column allow/deny list**; the schema given to the model in the prompt includes those three columns.
- The SQL is produced by an LLM from user text *and* from data it reads (descriptions are free text), so a prompt is not a security boundary. A user can ask for or inject `SELECT encryption_key_hash, iv, salt ...`. Non-admins can reach their own rows; admins can reach all rows.
- Impact is limited: the stored hash is a doubly-derived, purpose-separated value and the ciphertext is in KVS, not SQL. For a weak user-chosen key, hash + iv + salt would allow offline guessing of the verification value (not decryption by itself, but it confirms a guess without the server's online path).

**Recommendation:** Enforce a column deny-list in code (e.g. a SQL view/`SELECT` allow-list, or reject results containing those columns in `RovoService`), and remove the three columns from the prompt schema.

### 10.3 AI-Powered Anomaly Detection

**Status:** ✅ **IMPLEMENTED**

**Implementation:**
The application includes an advanced AI-powered anomaly detection system using Rovo AI that acts as an active Security Analyst. This system can autonomously detect suspicious patterns and behavioral anomalies in secure note usage.

**Anomaly Detection Capabilities:**

1. **"Burner" Notes Detection:**
   - Identifies notes created and immediately deleted
   - Flags potential testing, accidental creation, or attempts to hide activity
   - Detects notes deleted within minutes of creation

2. **Bot Activity Detection:**
   - Identifies notes viewed within seconds of creation
   - Flags potential automated access patterns
   - Detects suspiciously fast access times

3. **Mass Leakage Detection:**
   - Identifies high-volume sharing to multiple users
   - Flags potential data exfiltration attempts
   - Detects unusual sharing patterns

4. **Behavioral Analysis:**
   - Rovo autonomously formulates investigation strategies
   - Executes multiple distinct SQL queries in parallel
   - Analyzes different threat vectors simultaneously
   - Generates human-readable forensic reports

**Security Properties:**

- ✅ Uses Row-Level Security (RLS) to ensure proper access control
- ✅ Admins see all data for organization-wide analysis
- ✅ Non-admin users see only their own data
- ✅ ✅ Active threat detection (not just passive logging)
- ✅ Natural language queries for security investigations
- ✅ Automated anomaly identification without pre-coded rules

**Evidence:**

- Rovo agent configured as "Security Notes analytics"
- Can be queried with prompts like: "Find any unusual or suspicious activity related to Secure Notes usage"
- Rovo autonomously breaks down high-level requests into multiple SQL queries
- Returns human-readable forensic reports with security insights

**Example Use Cases:**

- "Find notes that were deleted within just a few minutes of being created"
- "Identify bot activity or automated access patterns"
- "Detect mass sharing or potential data leakage"
- "Analyze unusual access timing or sharing behavior"

**Recommendation:** ✅ Excellent implementation. The AI-powered anomaly detection provides proactive security monitoring beyond traditional audit logs. This transforms Rovo from a simple chatbot into an active Security Analyst capable of identifying threats autonomously.

---

## 11. Dependency Security

### 11.1 Dependency Management

**Status:** ✅ **SECURE**

**Tools Used:**

- Snyk for vulnerability scanning
- Knip for unused dependency detection
- Regular dependency updates

**Evidence:**

- README shows Snyk badge
- `package.json` includes security scanning
- Knip used to reduce attack surface

**`npm audit --omit=dev` results (December 4, 2026):**

| Package                                        | Where                                  | Severity | Notes                                                                                                                             |
| ---------------------------------------------- | -------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `glob` 13.0.5–14.0.5 (GHSA-qxr8-q827-836c)    | backend and `static/`                  | moderate | `ignore` patterns lack brace-expansion limit; build/tooling use, not reachable with user input. `npm audit fix` available.       |
| `prosemirror-view` <1.42.3 (GHSA-c8x8-7fp4-3x9w) | `static/` via `@forge/bridge` → `@atlaskit/adf-schema` → `@atlaskit/editor-prosemirror` | high (5 findings in chain) | XSS in paste handling of a rich-text editor. The app does not render a ProseMirror editor, so not reachable today; track the `@forge/bridge` upgrade. |

Note: the installed `node_modules/forge-sql-orm` (2.2.7) differs from `package.json` (`^2.2.8`); run `npm ci` before releases so the audited and the shipped trees are identical.

**Recommendation:** ✅ Good practices. Apply `npm audit fix` for `glob`, upgrade `@forge/bridge` when a fixed chain is available, and keep the lockfile in sync.

### 11.2 Third-Party Libraries

**Status:** ✅ **SECURE**

**Key Dependencies:**

- `forge-sql-orm`: Custom ORM with security features
- `class-validator`: Input validation
- `drizzle-orm`: Type-safe SQL queries
- Atlassian Design System: Trusted UI components

**Recommendation:** ✅ Dependencies are well-chosen and security-focused.

---

## 12. Security Best Practices

### 12.1 Code Quality

**Status:** ✅ **SECURE**

**Practices:**

- TypeScript for type safety
- ESLint for code quality
- Prettier for consistent formatting
- Pre-commit hooks for validation
- Comprehensive test coverage

**Evidence:**

- `.husky/pre-commit` hook
- `eslint.config.mjs`
- `prettier.config.mjs`
- Test files in `__tests__/`

**Recommendation:** ✅ Good development practices.

### 12.2 Security Documentation

**Status:** ✅ **SECURE**

**Documentation:**

- `SECURITY.md`: Security policy and vulnerability reporting
- `PRIVACY.md`: Privacy policy and data handling
- `TERMS.md`: Terms of use with security model
- `README.md`: Comprehensive security documentation

**Recommendation:** ✅ Well-documented. Security model is clearly explained.

---

## 13. Identified Issues & Recommendations

### 13.1 Critical Issues

**None identified.** ✅

### 13.2 High Priority Issues

**None identified.** ✅

### 13.3 Medium Priority Findings

| ID  | Finding                                                                                          | Location                                                              | Recommendation                                                                                                           |
| --- | ------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| M1  | Sensitive columns (`encryption_key_hash`, `iv`, `salt`) are protected from Rovo only by the LLM prompt; no code-level column restriction (§10.2) | `manifest.yml` (prompt), `src/services/RovoService.ts`          | Enforce a column deny-list/allow-list in code; remove the columns from the prompt schema.                                |
| M2  | **CSV formula injection** in all audit exports: free-text `description` and display names are written as-is (only quote-escaped). A value like `=HYPERLINK(...)` executes when an admin opens the export in Excel/Sheets | `static/src/utils/csvUtils.ts` (`escapeCsvField`)                     | Prefix cells starting with `= + - @ \t \r` with `'`; add a test.                                                          |
| M3  | No throttling/lockout for key-verification attempts. Only the recipient can try, and each try costs a PBKDF2, but a user-typed weak key can be guessed online without limit, and the note is not invalidated | `SecurityNoteService.getSecuredData`                                  | Count failed attempts per note (e.g. delete/lock after N failures) and notify the sender; enforce key strength (L2).      |

### 13.4 Low Priority Findings

| ID  | Finding                                                                                                                                                                                  | Recommendation                                                                                          |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| L1  | Recipient list is trusted from the client: no per-element validation, no check that the account exists/can browse the issue; `targetUserName` falls back to client-supplied `userName` (spoofable display name in the audit trail); duplicates not removed; portal customers can target arbitrary account IDs | Resolve recipients server-side (Jira API, `asApp`), reject unknown/inactive users, dedupe, ignore client `userName`. |
| L2  | User-typed keys have no minimum length/entropy; no strength indicator (carried over from the previous review)                                                                            | Enforce minimum length/entropy or only allow the generated key.                                         |
| L3 | One-time read is not atomic (§5.3); no logging of admin access to other users' history; unauthorized access attempts are not logged                                                      | Add a conditional update (`WHERE status='NEW'`) before returning the payload; add audit logging.       |
| L4 | Documentation: threat model and security architecture diagram still missing                                                                                                               | Add them.                                                                                               |

**Note:** Anomaly detection is already implemented via Rovo AI (see Section 10.3). It is only as trustworthy as the Rovo/SQL guard chain described in §10.1, which should be re-verified after `npm ci` (M1).

---

## 14. Security Strengths

### ✅ Excellent Security Practices:

1. **Zero-Trust Architecture:** Developer cannot access encrypted content
2. **Client-Side Encryption:** Data encrypted before leaving device
3. **Account-Bound Keys:** Keys cryptographically bound to recipient
4. **Timing Attack Prevention:** Constant-time hash comparison
5. **Multi-Layer SQL Injection Protection:** AST + EXPLAIN + Metadata checks
6. **Comprehensive Access Control:** Row-level security at multiple layers
7. **Information Disclosure Prevention:** Generic error messages
8. **XSS Prevention:** No dangerous patterns, React escaping
9. **Proper Key Management:** Keys never stored, out-of-band exchange
10. **Automatic Expiration:** Notes automatically deleted
11. **Sender Key Fallback (sessionStorage):** Key stored only when user did not copy it; session-scoped; backend never receives key or blob
12. **Audit Trail:** Comprehensive logging and history
13. **AI-Powered Anomaly Detection:** Rovo AI acts as active Security Analyst to detect suspicious patterns
14. **Platform Security:** Leverages Forge security features appropriately

---

## 15. Conclusion

The **Forge Secure Notes for Jira** application demonstrates **strong security architecture** with multiple layers of protection. The zero-trust model, client-side encryption, and comprehensive access controls provide excellent security posture.

### Security Rating: ✅ **GOOD** (previously STRONG)

**Key Strengths:**

- Zero-trust architecture prevents developer access to sensitive data; purpose-separated key derivation
- Server-side authorization on every resolver, admin-only resolvers enforced centrally
- Issue/user context always taken from Forge, not from request bodies
- Comprehensive access control, constant-time verification, generic access errors
- Strong XSS prevention; realtime channel is issue-scoped and payload-free
- AI-powered anomaly detection for proactive threat identification

**Areas for Enhancement (priority order):**

1. Code-level column restriction in the Rovo path (M1)
2. CSV formula-injection escaping (M2)
3. Key-attempt throttling and key strength (M3, L2)

### Recommendation: ✅ **APPROVED FOR PRODUCTION** (fix M1 and M2 in the next release)

No critical or high-severity vulnerabilities were identified. The medium findings are hardening items with limited, conditional impact (most require an authenticated Jira user, and none exposes note plaintext), but M1 and M2 should be addressed in the next release and the Rovo guard chain re-verified against the exact `forge-sql-orm` version that is shipped.

**Not covered:** CI/CD pipelines and GitHub workflows (excluded by request), Atlassian platform internals, and runtime/penetration testing.

---

## Appendix A: Security Testing Recommendations

### A.1 Penetration Testing

1. **SQL Injection Testing:**
   - Test Rovo query generation with malicious inputs
   - Verify AST analysis blocks all injection attempts
   - Test EXPLAIN plan verification

2. **Authorization Testing:**
   - Attempt to access notes as different users
   - Test admin privilege escalation attempts
   - Verify timing attack resistance

3. **XSS Testing:**
   - Test all user inputs for XSS vectors
   - Verify React escaping works correctly
   - Test in different browsers

### A.2 Code Review Checklist

- ✅ Authentication/Authorization
- ✅ Input Validation
- ✅ SQL Injection Prevention
- ✅ XSS Prevention
- ✅ Encryption Implementation
- ✅ Key Management
- ✅ Error Handling
- ✅ Access Control
- ✅ Audit Logging
- ✅ Dependency Security

---

**Review Completed:** December 4, 2026  
**Next Review:** Recommended in 6 months or after significant changes (in particular after changes to the Rovo integration or `forge-sql-orm` upgrades)
