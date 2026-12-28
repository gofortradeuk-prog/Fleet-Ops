# FleetOps – ETMS

B2B **Employee Transportation Management System (ETMS)** built with React, TypeScript, Vite, Tailwind CSS, and Firebase (Firestore, Auth, Storage). Supports automated rostering with route clubbing, multi-tier vendor/sub-vendor hierarchies, security guard routes, fleet compliance, live GPS tracking with simulated replay, supervisor control desk with sound alerts, zero-cost WhatsApp/SMS/Email messaging, taxi replacement & cab deductions, cab-wise monthly billing, role-aware dashboards, reports, notifications, and audit logging.

---

## Key Highlights

- **Teal Design System & Motion**: Unified Teal visual theme (`#042f2e` sidebar shell, `#0d9488` primary actions, `#14b8a6` accents) with subtle compositor-only page transitions, accordion animations, hover elevation, and `prefers-reduced-motion` support.
- **Collapsible Navigation**: All sidebar groups (`Operations`, `Network & Fleet`, `Finance & Analytics`, `Administration`) start **collapsed by default** with state remembered in `localStorage` (`Expand all / Collapse all` control included).
- **Quick Jump Palette**: Press `Ctrl+K` / `Cmd+K` anywhere in the shell to jump quickly to any authorized module, Driver Mobile App, or Demo Data loader.
- **Role-Based Access Control (RBAC)**: Strict organisation scoping across Platform (`SUPER_ADMIN`, `ADMIN`, `SUPERVISOR`, `OPERATIONS`, `FINANCE`, `VIEWER`), Vendor, Sub-vendor, Client Viewer, and Driver PWA roles enforced in both UI and `firestore.rules`.
- **Zero-Cost Messaging Centre**: Uses free `wa.me`, `sms:`, `mailto:`, clipboard copy, and Web Share API click-to-send workflows (English & Hindi templates) with no paid telephony provider required.

---

## Local Setup

1. **Install dependencies**
   ```bash
   npm install
   ```

2. **Configure environment variables**
   Copy `.env.example` to `.env` (or let the app fall back automatically to `/firebase-applet-config.json`):
   ```bash
   cp .env.example .env
   ```

3. **Run development server**
   ```bash
   npm run dev
   ```
   The app listens on `http://localhost:3000`.

4. **Type-check & build**
   ```bash
   npm run lint
   npm run build
   ```

---

## Environment Variables

| Variable | Required | Description |
| --- | --- | --- |
| `VITE_GOOGLE_MAPS_API_KEY` | Optional | Google Maps browser API key for geocoding, Route Matrix, and live map rendering (falls back to Haversine / Leaflet view when omitted). Also configurable at runtime under **Settings → Maps & GPS Retention**. |
| `VITE_FIREBASE_API_KEY` | Optional | Override Firebase Web App API key (defaults to `/firebase-applet-config.json`). |
| `VITE_FIREBASE_AUTH_DOMAIN` | Optional | Override Firebase Auth domain. |
| `VITE_FIREBASE_PROJECT_ID` | Optional | Override Firebase Project ID. |
| `VITE_FIREBASE_STORAGE_BUCKET` | Optional | Override Firebase Storage bucket. |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | Optional | Override Firebase Cloud Messaging sender ID. |
| `VITE_FIREBASE_APP_ID` | Optional | Override Firebase App ID. |
| `VITE_FIREBASE_FIRESTORE_DATABASE_ID` | Optional | Override named Firestore database ID. |
| `APP_URL` | Optional | Public URL where the app is hosted. |
| `PORT` | Optional | Server port for production Node server (`server.ts`, defaults to `3000`). |

> Never commit API secrets or service account JSON keys to the repository.

---

## Folder Structure

