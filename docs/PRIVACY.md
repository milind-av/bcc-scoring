# Privacy and data flow

This document describes the implementation, not a claim that a hosted deployment has undergone an independent security audit. The app owner controls deployment, membership, published links, backups and provider account access.

## What is stored

| Data | Purpose | Access |
| --- | --- | --- |
| Player name, cricket role, stats | Rosters, scoring and ratings | Club members; names/stats on shared matches |
| Optional player phone | Club admin contact record | Owner/admin only |
| Match ground, manually entered address, pitch | Match information and directions | Club members and that match’s public link holders |
| Approved Google email and verified Google subject | Club membership and role authorization | Owner and the signed-in account |
| Access-key hash | Verify an individual key | Backend only |
| Session hash, member ID, expiry | Google sign-in session authorization | Backend only |
| Random device code, which key or member sign-in it used, first and last visit time | Device counts per key and "on now" for the owner | Owner (counts only) |
| Cached club state | Offline scoring/viewing | Protected files on that device |

The web app makes the device code itself (random, stored in the browser); it holds nothing about the device or person. The server keeps no IP addresses. Revoking a key, removing a member or deleting a member account deletes their device records.

No device location, contacts, Gmail contents, advertising ID or analytics event stream is collected by app code. The Google SDK handles Google sign-in and its own platform interactions; provider privacy terms still apply. No Google access/refresh/ID token is stored in the club database. The local Google SDK may maintain its own signed-in credential state; app sign-out clears it through the SDK.

## Public score links

A cryptographically random token is required to fetch a match. The backend constructs an explicit public projection rather than returning the club database. Phone numbers, member emails, private metadata, administrative keys/hashes, Google subjects and the match’s share token are excluded from the response. Public MVP explanations use player names and cricket facts only.

Anyone holding a link can view and forward that match’s names, ground and stats. Public links are unlisted, not a replacement for authenticated access to sensitive content. Pages request `noindex`, `nofollow`, `noarchive` and `no-referrer`; those directives reduce exposure but cannot stop screenshots, forwarding, indexing by a non-compliant crawler or provider/network logs. HTTPS protects data in transit. Tokens appear in the public link URL and can appear in a viewer’s browser history or hosting-provider request logs.

The owner/admin can revoke a public link using the lock/shield control on a match, creating a new token after sync. Old links stop fetching future data. Information already viewed or copied cannot be recalled.

## Administrative access

The D1 database is bound privately to the Worker. The app has no SQL connection credential, provider API token, or owner secret embedded in source. The API authenticates every administrative request. Google identities must have a valid Google signature, intended audience, issuer, expiry and verified authoritative email; being signed into an unapproved Google account grants no club access.

Members’ roles are resolved server-side on each request. Scorers cannot change roster/private-contact data or match setup; player roles cannot write. Google members can only be listed/managed by the owner. Key creation/revocation is owner-only. Keys/sessions use random tokens, SHA-256 server hashes and iOS Keychain storage. A public page cannot invoke owner setup helpers in the Sheets backend.

The server deliberately does not enable cross-origin browser administrative APIs. The Worker sends HSTS, no-store, no-referrer, no-sniff and no-index headers; its HTML has a restrictive Content Security Policy. There are no app-generated request/body logs. Cloudflare/Google infrastructure can retain operational logs under their policies; do not enable body/token logging during troubleshooting.

## Device and offline behavior

Local club JSON and backups created by the app use iOS file protection until first device unlock. This enables background access after unlock; it is not application-level end-to-end encryption. Keychain credentials use a device-only accessibility class. Cached private data remains available offline to the role that last downloaded it. Server revocation stops future server operations, but cannot erase previously downloaded information from an offline device. Use device passcodes and revoke lost-device keys/sessions.

Disconnect/sign-out clears the active local club cache and credentials. If offline, local sign-out still succeeds; an unreachable server session remains until expiry or owner revocation. Conflict reload archives the pending local copy before replacement, so a correction is recoverable. Admin exports include phone numbers and must be kept private. Do not commit or upload them to GitHub Pages. These archives and exported files are not automatically purged in this version.

## Removal and retention

An admin can clear a phone through Edit Player, or remove a player’s personal details through their profile. The current name becomes an anonymous label and the phone is cleared while historical scores remain. Google members can delete their own membership; the owner can remove members and revoke their sessions. Login membership and historical player profiles are separate records.

Current data is removed immediately after a successful sync. The backend retains a previous snapshot generation for recovery; it is replaced on a later successful write. Local archives/exports, administrative backups and provider Time Travel/Sheets version history may retain earlier copies. Deleting the live record does not promise immediate erasure from these systems. The app owner must manage those retention periods and backup deletion. The `OWNER_EMAIL` deployment secret persists until changed/removed in Cloudflare.

## Hosting and secrets

Use a private source repository if the club prefers. Even a private repository must not contain real keys, OAuth secrets, database dumps or club exports. `.gitignore` covers known local credential and database paths. OAuth client IDs and D1 database IDs are public identifiers; OAuth client secrets, API tokens and raw access/session keys are secrets. Configure server values through provider secret stores. Keep the Google Sheet private when using the alternative backend.

Free providers have quotas. Remaining on their Free plans avoids intentionally enabling paid usage, but quota exhaustion can affect availability. The privacy model does not depend on purchasing a higher storage tier.
