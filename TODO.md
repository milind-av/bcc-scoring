# HCC Scoring APP — task tracker

Updated as implementation and verification progress. `[x]` means implemented; setup and device validation are tracked separately.

## iPhone app and cricket scoring
- [x] Native SwiftUI iPhone/iPad project named **HCC Scoring APP**.
- [x] Player creation without requiring a player login; optional private mobile number.
- [x] Club roster, team creation, playing squads and captains at match setup.
- [x] Ball scoring, strike rotation, over changes, bowling figures and scorecards.
- [x] Wides, no balls, byes, leg byes, no-ball byes, free hits, run outs and common dismissals.
- [x] Undo deliveries and restore players, score and match state.
- [x] Make Undo last ball a full-width, 76-point button immediately below the scoring controls.
- [x] Retired hurt with return, retired out, and manual innings closure.
- [x] Wicketkeeper selection and keeper changes during an innings.
- [x] Record dropped catches on any delivery and identify the fielder.
- [x] Catches, brilliant catches, run outs, stumpings, stops, brilliant fielding and misfields.
- [x] Record runs saved or cost without adding fictional runs to the actual score.
- [x] End-of-over summary and cumulative score comparison for both teams.
- [x] Prominent runs needed, balls remaining and required run rate while chasing.
- [x] Match pitch number, stadium/ground, manually entered address and Google Maps link; no location permission.
- [x] Local persistence, offline scoring and explicit sync conflict handling.
- [x] Sample match for exploring the app.

## Live sharing and access
- [x] Public match links, browser scorecard and automatic 15-second refresh.
- [x] Public scorecards, chase requirement, over comparison, fielding and MVP views.
- [x] Owner, admin, scorer and player permissions enforced by the backend.
- [x] Create/revoke access keys, with only hashes stored on the server.
- [x] Google Sign-In using the official iOS SDK.
- [x] Server verification of Google identity before granting club access.
- [x] Store member emails privately; owner approval and roles by email.
- [x] Signed-in members see the club match list without individual match links.
- [x] Sign-out/revocation for Google sessions and private member management.
- [x] Research strictly free WhatsApp OTP: authentication message delivery is charged; do not enable paid WhatsApp.
- [x] Research strictly free phone OTP: mainstream SMS verification requires paid delivery; do not enable paid SMS.

## Appearance and preview
- [x] Minimal grounded HCC vector logo, root SVG/PNG exports, native app icon and app/web branding.
- [x] Expand the emerald/lime palette across app surfaces and scoring controls.
- [x] iPhone/iPad automatically follow the mobile system’s light/dark appearance.
- [x] Public web scorecard defaults to dark, with an optional light-mode toggle.
- [x] Real WebKit phone-width dark preview verified without horizontal overflow.
- [x] Show and verify the native sample match in the iOS Simulator.
- [x] Save a native scoring/undo recording at `preview/HCC-Scoring-Demo.mp4`.

## Web app (primary, at /app/)
- [x] Browser app served by the Cloudflare Worker at `/app/`, same API, keys, roles and revision checks as the iPhone app.
- [x] Installable (home screen), offline shell, local copy with sync and conflict recovery.
- [x] One-tap runs and wide; button-based extras, wickets and fielding (no forms).
- [x] Instant undo with redo, and an Undo toast after every ball.
- [x] Fix an earlier ball since the last wicket; later balls replay with strike, free hits and over ends recomputed.
- [x] Teams are player pools (live: HCC RED and HCC YELLOW, all 51 each). The playing XI is picked per side in New match from that team's roster, with regular and occasional lists, collapsible, alphabetical and checkboxes. A player picked for one side is disabled on the other. Captain comes from the XI. "Last match's XI" repeats last week.
- [x] Edit team: mark regulars with ☆/★ or drag the ⠿ handle between the Regular and Occasional lists (touch and mouse).
- [x] Regular = played at least half of the last 8 matches, with a per-player override.
- [x] Imported the 51 current players from `docs/HCC Expenses.xlsx` into the live club (names only).
- [x] Deployed to Cloudflare; 24 backend/web tests and a browser run (2 × 11-a-side teams, full scoring flow) passed.
- [ ] Mark your regular players (Teams → edit team → ☆, or drag) until match history builds up.
- [ ] Web Google Sign-In: add `https://hcc-scoring.hcc-scoring-club.workers.dev` to the Web OAuth client's Authorized JavaScript origins in Google Cloud Console.

