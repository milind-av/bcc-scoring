# Privacy and data flow

This document describes how Crease handles personal data. It describes the implementation; it is not a claim that a hosted deployment has had an independent security audit.

## Who controls what

Crease hosts many clubs in one database. There are three levels of access:

- **The app owner** runs the service (the `OWNER_EMAIL` account). In the app they see a list of clubs: each club's name, address, owners' emails, number of members and keys, data size, number of saves, last use and start date. They can suspend a club, delete a club, set a club's owners and set up a club for someone else. They cannot open a club's players, phone numbers or scores. They also cannot make themselves an owner of a club; a club's own owners have to invite them.
- **A club's owners** decide what is recorded about their players and who can open the club. They manage the club's Google members, access keys, name and deletion. One person can own several clubs.
- **A club's admins, scorers and players** use the club with the role they were given: in that club only.

Whoever administers the Cloudflare account that hosts Crease can read the database directly, outside the app. The app owner is that person. That access should be used only for operating the service: fixing faults, restoring backups and responding to deletion requests.

## What is stored

| Data | Purpose | Who can see it |
| --- | --- | --- |
| Club name, short name, address, start date, who started it | Identify the club; score links | The club's members; the app owner |
| Player name, cricket role, stats | Rosters, scoring and ratings | The club's members; names and stats on shared matches |
| Ratings, career stats, impact and awards, worked out from the club's matches | Player profiles, rankings and match analysis | The club's members; the squads' ratings and a finished match's analysis on shared matches |
| Optional player phone | Contact record | The club's owners and admins only |
| Match ground, address you enter, pitch | Match information and directions | The club's members and that match's public link holders |
| Google account: verified Google subject and email | Sign-in | That person; the email also appears to owners of clubs they are invited to |
| Club membership: email, role, disabled flag | Who can open which club, with which role | The club's owners; owners' emails also to the app owner |
| Access-key hash, label, role | Check a key; it opens one club | Hash: server only. Label and role: the club's owners |
| Session hash, account, expiry | Google sign-in sessions | Server only |
| Random device code, which key or member it used, first and last visit | Device counts and "on now" | The club's owners (counts only) |
| Which device is scoring a live match: its random code, which key or member it used, when it started and its last ball | One device scores a match at a time | The club's members see only "another device" or "your other device" and when the last ball was; never the code |
| Notification subscription (browser push address and keys) and chosen kinds | Live-score notifications | Server only |
| Cached club data and sign-in in the browser | Offline scoring and viewing | That browser |

Anyone with a verified Gmail or Google Workspace account can sign in. Signing in creates an account record (Google subject and email) even if the person never joins or starts a club; deleting the account removes it. Emails are stored in lower case, so an invitation always matches the same address.

The web app makes the device code itself: it is random, stored in the browser, and holds nothing about the device or person. The server keeps no IP addresses. No location, contacts, Gmail contents, advertising ID or analytics stream is collected by app code. No Google access, refresh or ID token is stored. The Google sign-in script manages its own state in the browser; signing out clears it.

## Keeping clubs apart

Every request is for exactly one club, and the server works out the caller's role in that club on each request:

- An access key opens only the club it was made for, whatever club a request names.
- A Google session belongs to a person. It opens a club only if that club has an active membership for them.
- An invitation is an email address. The first Google account that signs in with that email claims it, and from then on only that account can use it. Someone who later gets the same email address can't take it over.
- Asking for a club you don't belong to and asking for a club that doesn't exist get the same answer. So nobody can find out which clubs exist, or what they're called, by trying addresses.
- Owners can manage only their own club's members, keys and devices.
- Each save changes only that club's records.
- Notifications go only to browsers that turned them on for that club.

The server tests check these rules (`backend/tests/worker.test.mjs`).

Within a club, scorers can't change players, phone numbers, teams or match setup, and players can't change anything. Phone numbers are removed from the data sent to anyone who isn't an owner or admin.

## Public score links

A match's score link needs its club's address and a cryptographically random token. The server builds an explicit public view rather than returning club data. That view leaves out:

- phone numbers and emails;
- keys and hashes;
- Google subjects;
- the share token itself.

Public explanations use player names and cricket facts only.

The ratings and match analysis a page shows come from the club's stored stats (`club_stats`). These hold only player IDs and cricket numbers, never names or contact details, and are deleted with the club; a deleted match's analysis is removed when the stats are next worked out.

Anyone holding a link can view and forward that match's names, ground and stats. Links are unlisted, but they don't replace signing in for anything sensitive. Pages ask search engines not to index them and send no referrer. That reduces exposure but can't stop screenshots, forwarding or crawlers that ignore those requests. HTTPS protects data in transit. The token is in the link, so it can appear in browser history and in the hosting provider's request logs.

Owners and admins can revoke a match's link, which makes a new token. A suspended or deleted club's links stop working. Anything already viewed or copied can't be recalled.

## Administrative access

The database is bound privately to the Worker. The app has no database credential, provider API token or owner secret in its source.

The server authenticates every request. A Google identity must have a valid Google signature, the intended audience, the right issuer, an unexpired token and a verified Gmail or Workspace email. Keys and sessions are random 256-bit tokens; only SHA-256 hashes are stored.

The server doesn't allow cross-origin browser calls to the API. It sends HSTS, no-store, no-referrer, no-sniff and no-index headers, and the app's HTML has a strict Content Security Policy. The app writes no request or body logs. Cloudflare and Google can keep operational logs under their own policies, so don't turn on body or token logging while troubleshooting.

## Browsers and offline use

The browser keeps a copy of the open club for offline scoring: players, teams, a summary of each match, the whole of the matches being scored or recently opened, and the club's stats. The copy is limited to what that person's role may see, so phone numbers are included only for owners and admins. The sign-in key or session is kept too, unless "Keep me signed in" was turned off.

Signing out clears both. Switching clubs replaces the copy; if there are unsynced changes, a backup file downloads first.

Revoking access on the server stops future requests. It can't erase what a browser already downloaded, so use device passcodes and revoke keys or members for lost devices.

Backups that owners or admins download include phone numbers. Keep them private, and never commit or upload them.

## Removal and retention

The following are removed immediately:

- **Players:** an owner or admin can clear a phone number, or remove a player's personal details. The name becomes "Former player" and the phone is deleted; the match history stays, anonymous.
- **Members and keys:** removing a member deletes their membership and device records; revoking a key deletes its device records.
- **Deleting your account:** this removes your sign-in sessions, every club membership, your device records and your account. The only owner of a club must first make someone else an owner, or delete the club, so no club is left without an owner.
- **Deleting a club:** an owner or the app owner can do this by typing the club's address to confirm. It removes the club's data, members, keys, notification subscriptions and device records. An owner gets a backup file first.
- **Suspending a club:** this blocks all access and its score links. It keeps the data, and the app owner can resume the club.

Expired sign-in sessions are cleaned up at the next sign-in.

The server keeps no earlier versions of club data: a save overwrites the records it changes, and a deleted match keeps only its ID and a deletion mark, so devices that still have it learn it is gone. A match's scoring record is deleted when the match ends, is reset or is deleted. Other copies can outlast a deletion: backup files people downloaded, the database backups taken before upgrades (`backups/`, never committed) and Cloudflare's database time travel. Deleting a live record doesn't erase those copies straight away. The app owner manages how long they are kept.

## Hosting and secrets

The source repository must never contain:

- real keys or OAuth secrets;
- database dumps or backups;
- club exports.

`.gitignore` covers the known local credential, backup and data paths. OAuth client IDs and D1 database IDs are public identifiers. OAuth client secrets, API tokens and raw access or session keys are secrets. Set server values through the provider's secret store.

Free hosting plans have quotas. Reaching a quota can make the service unavailable, but the privacy model doesn't depend on a paid plan. `MAX_CLUBS` and the limit of 3 clubs per account (`CLUBS_PER_ACCOUNT`) keep one database within its size.
