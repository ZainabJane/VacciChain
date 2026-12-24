# Browser and Wallet Compatibility

This document describes the browsers, Freighter wallet versions, and network configurations supported by the application, along with fallback behavior for unsupported clients and troubleshooting guidance.

## Supported Browsers

The application is tested against the following browsers. "Minimum tested" is the oldest version included in the current test pass; older versions may work but are not guaranteed.

| Browser | Minimum tested version | Extension support | Notes |
| --- | --- | --- | --- |
| Google Chrome | 110 | Full | Primary supported browser. Freighter extension supported. |
| Mozilla Firefox | 110 | Full | Freighter extension supported. |
| Microsoft Edge | 110 | Full | Chromium-based; Freighter extension supported. |
| Brave | 1.48 | Full | Chromium-based; Freighter extension supported. Shield settings may need to allow the app origin. |
| Mobile browsers (Chrome for Android, Safari on iOS) | Latest stable | None | Freighter is a desktop browser extension and is not available on mobile browsers. The app loads in read-only mode; wallet signing is unavailable. |

Notes:

- Desktop browsers must have JavaScript and `localStorage` enabled.
- Private/incognito windows are not supported for wallet flows because extension access and storage may be restricted.
- Browser versions older than the minimum tested version are considered unsupported and may trigger the fallback banner described below.

## Supported Freighter Wallet Versions

| Freighter version | Status | Notes |
| --- | --- | --- |
| < 2.0.0 | Unsupported | Signing is blocked; users are prompted to upgrade. |
| 2.0.0 – 2.x (minimum) | Supported | Minimum version for all critical wallet flows. |
| Latest stable 2.x (recommended) | Recommended | Recommended for all users; receives fixes and security updates. |

Notes:

- The extension must be installed and enabled in the browser before the app is loaded.
- If the extension is installed after the app is loaded, reload the page so the app can detect it.
- The app checks the extension version on load and before each signing request.

## Supported Network Settings

The app supports two Stellar networks:

| Network | Purpose | Notes |
| --- | --- | --- |
| Testnet | Development and testing | Default for local and staging environments. |
| Mainnet (Public) | Production use | Requires explicit configuration. |

The app's configured network **must match** the network selected in the Freighter wallet:

- If the app is configured for Testnet and Freighter is set to Mainnet (or vice versa), signing requests are rejected and the app shows a network mismatch error.
- To resolve a mismatch, switch the network in Freighter (Settings → Network) to match the app's configured network, then reload the page.
- Network configuration is set at build/deploy time via the app's environment configuration; users cannot change the app's network from the UI.

## Fallback Behavior for Unsupported Clients

When the browser or wallet does not meet the requirements above, the app degrades gracefully:

1. **Unsupported browser detected** — A banner is shown at the top of the app explaining that the browser is not supported and listing the supported browsers. Read-only views remain available where possible; wallet actions are disabled.
2. **Freighter extension missing** — A banner is shown with install guidance and a link to the official Freighter download page. Wallet-dependent actions (connect, sign-in, issue, revoke) are disabled.
3. **Freighter extension outdated** — A banner is shown with upgrade guidance. Signing is blocked until the extension is updated to a supported version.
4. **Network mismatch** — An inline error is shown when a signing request fails due to a network mismatch, with instructions to align the wallet network with the app's configured network.

In all fallback cases, signing is blocked rather than attempted, so users are never prompted to approve a transaction the app cannot verify as compatible.

## Tested Critical Wallet Flows

The following matrix records the result of the current test pass for each critical flow, per browser and Freighter version. "Pass" means the flow completed end-to-end on the listed combination.

| Flow | Chrome 110+ / Freighter 2.x | Firefox 110+ / Freighter 2.x | Edge 110+ / Freighter 2.x | Brave 1.48+ / Freighter 2.x | Mobile browsers |
| --- | --- | --- | --- | --- | --- |
| Connect wallet | Pass | Pass | Pass | Pass | Not supported (read-only) |
| SEP-10 sign-in | Pass | Pass | Pass | Pass | Not supported |
| Issue record | Pass | Pass | Pass | Pass | Not supported |
| Revoke record | Pass | Pass | Pass | Pass | Not supported |
| View records | Pass | Pass | Pass | Pass | Pass (read-only) |
| Verify status | Pass | Pass | Pass | Pass | Pass (read-only) |

Notes:

- Flows were tested against the minimum tested browser versions listed above and the latest stable Freighter 2.x release.
- Freighter versions below 2.0.0 are expected to fail all signing flows and are blocked by the fallback banner.
- Mobile browsers can view records and verify status but cannot connect a wallet or sign.

## Reporting an Unsupported Combination

If you encounter a browser, Freighter version, or network combination that is not listed here, or a listed combination that fails:

1. Confirm your browser version (browser menu → About) and Freighter version (extension details page).
2. Note the app's configured network and the network selected in Freighter.
3. Open an issue in the project tracker with the label `support`, including:
   - Browser name and version
   - Operating system
   - Freighter version
   - App network and wallet network
   - The flow that failed and any error message shown
   - A screenshot of the banner or error, if available

Reports of unsupported combinations help us decide whether to add support or update this document.