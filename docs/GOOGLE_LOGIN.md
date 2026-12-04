# Optional Google Sign-In

The supplied iOS/Web client IDs have been configured for this workspace; the native app builds successfully with them. A real consent/sign-in remains to be performed on a signed build.

Google login is optional and uses the Cloudflare D1 backend. It does not require SMS, WhatsApp, Firebase phone authentication or a paid authentication service. A person can always use their own access key instead. Google’s basic identity scopes are sufficient; Gmail, contacts and Drive permissions are not requested.

Implementation follows the [official Google iOS setup](https://developers.google.com/identity/sign-in/ios/start-integrating) and [backend identity verification requirements](https://developers.google.com/identity/sign-in/ios/backend-auth).

## Configure your Google Cloud project

1. In Google Cloud Console, create or select your project, configure Google Auth Platform branding/consent, and add support/contact details. Request only basic identity scopes. Add your club’s accounts as test users while the consent app is in Testing, or complete the appropriate production configuration for your audience.
2. Create an **iOS OAuth client** for bundle ID `club.bcc.scoring` (or change both Xcode and Google if using another bundle ID). Record its client ID and reversed URL scheme.
3. Create a **Web application OAuth client** for server authentication. Its client ID is the backend audience. No web redirect URL is needed for this native ID-token exchange. Do not embed or send the web client **secret** to the app; this flow does not use it.
4. Copy `Configuration/Google.example.xcconfig` to `Configuration/Google.local.xcconfig`. Fill in the iOS client ID, web client ID, and reversed iOS URL scheme. The local file is ignored by Git.
5. Optionally set `BCC_BACKEND_URL` in that file so every installed copy opens the correct club endpoint without typing it. Because `//` is a comment in xcconfig, write a URL as `https:/$()/bcc-scoring.YOUR-SUBDOMAIN.workers.dev/api`.
6. In Xcode, allow Swift Package Manager to resolve the official GoogleSignIn / GoogleSignInSwift 9.2.0 dependency. Build and sign the app with your development team. The supplied Info.plist and `.onOpenURL` handler configure its callback.

## Configure Cloudflare and the owner

From `backend/worker`, set these values through Wrangler prompts:

```sh
npx wrangler@4 secret put GOOGLE_WEB_CLIENT_ID
npx wrangler@4 secret put GOOGLE_IOS_CLIENT_ID
npx wrangler@4 secret put OWNER_EMAIL
```

Use the same client IDs as the iOS configuration. `OWNER_EMAIL` is the app owner’s Gmail or Google Workspace email in lowercase. Only a cryptographically verified Google identity with that email can bootstrap the owner’s Google membership. Keep the owner access key configured too, as the recovery method. Deploy the Worker again after configuring these values if needed.

Sign into the iOS app through **Club → Sign in with Google**. The owner can then open **Club members & Google access**, approve each member’s email, and assign admin, scorer or player. This operation records an approval; it does not send email. Members use the same club backend URL, sign in, and see all permitted matches directly. Match-specific links are only needed for external spectators.

Google must be authoritative for the email: Gmail or a verified Google Workspace account. Other domains used as third-party Google-account addresses need a separate ownership challenge, which is deliberately not claimed or implemented in this version. A Google account is bound to its verified `sub`, preventing a different account from claiming an existing registered membership merely by presenting an email address.

## Identity and session protections

The Worker verifies Google’s RS256 signature with Google’s rotating public keys, audience, issuer, expiry, issue time, authorized party when present, subject and verified email. It does not use the debugging-only tokeninfo endpoint. Google ID tokens are exchanged over HTTPS for a random session token. The session renews to a full 30 days whenever the app is used, so members stay signed in and are signed out only after 30 days without opening it. Only the session hash, membership link and expiry are stored. Google ID/access/refresh tokens are not stored in D1.

Every authenticated request resolves the member’s current role and disabled state. Disabling/removing a member revokes their sessions. Sign out revokes the current server session when online and clears the device’s credentials/cached club. If offline, local sign-out still completes; the unreachable server session expires or can be revoked by the owner. Signing in on one device does not require sharing a personal key.

A Google member can delete their account from Club settings, deleting their membership email/subject and sessions. The historical player roster is independent of login membership; an admin can remove a player’s personal details from their player profile. The configured `OWNER_EMAIL` secret remains until changed/removed by the Cloudflare account owner.

No real Google consent/sign-in has been tested against your account yet: it requires your OAuth client IDs, deployed backend, signed iOS build and device/browser interaction.
