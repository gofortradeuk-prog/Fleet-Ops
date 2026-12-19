# FleetOps Driver — Native Android & iOS Packaging Guide (Capacitor)

This guide packages the existing FleetOps Driver PWA (`/driver`) as a native **Android** and **iOS** app using **Capacitor**, keeping the **same React codebase** and the **same Firebase backend** (`liveLocations`, `trackPoints`, and `deviceTokens` — **zero backend changes required**).

---

## 1. What Is Already Configured

| Feature | Implementation |
| --- | --- |
| Capacitor Config | `capacitor.config.ts` (`appId: com.fleetops.driver`, `appName: FleetOps Driver`, `webDir: dist`) |
| Native Start Route | `src/App.tsx` automatically redirects native launches from `/` directly to `/driver` |
| Background Geolocation | `src/services/nativeDriver.service.ts` wraps `@capacitor-community/background-geolocation` (foreground service notification: `"Trip in progress – location is being shared"`) with seamless Web Geolocation fallback |
| Battery-Saving GPS Cadence | `evaluateAdaptiveGpsSample()` dynamically adjusts write frequency: **10–15s (or 50m)** when moving (`>= 5 km/h` or `>= 25m`), reducing to **~60s** when stationary (safely capped below half of `noSignalAlertMin` to prevent false No-Signal alerts) |
| Native Push (FCM) | `@capacitor/push-notifications` creates Android channel `fleetops_trips` and saves tokens directly into existing Firestore `/deviceTokens/fcm_drv_{driverId}` |
| Tracking Health Screen | **Health** tab inside `/driver` (`DriverTrackingHealth.tsx`) checks Location `"Always"`, Android battery optimisation exemption (+ brand-wise OEM steps), Push Notifications, Foreground Service, adaptive cadence mode, GPS fix age, accuracy, and offline queue |
| Build Scripts | `npm run cap:add:android`, `npm run cap:add:ios`, `npm run cap:sync`, `npm run cap:android`, `npm run cap:ios` |

> **Backend Reuse Confirmation**: All location updates continue calling the exact same `pushDriverLiveGps()` and `publishDriverLivePositionAndTrack()` functions, writing to the existing `/liveLocations/{vehicleId}` and chunked `/trackPoints/{chunkId}` collections with offline queue replay (`flushOfflineTrackPoints()`).

---

## 2. Prerequisites

- **Node.js 20+** and project dependencies installed (`npm install`)
- **Android Studio** (latest stable, with Android SDK 34/35 + Build-Tools + Java 17/21)
- **macOS + Xcode 15+** (required only for iOS builds & App Store upload) + CocoaPods (`sudo gem install cocoapods`)
- Access to the **Firebase Console** for project `ai-studio-applet-webapp-923aa` (or your own Firebase project)

---

## 3. Generate Native Projects

Run these commands from the project root on your local machine:

```bash
# 1. Build the latest React bundle
npm run build

# 2. Add native platforms (run once)
npm run cap:add:android
npm run cap:add:ios      # macOS only

# 3. Sync web build + Capacitor plugins into native projects
npm run cap:sync
```

> Re-run `npm run cap:sync` every time you update React code or add/upgrade Capacitor plugins.

---

## 4. Android Native Setup (Before First Build)

### 4.1 Add Firebase Config (`google-services.json`)
1. Open **Firebase Console → Project Settings → Your apps → Add app → Android**.
2. Package name: `com.fleetops.driver`.
3. Add your Debug and Release SHA-1/SHA-256 fingerprints (`keytool` or Android Studio Gradle `signingReport`).
4. Download `google-services.json` and place it at:
   `android/app/google-services.json`

### 4.2 Update `android/app/src/main/AndroidManifest.xml`
Add these permissions inside `<manifest>`:

```xml
<!-- Location & Background Tracking -->
<uses-permission android:name="android.permission.INTERNET" />
<uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION" />
<uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" />
<uses-permission android:name="android.permission.ACCESS_BACKGROUND_LOCATION" />
<uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
<uses-permission android:name="android.permission.FOREGROUND_SERVICE_LOCATION" />
<uses-permission android:name="android.permission.WAKE_LOCK" />

<!-- Notifications (Android 13+) -->
<uses-permission android:name="android.permission.POST_NOTIFICATIONS" />

<!-- Optional: direct prompt for battery optimization exemption guidance -->
<uses-permission android:name="android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS" />
```