```text
├── public/                 # Static icons & PWA assets
├── functions/              # Optional Firebase Cloud Functions helpers
├── server.ts               # Express static + healthcheck server (/api/health)
├── firestore.rules         # Production Firestore RBAC & org-scoping rules
├── firestore.indexes.json  # Composite Firestore indexes
├── storage.rules           # Firebase Storage rules for compliance uploads
├── render.yaml             # Blueprint for Render Node deployment
└── src/
    ├── App.tsx             # Routes & permission-guarded navigation tree
    ├── index.css           # Tailwind v4 theme tokens, Teal palette & animations
    ├── config/             # navigation.ts, permissions.ts
    ├── context/            # AuthContext, ToastContext, NotificationsContext
    ├── hooks/              # usePermission and shared hooks
    ├── lib/                # Pure engines: roster, cabBilling, phase11Analytics, exports
    ├── services/           # Firestore CRUD, demoData, billing, tracking, taxi, messaging
    ├── types/              # TypeScript domain interfaces
    ├── components/         # Layout shell, dashboards, modals, billing, settings, maps
    └── pages/              # Module pages (Dashboard, Roster, Trips, Control Desk, Billing, etc.)
```

---

## Adding the First Super Admin

1. Deploy `firestore.rules` and open the app login page.
2. Sign in with **Google** using the owner account.
3. On first login, FleetOps atomically initializes the `settings/bootstrap` record and promotes that first account to **Platform `SUPER_ADMIN`** with full permissions across all modules.
4. Invite additional Platform Admins, Supervisors, Finance users, Vendors, Sub-vendors, and Client Viewers from **Administration → Users & Access** (`/users`).

---

## One-Click Demo Data & Driver Test Login

Go to **Administration → Settings → Demo Data** (`/settings?tab=demo`) or click **Load Demo Data** on the Admin Dashboard, then confirm **Load demo data**.

The seeder uses deterministic Firestore IDs and is safe to re-run without duplicates. It loads:
- **1 Client** (`NexaTech Solutions`)
- **2 Sites** (Delhi NCR Campuses), **5 Zones**, **3 Shifts** (including Night Shift), **3 Vehicle Types** (`Hatch`, `Sedan`, `SUV`)
- **2 Vendors** (`Apex Mobility`, `Metro Fleet`) & **2 Sub-vendors** (`Zenith Cabs`, `Horizon Travels`)
- **30 Vehicles** & **30 Drivers** (4 drivers with expiring/expired compliance documents)
- **80 Employees** & **10 Security Guards**
- **3 Rate Cards** (Client, Vendor, Sub-vendor across all 5 zones × 3 vehicle types)
- **Message Templates** (English & Hindi) + sample Send Queue items
- **Night Roster** with a deliberate cab shortfall (to test Route Clubbing) & a sample guard route
- **Taxi Replacement Deployment** with an approved **₹1,100.00** deduction
- **3 Sample GPS Routes** for **Simulate GPS** mode and track replay

### Test Driver Login (Mobile PWA)
- **URL**: `/driver` (accessible from Sidebar footer or Login page)
- **Driver ID**: `demo_drv_01`
- **Vehicle**: `DL01AB1001`
- **Email**: `driver.test@fleetops.in`
- **Phone**: `+919800010001`

> For a live Google/Phone Auth browser test on `/driver`, edit `demo_drv_01` in **Network & Fleet → Drivers** (`/drivers`) to match your test Google email or phone number.

---

## End-to-End Manual Test Script (Checklist)

Execute in the following order on a clean or demo-seeded environment:

