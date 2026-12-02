# HoodaAgents for Apple Watch

A standalone watchOS app for HoodaAgents. You ask by dictation or Scribble and get a short plain-text answer. It works over LTE with no iPhone nearby. Built for the Ultra 4, and it runs on any Apple Watch with watchOS 11 or later.

```bash
brew install xcodegen
cd apple/watch && xcodegen generate && open HoodaAgents.xcodeproj
```

In Xcode, select the **HoodaAgents Watch App** scheme and your Watch as the run destination. Set your team under Signing & Capabilities for all three targets, then run.

**These sources were written without a compiler and have never been built.** Treat the first build as part of the work, and expect a few errors to fix.

## How it works

| Piece | What it does |
| --- | --- |
| `App/APIClient.swift` | Calls `https://yashhooda.ai/api/watch?op=…` (`api/watch.js`) |
| `App/AppModel.swift` | Handles the pairing loop, chat state, and the usage counter, and reads answers aloud (optional) |
| `App/KeychainStore.swift` | Stores the `hk_live_…` key in the Keychain on this device only |
| `App/PairingView.swift` | Shows the 8-character code you enter at yashhooda.ai/#watch |
| `App/ChatView.swift` | Shows the conversation. Tap the field to dictate, Scribble or type |
| `App/AskIntent.swift` | "Ask HoodaAgents" for Siri, Shortcuts and the Action Button |
| `Widget/` | A launcher for the Smart Stack and watch-face complications |

### Pairing

The Watch never handles a password:

1. Tap **Pair**. The Watch gets a code like `K7QM-3XPA` and keeps a secret device code.
2. Log in at yashhooda.ai/#watch and enter the code.
3. The Watch polls every 5 seconds. Once you approve, it receives its API key one time and stores it in the Keychain.

Codes expire after 10 minutes and can be used only once. The server stores only a SHA-256 hash of each key. To sign a Watch out, revoke its key from the site.

### Limits

These are enforced in `lib/watchApi.js`:

| Plan | Per minute | Per day | Max answer length |
| --- | --- | --- | --- |
| Free | 3 | 10 (also shares the site's 20/month) | 250 tokens |
| Pro | 15 | 300 | 500 tokens |
| Admin | — | — | 1,000 tokens |

All Watch keys share one monthly spend cap, set by `WATCH_MONTHLY_BUDGET_USD` (default $25). When the cap is reached, non-admin requests get a 503 until the 1st of the month. You can turn the whole API off with `SET killswitch:watch on` in Upstash, or `WATCH_OFF=on` in Vercel.

### Action Button

Go to Settings › Action Button › Shortcut and pick **Ask HoodaAgents**. Pressing the button asks for your question and speaks the answer.

## Things to check on the first build

- **Cloudflare.** If bot rules challenge native requests, allow `/api/watch` (the User-Agent is `HoodaAgents-watchOS/…`).
- **Container target.** XcodeGen's `application.watchapp2-container` type matches how Xcode packages watch-only apps for the App Store. If XcodeGen rejects it, delete that target. You can still run the Watch app on your own device without it.
- **App icon.** `App/Assets.xcassets/AppIcon.appiconset` is empty. Drop in a 1024×1024 PNG before archiving. The accent color is the site's cyan.
