# QR Forge Firestore Security Specification

## 1. Data Invariants
1. Every document in `/hosted_files/{fileId}` must belong to the authenticated, email-verified creator (`userId == request.auth.uid`), with `fileId` matching `^[a-zA-Z0-9_\-]+$` (<= 128 chars).
2. Private files (`visibility == 'private'`) are readable (`get`) only by their owner; `list` queries are strictly constrained to `resource.data.userId == request.auth.uid`.
3. `createdAt` and `userId` are immutable once created; timestamps (`createdAt` on create, `updatedAt` on update) must equal `request.time`.
4. All strings enforce explicit `.size()` bounds; `fileSize` is bounded to `1..52428800` bytes; `mimeType` and `fileExtension` are strictly allowlisted.
5. Analytics events in `/hosted_file_events/{eventId}` must reference an existing `/hosted_files/{fileId}` document and cannot be updated or deleted by clients.

## 2. Dirty Dozen Adversarial Payloads (All Must Fail with PERMISSION_DENIED)
1. **Identity Spoofing on Create**: Creating `/hosted_files/doc1` with `userId: "other-uid"`.
2. **Unverified Email Write**: Creating `/hosted_files/doc1` with `request.auth.token.email_verified == false`.
3. **Shadow / Ghost Field Injection**: Creating `/hosted_files/doc1` with an extra key `isAdmin: true`.
4. **Path ID Poisoning**: Creating `/hosted_files/bad.id$123` violating `^[a-zA-Z0-9_\-]+$`.
5. **Oversized String / DoW Attack**: Creating `/hosted_files/doc1` with a 5000-character `title`.
6. **Unsupported MIME Type**: Creating `/hosted_files/doc1` with `mimeType: "application/x-msdownload"`.
7. **Timestamp Forgery on Create**: Creating `/hosted_files/doc1` with a backdated `createdAt` instead of `request.time`.
8. **Ownership Hijack on Update**: Updating `userId` to another UID.
9. **Immutable Timestamp Tampering on Update**: Modifying `createdAt` during an update.
10. **Unauthorized Private Read**: Reading `/hosted_files/private1` (`visibility: "private"`) as a different user.
11. **Blanket List Scraping**: Running `getDocs(collection(db, "hosted_files"))` without `where("userId", "==", auth.uid)`.
12. **Orphaned Analytics Event**: Creating `/hosted_file_events/ev1` pointing to a non-existent `fileId`.