1. **Login**: Sign in via Google on `/login`; verify role-aware Dashboard loads with Teal theme and collapsed sidebar groups.
2. **Master Setup**: Verify Client, Sites, Zones, Shifts, and Vehicle Types under **Clients** (`/clients`) and **Sites & Zones** (`/sites-zones`).
3. **Vendor + Sub-vendor Onboarding**: Open **Vendors** (`/vendors`) and **Sub-vendors** (`/sub-vendors`); confirm parent-child links and compliance status.
4. **Rate Cards**: Open **Rate Cards** (`/rate-cards`); inspect Client, Vendor, and Sub-vendor rate cards covering all zones, vehicle types, guard charges, night charges, and waiting slabs.
5. **Fleet + Documents**: Open **Vehicles** (`/vehicles`), **Drivers** (`/drivers`), and **Compliance** (`/compliance`); confirm expiring/expired document alerts and approval workflow.
6. **Employee Upload**: Open **Employees** (`/employees`); test CSV/Excel upload validation or review the 80 demo employees with geocoded addresses and zones.
7. **Roster Generate**: Open **Roster & Clubbing** (`/roster`); generate/open the sample night roster (`demo_roster_today`).
8. **Clubbing**: Verify the deliberate cab shortfall banner; run Route Clubbing to merge compatible stops while respecting capacity, detour, and female-safety constraints.
9. **Publish**: Publish the roster; verify published trips appear and trigger in-app notifications.
10. **Vendor Dispatch**: Open **Trips & Tracking** (`/trips`); verify vendor/sub-vendor cab and driver assignments.
11. **Driver Receives Trip (Mobile App)**: Open `/driver`; verify assigned trip appears for `DL01AB1001` (or your selected NCR city's RTO prefix).
12. **Driver Accepts & Runs Trip**: Tap **Accept** → **Start Trip**; simulate stop pickups/drops.
13. **Guard Routes Marked**: Confirm night-shift female routes automatically require a guard and display guard assignment chips on Roster & Trip sheets.
14. **Send Queue (Driver & Employees)**: Open **Messaging Centre** (`/messaging`); send the roster details to the Driver and cab/driver/ETA details to Employees via the free `wa.me` / `sms:` / `mailto:` / Copy links (EN & HI templates).
15. **Guard Boarded**: Mark the assigned security guard as **Boarded** so the guard route charge becomes eligible for billing.
16. **Driver Taps Duty Complete**: Complete all stops and tap **Duty Complete** in `/driver`.
17. **Supervisor Popup with Sound**: On **Control Desk** (`/control-desk`), trigger or observe a delay / rejection / missing-guard alert popup with audio alert.
18. **One-Click Re-allocation**: Re-allocate a delayed/rejected trip to a free cab from the Control Desk or Trips desk.
19. **Live Map & GPS Tracking**: Open **Live Tracking** (`/tracking`); enable **Simulate GPS** mode and replay a seeded route (`demo_trip_live_01` / `demo_trip_live_02`).
20. **Trip Close**: Review trip summary, odometer/GPS km, waiting minutes, tolls/parking, and close the trip.
21. **GPS Verification**: Confirm GPS variance status (`GPS Verified` vs `GPS Exception`) and test manual approval with audit reason if flagged.
22. **Denied Trip → Deploy Taxi**: On a denied/delayed trip (`demo_trip_denied_01`) or from **Control Desk** / **Allocate Roster**, click **Deploy Taxi**, record supplier & taxi fare, and verify the deduction in **Taxi & Deductions** (`/taxi`).
23. **Cab-Wise Monthly Billing & Reconciliation**: Open **Billing & Statements** (`/billing`) and **Cab Statements** (`/billing/cab-statements`); confirm guard route charge appears on its own invoice line, taxi deduction (**−₹1,100.00**) reduces the original cab's payable amount, and reconciliation totals match.
24. **Reports**: Open **Reports** (`/reports`); test filters (date range, client, site, vendor, sub-vendor, zone, shift, vehicle type) and export to CSV, Excel, and PDF.

---

## Verified Worked Billing Example (`demo_trip_worked` / `NX-Z4-N01`)

Scenario: **Rohini (Delhi NCR Sample) · Sedan (4-Seater) · Drop · Night Logout (22:30) · Guard Boarded · 30 min Waiting (15 free = 1 block) · Toll ₹60 · Parking ₹40**

| Component | Client (₹) | Vendor (₹) | Sub-vendor (₹) |
| --- | ---: | ---: | ---: |
| Base Zone Rate | 950.00 | 760.00 | 640.00 |
| Guard Route Charge | 250.00 | 180.00 | 140.00 |
| Night Shift Charge | 150.00 | 110.00 | 90.00 |
| Waiting Charge (1 × 15 min) | 40.00 | 30.00 | 25.00 |
| Toll + Parking (Pass-through) | 100.00 | 100.00 | 100.00 |
| **Trip Total** | **₹1,490.00** | **₹1,180.00** | **₹995.00** |

- **Platform Gross Margin** (Client − Vendor): **₹310.00 (20.8%)**
- **Vendor Margin** (Vendor − Sub-vendor): **₹185.00 (15.7%)**
- **Taxi Deduction** (denied trip `demo_trip_denied_01` / `DL01AB1005`): **−₹1,100.00** (Approved against Apex Mobility)

---

## Deployment

### Option A: Firebase Hosting + Rules + Storage

1. Install Firebase CLI and authenticate:
   ```bash
   npm install -g firebase-tools
   firebase login
   ```
2. Build the production SPA bundle:
   ```bash
   npm run build
   ```
3. Initialize Hosting (once, pointing public directory to `dist` with SPA rewrite to `/index.html`), then deploy:
   ```bash
   firebase deploy --only hosting,firestore:rules,firestore:indexes,storage
   ```

### Option B: Google Cloud Run (Full-Stack Node Server)

`server.ts` serves the built `dist/` SPA and exposes `GET /api/health` on `process.env.PORT` (default `3000`).

1. Build and run locally to verify:
   ```bash
   npm run build
   NODE_ENV=production PORT=8080 npm start
   ```
2. Add a minimal `Dockerfile` if deploying from source:
   ```dockerfile
   FROM node:22-slim
   WORKDIR /app
   COPY package*.json ./
   RUN npm ci --include=dev
   COPY . .
   RUN npm run build
   ENV NODE_ENV=production
   ENV PORT=8080
   EXPOSE 8080
   CMD ["npm", "start"]
   ```
3. Deploy to Cloud Run:
   ```bash
   gcloud run deploy fleetops-etms \
     --source . \
     --region asia-south1 \
     --allow-unauthenticated
   ```
4. Configure Firebase Auth **Authorized domains** to include your Cloud Run URL, and deploy Firestore/Storage rules via `firebase deploy --only firestore:rules,storage`.

*(A `render.yaml` blueprint is also included for Render Node hosting.)*

---

## Known Limitations

- **PWA Background GPS**: Web browsers and installed PWAs throttle or pause `navigator.geolocation.watchPosition` when a driver locks the screen, switches apps, or on iOS Safari battery saver. Drivers should keep the Driver App active in the foreground during trips, or use **Simulate GPS** for office demos.
- **Zero-Cost Messaging**: WhatsApp (`wa.me`), SMS (`sms:`), and Email (`mailto:`) intentionally cost nothing to run and therefore require the supervisor to tap **Send** inside their native app. No automated background delivery is performed.
- **Google Maps Key**: Without `VITE_GOOGLE_MAPS_API_KEY`, driving-distance optimization falls back to Haversine calculations and the map view falls back to Leaflet / tabular tracking.
- **Client-Side Reporting Exports**: Large multi-month CSV/Excel/PDF exports execute in browser memory; for multi-year enterprise archives, scheduled server-side exports are recommended.

---

## Phase 2 Roadmap

- **Native Driver Mobile App (Android / iOS)**: Reliable background GPS tracking, wake-lock handling, push notifications, and offline trip-event queuing.
- **Employee Mobile App**: Live cab tracking map, ETA alerts, digital boarding OTP, one-tap SOS button, and roster self-service.
- **Automated WhatsApp / SMS Provider Adapter**: Plug a paid provider (WhatsApp Business API, Twilio, MSG91, etc.) into the existing Messaging Centre channel adapter for zero-touch automated delivery.
- **AI Demand Forecasting**: Predict shift-wise cab demand, optimal fleet sizing, delay hotspots, and zone clubbing efficiency from historical trip data.
