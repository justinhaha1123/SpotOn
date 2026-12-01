/**
 * Template legal copy for SpotOn. JD must review this with a solicitor
 * and replace every [PLACEHOLDER] before the public launch.
 * These strings are not legal advice and do not invent a company, email, or address.
 */

export const LEGAL_REVIEW_BANNER =
  "Template for JD to review before launch. Replace every [PLACEHOLDER] with the real controller details. This text is not legal advice.";

export const LEGAL_PLACEHOLDERS = {
  controller: "[LEGAL NAME OF THE CONTROLLER]",
  email: "[CONTACT EMAIL]",
  address: "[POSTAL ADDRESS]",
} as const;

export interface LegalDocument {
  id: "privacy" | "terms";
  title: string;
  updated: string;
  sections: { heading: string; paragraphs: string[] }[];
}

export const PRIVACY_POLICY: LegalDocument = {
  id: "privacy",
  title: "Privacy Policy",
  updated: "Template dated December 2026",
  sections: [
    {
      heading: "Who this template is for",
      paragraphs: [
        LEGAL_REVIEW_BANNER,
        `The data controller for this app will be ${LEGAL_PLACEHOLDERS.controller}. Contact for privacy requests: ${LEGAL_PLACEHOLDERS.email}. Postal address: ${LEGAL_PLACEHOLDERS.address}.`,
        "SpotOn is aimed at people parking in London. It is not directed at children.",
      ],
    },
    {
      heading: "Driver reports",
      paragraphs: [
        "When you tap a driver report, the server stores the place id, the status you chose (spaces available, filling up, full, or closed), the time, and a one-way hash of a random id kept in this browser. It does not store your name, your vehicle registration, or the raw device id.",
        "Reports are kept for about two hours and then ignored. A short rate-limit history (which places were reported, and when) is kept longer so the same device cannot flood the list. Undoing a report deletes that report and leaves the rate-limit history in place.",
        "A display name you type in the app stays in this browser only. It is not an account and it is not sent to the report store.",
      ],
    },
    {
      heading: "Analytics",
      paragraphs: [
        "The server keeps a cookieless daily counter in Firestore. It counts page views, searches, driver-report submissions, and on-street lookups. Each count is a number for that London day. The counter does not store the search text, the place, the location, an IP address, or a device id.",
        "There are no analytics cookies and no third-party analytics or advertising trackers.",
      ],
    },
    {
      heading: "Where data is hosted",
      paragraphs: [
        "The app is hosted on Google infrastructure (AI Studio / Cloud Run). Driver reports and the daily counters are written by the server to Google Cloud Firestore. The browser does not talk to Firestore directly.",
        "Google Maps is used for the basemap when a Maps key is configured. Google receives the map request under Google’s own terms. If the key is missing, the app shows OpenStreetMap instead.",
      ],
    },
    {
      heading: "Map and parking data",
      paragraphs: [
        "OpenStreetMap data is © OpenStreetMap contributors and is used under the Open Database Licence.",
        "Camden parking-bay rules, zone hours, and suspensions come from Camden Council open data under the Open Government Licence.",
        "Westminster zone hours and the tariff range in force from 2 March 2026 come from Westminster City Council’s published parking pages and tariff PDFs. That is not an official Westminster bay map.",
        "TfL station car-park data comes from the TfL Unified API when that feed answers.",
      ],
    },
    {
      heading: "Parking information is guidance only",
      paragraphs: [
        "Prices, hours, bay rules, and driver reports are guidance to help you look. They can be wrong, out of date, or incomplete. Always check the signs and road markings before you park. The app does not give you permission to park.",
      ],
    },
    {
      heading: "What stays on this device",
      paragraphs: [
        "This browser can store a parking timer, a vehicle height and registration you type, a display name, and a random device id used only to hash driver reports. Clearing site data removes them. The server does not receive the registration or the display name.",
      ],
    },
    {
      heading: "Your UK GDPR rights",
      paragraphs: [
        "Where personal data is processed, UK GDPR gives you rights to access, correct, erase, restrict, and object, and to complain to the Information Commissioner’s Office (ico.org.uk). Because reports are stored as a hash and expire quickly, we may not be able to match a request to a row without the device id from this browser.",
        `Send requests to ${LEGAL_PLACEHOLDERS.email}. Do not email a service-account key or any other secret.`,
      ],
    },
  ],
};

export const TERMS_OF_USE: LegalDocument = {
  id: "terms",
  title: "Terms of Use",
  updated: "Template dated December 2026",
  sections: [
    {
      heading: "Review before launch",
      paragraphs: [
        LEGAL_REVIEW_BANNER,
        `These terms are offered by ${LEGAL_PLACEHOLDERS.controller}. Questions: ${LEGAL_PLACEHOLDERS.email}. Address: ${LEGAL_PLACEHOLDERS.address}.`,
      ],
    },
    {
      heading: "Guidance only — check the signs",
      paragraphs: [
        "SpotOn shows catalogue car parks, published kerb rules, and short-lived driver reports. None of this is a promise that a space is free, that a price is current, or that you may park.",
        "Always check the signs, bay markings, and any suspension notice. You are responsible for where you leave the vehicle and for any penalty charge.",
      ],
    },
    {
      heading: "Driver reports",
      paragraphs: [
        "A driver report is what another person tapped. It is not a sensor and not a council feed. Do not use reports to harass, to spam a place, or to claim a space you cannot see.",
        "The service may reject bursts, repeat reports for the same place, and high daily volumes.",
      ],
    },
    {
      heading: "Data sources",
      paragraphs: [
        "OpenStreetMap data is © OpenStreetMap contributors, Open Database Licence. Camden Council open data is used under the Open Government Licence. Westminster hours and tariff ranges are taken from Westminster City Council publications. TfL data is used under TfL’s terms when the feed is available. Google Maps, when enabled, is provided by Google.",
        "Firestore and the app hosting are Google Cloud services. See the Privacy Policy for what is stored.",
      ],
    },
    {
      heading: "Acceptable use",
      paragraphs: [
        "Do not attempt to break the service, scrape it in a way that overloads the on-street feeds, or submit automated reports. Do not send secrets, passwords, or payment card numbers into the assistant.",
      ],
    },
    {
      heading: "Liability",
      paragraphs: [
        `${LEGAL_PLACEHOLDERS.controller} provides the app as guidance. To the extent the law allows, we are not liable for a parking fine, a missed space, a wrong price, or a journey taken because of what the app showed. Nothing in these terms limits liability that cannot legally be limited.`,
        "JD should have this section reviewed before launch. Governing-law wording is a placeholder: the laws of England and Wales, subject to that review.",
      ],
    },
  ],
};

export const LEGAL_DOCUMENTS = [PRIVACY_POLICY, TERMS_OF_USE];