Inside `<application>`, verify the background geolocation foreground service includes `android:foregroundServiceType="location"` (required on Android 14+ / API 34+):

```xml
<service
    android:name="com.equimaps.capacitor_background_geolocation.BackgroundGeolocationService"
    android:enabled="true"
    android:exported="false"
    android:foregroundServiceType="location" />

<!-- Default FCM notification channel matching nativeDriver.service.ts -->
<meta-data
    android:name="com.google.firebase.messaging.default_notification_channel_id"
    android:value="fleetops_trips" />
<meta-data
    android:name="com.google.firebase.messaging.default_notification_color"
    android:resource="@color/colorAccent" />
```

Set `colorAccent` in `android/app/src/main/res/values/colors.xml` to Teal (`#0d9488`).

### 4.3 Small Notification Icon
Create a white monochrome drawable at `android/app/src/main/res/drawable/ic_stat_fleetops.png` (or XML vector) so Android displays a crisp Teal-tinted icon in the status bar notification.

### 4.4 Google Sign-In Note in Android WebView
Firebase Web `signInWithPopup` can be blocked inside native Android/iOS WebViews. For native login, pick one of:
- **Recommended**: Enable **Phone OTP** (`enableDriverPhoneOtp` in Settings) — works natively inside the app without leaving WebView, OR
- Add `@capacitor-firebase/authentication` to obtain native Google ID tokens and pass them to `signInWithCredential(auth, credential)` while keeping the exact same Firestore driver lookup.

---

## 5. Build APK & Signed AAB Locally in Android Studio

1. **Open the project in Android Studio**:
   ```bash
   npm run cap:android
   ```
