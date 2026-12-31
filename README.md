# SpotOn

London parking map for catalogue car parks, on-street bays, and driver reports of how full a place looks.

Driver reports are taps from people using the app. They are labelled as driver reports, separate from live sensor counts. The browser sends a report to `POST /api/reports`. The server checks the place, the status, and the rate limit, then writes the database. The browser does not use Firestore.

## Can I park here now?

On a Camden bay, or an OpenStreetMap kerb with a readable restriction, “Can I park here now?” returns one of three verdicts: “Yes, you can park here now”, “Not right now”, or “Not sure (no verified data)”. The clock is Europe/London. A bank holiday changes the result only when the restriction text mentions bank holidays, using England and Wales holiday dates. Missing or unreadable hours stay “Not sure”. The card names the source and says to check the signs.

Camden Council open data supplies hours, max stay, tariff, CPZ, cashless (RingGo) codes, valid permits, and bay geometry for Camden bays. Zone hours come from the council's CPZ dataset. Bays suspended today are flagged and are never shown as “Pay to park now”. OpenStreetMap supplies mapped kerbs elsewhere, often with no hours. In Westminster zones E, F and G, official zone hours and the 2 March 2026 tariff range are applied to those mapped kerbs. That is not a Westminster bay map, and it is not a free-space count. Check the sign.

## Parking timer

“I've parked here” stores the place name, coordinates, start time, and end time in this browser. The suggested end comes from the max stay or the next restriction when those are published. The countdown stays after a reload. Ten minutes before the end, and again when time is up, SpotOn asks the browser to show a notification. Permission is requested only when a timer starts. If permission is refused, the page shows a message and plays a short sound instead. Those alerts run while this tab is open. Service-worker push is not part of this app.

## Driver report database

`REPORT_STORE` defaults to `firestore`. At startup the server tries Firestore once. When Firestore is not configured, or the connection fails, the server logs one warning and stores reports in `data/reports.json`. Set `REPORT_STORE=file` to use that file on purpose. The `data/` directory is gitignored.

Use the file store for local development and tests. Use Firestore when more than one server instance is running, so the rate limit is shared.

### Create the database

1. In Google Cloud Console, create a Firestore database in **Native mode**.
2. Choose region **europe-west2 (London)**.

### Service account

Create a service account for the API and grant **Cloud Datastore User** (`roles/datastore.user`). That role covers Firestore reads and writes.

On Cloud Run, Google Cloud, or an AI Studio deploy, attach this service account to the service. The Admin SDK then uses Application Default Credentials.

On any other machine, create a JSON key for that service account and set one of:

- `FIREBASE_SERVICE_ACCOUNT_JSON` — the JSON object on one line
- `GOOGLE_APPLICATION_CREDENTIALS` — the path to the JSON file

Set `FIRESTORE_PROJECT_ID` when the project id is not inside those credentials and is not detected from the Cloud Run environment. Keep the JSON key out of git. `.env` is gitignored. `.env.example` lists the variable names and leaves the values empty.

### Rules and indexes

`firestore.rules` denies every client read and write. Deploy the rules and the composite indexes in `firestore.indexes.json`:

```bash
firebase deploy --only firestore:rules,firestore:indexes
```

The indexes cover:

- reports for one device since a time (`deviceHash`, `createdAt`), used when a rate-limit record is missing
- reports for one place since a time (`facilityId`, `createdAt`)

A query on `createdAt` alone uses Firestore’s automatic single-field index.

### TTL

Each report document includes `expireAt`, set two hours after the write. Enable a TTL policy on collection group `reports`, field `expireAt`:

```bash
gcloud firestore fields ttls update expireAt --collection-group=reports --enable-ttl
```

In the console: Firestore → Time-to-live → Create policy → collection group `reports`, field `expireAt`.

Firestore can take a while to delete a document after `expireAt`. The API already ignores reports older than two hours, so the screen does not wait on that deletion.

`reportLimits` documents also carry `expireAt` (24 hours after the latest report from that device). Add the same kind of policy on collection group `reportLimits` if you want those documents removed automatically. The rate limit reads the timestamps inside the document, so it stays correct while the document exists. Report documents themselves still expire after two hours.

### Documents

Collection `reports` (document id is the report id):