## Ratings and MVP
- [x] Every new player starts at batting 50 / bowling 50 / fielding 50, out of 100.
- [x] Elo-inspired expected-versus-actual rating updates after completed matches.
- [x] Evidence weighting, opposition strength, format, phase and chase-pressure adjustments.
- [x] Pitch-context comparison with other batters, with limited weight for small samples.
- [x] Explicit field-placement and bowling-change evidence for captaincy impact, including negative outcomes.
- [x] MVP component breakdown and fielding credits/deductions.
- [x] One-line performance explanation: batting, strike rate versus peers, bowling, notable dismissed batter, fielding and captaincy.
- [x] Career rating starting at 50, updated from total MVP impact and opposition career strength.
- [x] Recent form, MVP awards, career progression chart and match-by-match history.
- [x] Recompute ratings from match history so undo/corrections do not double-count.
- [x] Native/backend ratings parity test.
- [x] Complete formula and assumptions documentation.

## Storage and privacy
- [x] Google Sheets / Apps Script backend option.
- [x] Free Cloudflare D1 database + Worker API + hosted scorecard option.
- [x] SQLite schema, atomic writes and stale-update protection.
- [x] Verify current free database limits; 500 MB per D1 database / 5 GB total account storage.
- [x] Private database binding; no database credentials in the iOS app.
- [x] Public data allowlist excludes phone numbers, keys, private metadata and share tokens.
- [x] Restrict private phone access to owner/admin.
- [x] HTTPS, iOS Keychain credentials, protected local files and no app location permission.
- [x] No-index/no-referrer controls; no advertising or analytics code.
- [x] Revoke public score links by rotating tokens.
- [x] Remove player personal details while preserving anonymous score history.
- [x] Ignore local credentials, environment files and local database files in version control.
- [x] Privacy/data-flow documentation and Google email retention/deletion controls.

## Verification and handoff
- [x] 25 Swift scoring/analytics cases passed with XCTest; Command Line Tools fallback also provided.
- [x] 17 backend/SQLite security, access and persistence cases passed.
- [x] Swift source syntax validation and Xcode project/plist validation.
- [x] Best-effort UI type check using the available macOS SDK, with iOS-only modifiers omitted in temporary copies.
- [x] Offline browser preview at `preview/index.html` and `node scripts/preview.cjs`.
- [x] Add Google authentication and privacy tests.
- [x] Final backend tests (17), Swift scoring/analytics tests (25), native build, configured OAuth plist and app-icon validation passed.
- [x] README and precise backend / OAuth / iPhone setup instructions.
- [x] Real iOS build and simulator launch; scoring/undo, fielding/retirement and initial-rating UI checks passed.
- [x] Research private link-based iOS distribution, free personal signing limits, Apple membership and fee-waiver options.
- [x] Distribution choice updated: install only on the owner’s iPhone using a free Xcode Personal Team; App Store publication is deferred.
- [x] Add `scripts/install-iphone.py` for free personal signing, physical-device-only installation and repeat renewal.
- [x] Personal iPhone install with free Personal Team signing (Developer Mode on, developer profile trusted); Undo enlarged to 76 pt.
- [x] Cloudflare login, free D1 database, schema, owner secrets and hosted Worker deployment completed.
- [x] Production HTTPS is active; live owner/player authentication, role restrictions, revocation, persistence and stale-write checks passed.
- [x] User-created iOS/Web OAuth client IDs configured in the app and Cloudflare secrets.
- [ ] Complete a real Google consent/sign-in on a signed build/device.

## Intentional limits of this first version
Limited-overs, 6-ball overs, two innings. No commentary feed. No DLS, super over, declarations or penalty-run awards yet. The MVP model is an explainable HCC club model, not an official CricHeroes rating. Public links expose match names/stats to link holders; they never expose player phone numbers or member emails.
