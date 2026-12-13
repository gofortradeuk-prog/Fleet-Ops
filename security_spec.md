# FleetOps Security Specification (Phase 1)

## 1. Data Invariants
1. **Invite-Only Gate**: No user can access or query `users`, `clients`, `vendors`, `notifications`, or `auditLogs` unless their verified Google email exists in `/users/{email}` with `status == 'active'` and `isDeleted == false`.
2. **Atomic Bootstrap**: First-run `SUPER_ADMIN` self-creation is strictly gated on `!exists(/settings/bootstrap)` and requires `existsAfter(/settings/bootstrap)` in the exact same batched write.
3. **Immutable Identity**: `users.email`, `users.createdAt`, and `users.createdBy` cannot be altered after creation. Pre-created invites always start with `uid == null` and link `uid == request.auth.uid` only once on first login.
4. **Organisation Hierarchy Scoping**:
   - `VENDOR_ADMIN` can read/create/edit only `VENDOR_STAFF` in their own `orgId` and `SUB_VENDOR_ADMIN`/`SUB_VENDOR_STAFF` whose `parentVendorId == caller.orgId`.
   - `SUB_VENDOR_ADMIN` can read/create/edit only `SUB_VENDOR_STAFF` in their own `orgId`.
   - Neither Vendor Admins nor Sub-vendor Admins can escalate roles to `SUPER_ADMIN`, `ADMIN`, or platform/client roles.
5. **Immutable Audit Trail**: `auditLogs` are append-only; updates and deletes are unconditionally denied.

## 2. Dirty Dozen Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Unverified Email Spoof**: Request with `email_verified: false` attempting `get` or `create` on `/users/admin@gmail.com`.
2. **Self-Invite Privilege Escalation**: Non-admin user creating `/users/attacker@gmail.com` with `role: "SUPER_ADMIN"` after `/settings/bootstrap` already exists.
3. **Ghost Field Shadow Update**: Admin updating `/users/target@gmail.com` with an unexpected key `isVerifiedOwner: true` (blocked by `hasOnly`).
4. **UID Hijack on Update**: Admin or peer attempting to change `uid` to another user's UID on an existing active user.
5. **Cross-Vendor User Scraping**: `VENDOR_ADMIN` of `vnd_1` issuing an unscoped `list` query on `/users` or reading `/users/staff@vnd2.com` (`orgId: "vnd_2"`).
6. **Vendor Creating Platform Admin**: `VENDOR_ADMIN` creating `/users/rogue@gmail.com` with `role: "ADMIN"` or `orgType: "platform"`.
7. **Sub-Vendor Creating Sibling Sub-Vendor Staff**: `SUB_VENDOR_ADMIN` of `sub_1` creating a user with `orgId: "sub_2"`.
8. **Self-Permission Escalation**: `VENDOR_STAFF` updating their own `/users/{email}` document to set `permissions.billing.approve = true`.
9. **Resource Poisoning via Oversized ID**: Creating `/users/` with a 500-char document ID or invalid characters.
10. **Client-Spoofed Timestamp**: Creating `/users/new@gmail.com` with a backdated `createdAt` instead of `request.time`.
11. **Bootstrap Replay Attack**: Attempting to delete or overwrite `/settings/bootstrap` after initialization.
12. **Audit Log Tampering**: Any user (including `SUPER_ADMIN`) attempting `update` or `delete` on `/auditLogs/{logId}`.
