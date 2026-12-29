# Security Specification — PS4 Vault

## 1. Data Invariants
1. Every document under `/users/{userId}/games/{gameId}` and `/users/{userId}/drives/{driveId}` belongs exclusively to `userId` (`request.auth.uid`).
2. `ownerId` MUST equal both `request.auth.uid` and the path wildcard `userId` on create, and MUST remain immutable on update.
3. Unauthenticated users or users with `email_verified != true` cannot read or write any document in Firestore.
4. All document IDs (`userId`, `gameId`, `driveId`) MUST satisfy `isValidId(id)` (`^[a-zA-Z0-9_\-]+$`, max 128 chars).
5. All string fields enforce explicit `size()` limits matching `firebase-blueprint.json`, preventing Denial-of-Wallet storage abuse.
6. All enum fields (`contentType`, `playStatus`) allow only explicitly enumerated German labels.
7. `createdAt` and `updatedAt` timestamps MUST equal `request.time` on creation, and `createdAt` is immutable on update while `updatedAt` MUST equal `request.time`.
8. Shadow fields are blocked on create (`hasAll` + `hasOnly`) and on update (`affectedKeys().hasOnly(...)`).
9. `fileSizeBytes` and `totalBytes` must be non-negative bounded numbers; `ratingScore` must be between `0` and `100`.

## 2. The "Dirty Dozen" Attack Payloads
1. **Cross-User Read**: User B reads `/users/userA/games/game1` -> `PERMISSION_DENIED`.
2. **Owner Spoofing**: User A creates `/users/userA/games/game1` with `ownerId: "userB"` -> `PERMISSION_DENIED`.
3. **Unverified Email Write**: User with `email_verified: false` creates a game record -> `PERMISSION_DENIED`.
4. **Shadow Field Injection (Create)**: Create payload contains unexpected `"isAdmin": true` -> `PERMISSION_DENIED`.
5. **Shadow Field Injection (Update)**: Update payload modifies `"ownerId"` or injects `"verified": true` -> `PERMISSION_DENIED`.
6. **ID Poisoning**: Creating a doc with a 200-char or invalid-character `gameId` -> `PERMISSION_DENIED`.
7. **Timestamp Forgery (Create)**: Create payload passes a client-forged `createdAt` instead of `request.time` -> `PERMISSION_DENIED`.
8. **Immortal Timestamp Tampering (Update)**: Update payload changes `createdAt` -> `PERMISSION_DENIED`.
9. **Oversized Description Attack**: `description` exceeds 2000 chars -> `PERMISSION_DENIED`.
10. **Invalid Enum Status**: `playStatus: "HACKED"` -> `PERMISSION_DENIED`.
11. **Negative File Size / Out-of-Range Score**: `fileSizeBytes: -50` or `ratingScore: 999` -> `PERMISSION_DENIED`.
12. **Blanket List Scraping**: User B queries `collection('users/userA/games')` -> `PERMISSION_DENIED`.
