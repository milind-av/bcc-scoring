# Installing and sharing BCC Scoring APP

Checked December 3, 2026. The hosted Worker/database and Google identity integration use free services within their quotas. The selected route is free Personal Team installation on the owner’s own iPhone. No paid Apple enrollment or App Store publication is needed or has been performed.

## Native iPhone app

Apple’s standard Developer Program membership is [99 USD per year](https://developer.apple.com/help/account/membership/program-enrollment/) for the publisher, not per club member.

- **Unlisted App Store distribution:** submit a production-ready app for Apple review and request unlisted status. It is accessible through a direct link and absent from App Store search. Anyone who receives/forwards the link can download it; app-level Google membership and access keys control club access. [Apple documentation](https://developer.apple.com/support/unlisted-app-distribution)
- **TestFlight:** beta distribution by email invitation or link. Membership is required; each build is testable for up to 90 days, with new builds needed to continue. This is beta testing, not permanent production distribution. [Apple documentation](https://developer.apple.com/help/app-store-connect/test-a-beta-version/testflight-overview/)
- **Free Personal Team in Xcode:** install on personal devices using your Apple account. Profiles expire after seven days and require rebuild/reinstall; up to three personal devices and three apps per device. This does not provide a convenient club-wide installation link. [Apple limits](https://developer.apple.com/help/account/basics/about-your-developer-account)
- **Fee waiver:** a qualifying registered nonprofit, accredited educational institution or government entity can apply for a membership-fee waiver. An individual or informal club is not automatically eligible. [Requirements](https://developer.apple.com/help/account/membership/fee-waivers/)

For personal installation: open `BCCScoring.xcodeproj`, choose the BCCScoring target, select your Apple signing team, connect your iPhone, choose it as the run destination and run. Apple may require enabling Developer Mode and trusting the developer profile. The iOS build and simulator flows have been verified; actual-device signing and Google consent/sign-in still require the owner’s interaction.

## Strictly $0 link-based use

An installable web app can be shared by URL and added to the iPhone home screen without native App Store distribution. It needs browser scoring/admin functionality as well as the current spectator website. The selected scope is native scoring on the owner’s own iPhone, with live-score links for spectators. Browser scoring/PWA expansion is not requested.

A GitHub release containing an `.ipa` does not remove Apple’s signing/distribution requirements. GitHub Pages can host static files, but cannot run this app’s database/API. The free Cloudflare backend is already deployed for live scores.
