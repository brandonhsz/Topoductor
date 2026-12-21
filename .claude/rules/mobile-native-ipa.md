---
paths:
  - 'mobile/**'
  - 'pnpm-lock.yaml'
  - 'config/patches/**'
---

# Mobile native changes ship as a new IPA

The owner sideloads the iOS app (Signulous). OTA bundles only reach binaries whose native code matches `mobile/ota-native-baseline.json`, so a native change never arrives by OTA.

A change moves native code when it touches `mobile/package.json` or `mobile/pnpm-lock.yaml` native deps, `mobile/patches`, `mobile/plugins`, `mobile/modules`, `mobile/packages`, `app.json`/`app.config.js` (except version and buildNumber), or the icon/splash assets. That includes upstream re-syncs that bump Expo or React Native. The Mobile OTA run on main confirms it with `ios: NATIVE CHANGED`.

Whenever such a change merges to main:

1. Dispatch the unsigned IPA build from main: `gh workflow run mobile-ios-unsigned-ipa.yml -R brandonhsz/Topoductor --ref main`. Installed apps see the new run number and show a notification that copies the IPA link.
2. When it succeeds, re-baseline iOS OTA from CI's Linux hash, not a Windows checkout (CRLF changes it). Read the `current` hash from the Mobile OTA log line `ios: NATIVE CHANGED since … (baseline …, current <hash>)`. Put it in `mobile/ota-native-baseline.json` and merge.
3. Give the owner the IPA URL from the run summary.