| Field | Contents |
| --- | --- |
| `facilityId` | Car park id or on-street bay / street key |
| `status` | `spaces_available`, `filling_up`, `full`, or `closed` |
| `createdAt` | Server timestamp |
| `deviceHash` | SHA-256 of the anonymous device id |
| `expireAt` | TTL time, two hours after the report |

Collection `reportLimits` (document id is the device hash) stores the facility ids, report ids, and times from the last 24 hours. `POST /api/reports` updates that document inside a Firestore transaction, so several server instances share the limit: one report per place every 10 minutes, 4 reports in a rolling minute, 20 reports an hour, and 40 reports a day. The same rules also apply to a hash of the client IP on each server process. The raw IP is not stored. Undoing a report within 10 seconds deletes the report and leaves this rate-limit document in place.

The stored fields are the place, the status, the time, and the device hash. The raw device id, IP address, and precise user location are left out.

## Daily analytics

The server keeps a cookieless counter in Firestore collection `analyticsDaily`. The document id is the London date (`YYYY-MM-DD`). Each document has four numbers only:

| Field | Count |
| --- | --- |
| `pageViews` | App loads. The browser sends `{ "event": "page_view" }` to `POST /api/analytics`. |
| `searches` | Distinct search text typed in this visit, after a short pause. The text itself is not sent or stored. |
| `reportSubmissions` | Successful `POST /api/reports` calls. |
| `onStreetLookups` | Successful `GET /api/on-street` lookups inside Greater London. |

There is no cookie, no third-party tracker, and no IP address or device id on these documents. The counter uses the same Firestore credentials as driver reports (`FIREBASE_SERVICE_ACCOUNT_JSON`, or Application Default Credentials on Cloud Run / AI Studio). If Firestore is not configured, counts are skipped.

Read one day with `ADMIN_TOKEN`, which JD adds in the AI Studio Secrets panel. The browser does not get this value.

```bash
curl -s -H "Authorization: Bearer $ADMIN_TOKEN" "https://<your-app>/api/analytics/daily"
curl -s -H "Authorization: Bearer $ADMIN_TOKEN" "https://<your-app>/api/analytics/daily?date=2026-12-14"
```

If `ADMIN_TOKEN` is unset the route returns HTTP 503. A wrong token returns HTTP 401. The response is the four numbers plus `configured`. When Firestore is not configured, `configured` is false and the numbers are zero.

## OpenStreetMap car parks

Greater London car parks tagged `amenity=parking` are imported from the Overpass API. The browser does not call Overpass. A starter catalogue is committed at `src/data/osm-car-parks.seed.json`, so syncing and publishing in AI Studio is enough to show the pins. No Firebase key is required for that first load.

The server loads the catalogue once at startup, in this order:

1. Firestore collection `osmCarParks`, if that collection has rows.
2. `data/osm-car-parks.json`, if a local import has written it. That folder is gitignored.
3. The bundled seed file.

To refresh the bundled file later, without writing Firestore:

```bash
npm run import:osm -- --seed
```

Commit the updated `src/data/osm-car-parks.seed.json`. The weekly Firestore import stays optional. It is safe to run again: the same OSM id is updated, OSM documents that disappeared are removed, and seed prices and operators are never written.

```bash
npm run import:osm
```

That command writes `data/osm-car-parks.json`. When `FIREBASE_SERVICE_ACCOUNT_JSON` or Application Default Credentials are already configured, it also upserts `osmCarParks`. It does not read or write `reports`. Do not put a service-account JSON file in the repo.

`GET /api/osm-car-parks?south=&west=&north=&east=` returns the pins in the current map view, or clusters when the view is crowded. The response `source` is `firestore`, `file`, or `seed`. Missing capacity, price and availability are `Unknown`, never zero. `access=private` and `access=customers` stay on the map with a Private or Customers only badge.

`GET /api/health` is a cheap liveness check. It does not call TfL, OpenStreetMap, or Firestore.

On-street lookups call Camden and OpenStreetMap with a timeout, a response-size cap, and a concurrency limit. A slow upstream returns a partial answer instead of holding the rest of the site. The lookup asks Overpass for parking features in the small map area. It does not download the full OpenStreetMap map extract, which is several megabytes in central London and can stall the server when several lookups overlap. Camden suspensions are filtered to today's active rows once per lookup, so matching them cannot block the rest of the site.

The app shows [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright). That credit is required by the Open Database Licence.