2. Wait for **Gradle Sync** to finish (resolve any SDK prompt if asked).
3. **Build a Test APK (sideload onto a driver's phone)**:
   - Menu: **Build → Build Bundle(s) / APK(s) → Build APK(s)**
   - Output: `android/app/build/outputs/apk/debug/app-debug.apk`
   - Install via USB (`adb install android/app/build/outputs/apk/debug/app-debug.apk`) or transfer directly to a test Android phone.
4. **Create a Release Keystore (one time — store securely & back it up!)**:
   - Menu: **Build → Generate Signed Bundle / APK...**
   - Select **Android App Bundle** (required for Play Store) → **Next**.
   - Click **Create new...** to generate `fleetops-driver-release.jks`.
   - Record keystore path, store password, key alias, and key password in a secure password manager (never commit to Git).
5. **Generate Signed Release AAB**:
   - Select **release** build variant → **Create**.
   - Output: `android/app/release/app-release.aab`
   - Upload this `.aab` to **Google Play Console → Internal testing** first to verify background GPS & FCM push on real devices.

---

## 6. iOS Native Setup & Xcode Archive (macOS Only)

### 6.1 Add Firebase Config (`GoogleService-Info.plist`)
1. Open **Firebase Console → Project Settings → Your apps → Add app → iOS**.
2. Bundle ID: `com.fleetops.driver`.
3. Download `GoogleService-Info.plist` and drag it into `ios/App/App/` inside Xcode (check **Copy items if needed**).
4. In **Apple Developer Portal → Keys**, create an **APNs Auth Key (`.p8`)** and upload it to **Firebase Console → Project Settings → Cloud Messaging → Apple app configuration** so FCM delivers iOS push notifications.

### 6.2 Open Xcode & Enable Capabilities
```bash
npm run cap:ios
```
Select **App → Signing & Capabilities → + Capability**:
- **Push Notifications**
- **Background Modes** → check:
  - `Location updates`
  - `Background fetch`
  - `Remote notifications`

### 6.3 Update `ios/App/App/Info.plist`
Add these required usage descriptions (matching App Store Review guidelines):

```xml
<key>NSLocationWhenInUseUsageDescription</key>
<string>FleetOps Driver uses your location during assigned employee-transport trips to guide pickup/drop stops, calculate trip distance, and show your cab live to the transport desk.</string>

<key>NSLocationAlwaysAndWhenInUseUsageDescription</key>
<string>FleetOps Driver requires "Always" location access so live trip tracking and passenger safety monitoring continue uninterrupted when your screen is locked or while using turn-by-turn navigation apps. Tracking stops automatically once your trip ends.</string>

<key>NSLocationAlwaysUsageDescription</key>
<string>FleetOps Driver tracks cab location only during active shifts and assigned trips for employee safety and route verification, stopping automatically after Duty Complete.</string>

<key>UIBackgroundModes</key>
<array>
    <string>location</string>
    <string>fetch</string>
    <string>remote-notification</string>
</array>
```

### 6.4 Archive & Upload to TestFlight / App Store
1. Choose your Apple **Team** under **Signing & Capabilities**.
2. Select target **Any iOS Device (arm64)**.
3. Menu: **Product → Archive**.
4. In **Organizer**, click **Distribute App → App Store Connect → Upload**.
5. Test background tracking & FCM push on a real iPhone via **TestFlight** (simulators cannot test real APNs push or accurate battery/Doze behavior).

---

## 7. Google Play Store Submission Checklist

- **Developer Account**: Google Play Console ($25 one-time fee) + identity/organization verification.
- **Privacy Policy URL**: Public HTTPS page clearly explaining what driver data is collected (GPS location during active shifts, phone/email login, device push token, trip events), why it is collected, retention window (default 90 days for raw GPS tracks), and deletion request contact email.
- **Background Location Permission Declaration** (mandatory):
  - Record a **short demo video** (30–60 sec) showing: (1) driver logging in, (2) prominent in-app disclosure modal (`Live Trip Location Consent`), (3) tapping Accept → granting `Allow all the time`, (4) starting a trip, (5) locking screen / switching apps while the persistent foreground notification `"Trip in progress – location is being shared"` remains visible, and (6) stopping tracking when the trip completes.
  - Explain clearly that **core functionality** is real-time employee-commute safety monitoring and accurate trip-distance verification while drivers use external navigation apps (Google Maps) or lock the screen.
- **Foreground Service Declaration** (Android 14+):
  - Declare type **`location`** (`FOREGROUND_SERVICE_LOCATION`) with the same explanation and video link.
- **Data Safety Form**:
  - Declare **Precise location** (collected & shared with employer/transport operations for safety/verification; encrypted in transit; not used for advertising).
  - Declare **Personal info** (name, email, phone) and **Device or other IDs** (FCM push token).
- **App Access (Reviewers)**:
  - Provide a dedicated test driver login (email/phone) with a sample assigned trip so Google reviewers can open `/driver` and test the trip flow.

---

## 8. Apple App Store Submission Checklist

- **Developer Account**: Apple Developer Program ($99/year).
- **Privacy Policy URL**: Same public HTTPS privacy policy URL configured in App Store Connect.
- **Location-Usage Justification (App Review Notes)**:
  - State explicitly: *"This is a B2B driver companion app for employee transportation. Background location (`UIBackgroundModes: location`) is activated strictly after driver consent and ONLY while a shift trip is active, so dispatchers can ensure employee safety and verify completed route distance while the driver uses Maps or locks their phone. It stops automatically when the trip finishes."*
- **Privacy Nutrition Label**:
  - **Precise Location** → Linked to user, used for **App Functionality** (not tracking/ads).
  - **Contact Info** (Name, Email, Phone) → Linked to user, used for **App Functionality**.
  - **Identifiers** (User ID / Device Push Token) → Linked to user, used for **App Functionality**.
- **Demo Account**:
  - Provide test driver login details and note that the app displays an active trip / Tracking Health screen for review.
- **Battery Impact Note**:
  - Mention that the app uses adaptive battery-saving GPS cadence (~12s moving, ~60s stationary) and automatically removes the location watcher when no trip is active.

---

## 9. Adaptive Battery-Saving GPS Logic

| Cab State | Condition | Firestore Update Interval | Distance Override |
| --- | --- | --- | --- |
| **Moving** | Speed `>= 5 km/h` OR moved `>= 25 m` | Every `10–15 s` (default `12 s`) | `50 m` (or client config) |
| **Stationary** | Speed `< 5 km/h` AND moved `< 25 m` for `>= 30 s` (or 2 consecutive fixes) | Every `~60 s` *(auto-capped at 50% of `noSignalAlertMin`)* | `35 m` |
| **Resume Movement** | Transition from `stationary` → `moving` | **Immediate push** | Switches back to active cadence |

When the trip ends (`Completed` / `Cancelled` / `No-show`), the background watcher stops automatically and removes the Android foreground notification.
