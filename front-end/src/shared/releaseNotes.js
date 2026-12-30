// ---------------------------------------------------------------------------
// What each release brought, newest first: the Bulletin's version updates
// (modules/erms/components/BulletinCard.jsx). One entry per release tag;
// add the new one at the top when a release is tagged.
//
//   icon      a key of BulletinCard's ICONS (database, link, pdf, cloud,
//             table, gift, window, legal, rocket)
//   title     the subject, a few words
//   subtitle  one or two sentences, in the Bureau's words (the tile)
//   details   what is new, point by point (the tile's window)
// ---------------------------------------------------------------------------

export const RELEASE_NOTES = [
  {
    version: "v1.2.7",
    date: "2026-12-30",
    icon: "legal",
    title: "Security updates",
    subtitle: "E-Universe's web libraries were updated to close known security flaws. Nothing changes in how you use it.",
    details: [
      "The libraries that send requests to the server and clean up text before it is shown were updated to their patched versions.",
      "Pages, records and reports work the same as before.",
    ],
  },
  {
    version: "v1.2.6",
    date: "2026-12-15",
    icon: "rocket",
    title: "Faster pages for a growing office",
    subtitle: "Pages load faster when many people are signed in, and NOV case details stay with the Legal Services Unit.",
    details: [
      "Signing in, the Monitoring Plan and the Legal Docket open faster when many people use E-Universe at once.",
      "On the Monitoring Plan, a firm's NOV tag shows the docket number and the NOV date. The Legal Services Unit, the administrators and accounts with Legal Docket access still see the full case.",
      "NOV tags cover the provinces assigned to your account.",
    ],
  },
  {
    version: "v1.2.5",
    date: "2026-12-14",
    icon: "legal",
    title: "The Legal Services Unit can request access",
    subtitle: "Legal Services Unit staff can ask for the Legal Docket System and their ERMS in one request.",
    details: [
      "The Request Access page has a new choice, Legal (Docket & ERMS), for the Legal Services Unit.",
      "One request covers both the Legal Docket System and the Legal Services Unit's ERMS.",
      "The Developer approves it and sets what the person may do in the Docket: View, Encode or Manage.",
    ],
  },
  {
    version: "v1.2.4",
    date: "2026-12-10",
    icon: "pdf",
    title: "Larger scans for the Records Unit",
    subtitle: "Scans up to 500 MB can now be filed in ERMS, up from 100 MB.",
    details: [
      "The Records Unit can file scans of up to 500 MB, so a whole permit folder fits in one file.",
      "Large uploads have more time to finish on a slow connection.",
      "Administrators can set the limit under ERMS Config › Upload, up to 512 MB.",
    ],
  },
  {
    version: "v1.2.3",
    date: "2026-12-04",
    icon: "link",
    title: "The Records Unit tries the Document Portal",
    subtitle: "Before the Document Portal opens to the public, the Records Unit can use it to try it out.",
    details: [
      "Signed in, the Records Unit's staff and the ERMS administrators see the real Document Portal while the public still sees Coming soon.",
      "A banner on the portal reminds them that the public cannot use it yet.",
    ],
  },
  {
    version: "v1.2.2",
    date: "2026-12-04",
    icon: "link",
    title: "Document Portal opens in January 2027",
    subtitle: "The public Document Portal shows a Coming soon page until it opens in January 2027, and the Developer sets the opening day in System Settings.",
    details: [
      "Visiting the Document Portal link shows a Coming soon page, with the days left until it opens. On the opening day it opens by itself.",
      "Until then no requests can be sent and no documents opened from the public link.",
      "System Settings › Maintenance has a Document Portal launch card: hold the public link and choose the opening day.",
      "Portal Requests says when the public portal opens.",
    ],
  },
  {
    version: "v1.2.1",
    date: "2026-12-03",
    icon: "rocket",
    title: "Faster first load, security updates",
    subtitle: "E-Universe loads less on every page, and the libraries it is built on are updated with their security fixes.",
    details: [
      "Every page downloads about a quarter less before sign-in, and the parts that rarely change stay in the browser between updates.",
      "Reading a PDF on the upload form no longer loads a second copy of the PDF reader.",
      "Security updates for the real-time connection and the libraries behind the screens: no known vulnerabilities remain.",
    ],
  },
  {
    version: "v1.2.0",
    date: "2026-12-03",
    icon: "legal",
    title: "The Legal Docket",
    subtitle: "The Legal Services Unit's docket of cases, per year and province, connected to ERMS Legal and the Universe Central DB — with a live dashboard, the technical conference calendar and its reports.",
    details: [
      "Legal Docket: the 2026 docket by province, with the docket number given by the system, Google Drive case folders, merged columns, checkboxes, table settings per province and a spreadsheet view.",
      "Dashboard, Cases and status, Violations and the TC schedule calendar — read again the moment anyone changes the docket. The presiding officer is alerted when a conference is about to start.",
      "Connected to ERMS Legal by the docket number: a case lists the documents filed under it in ERMS, an ERMS document shows its case, and the upload form fills the firm from the docket.",
      "The Universe Central DB shows a firm's Notices of Violation from the docket, and the docket's cases link to the register after a legal user approves the match.",
      "User Accounts sets each account's Legal Docket access: none, view, encode or manage.",
      "Post to Bulletin is redesigned, with a preview and a \"show until\" date; new announcements now appear on the Bulletin at once.",
      "System Settings shows the application at a glance — its version and developer — with every maintenance setting in one place.",
      "Submenus of the side menu are in alphabetical order. Spreadsheets zoom, and every table with coordinates opens its establishments on a map.",
    ],
  },
  {
    version: "v1.1.8",
    date: "2026-12-02",
    icon: "window",
    title: "Document pages per account",
    subtitle: "The Developer sets how many pages of a scanned document each account sees, and the dashboards, the Bulletin and Account Details are easier to read.",
    details: [
      "Manage access has a Document pages tab: every page, the unit's limit, or a number of pages for that account — and Apply to all accounts.",
      "A unit's page limit is now for Document Portal requesters: approving a request starts at those first pages. Accounts not set in Manage access see every page.",
      "Account Details is redesigned: Profile, Access and Activity tabs, with what each account can and cannot reach and its recent actions by day.",
      "The Bulletin lines up with the tiles beside it on every dashboard, with snow falling in its header for the season.",
      "Cards on the dashboards have clearer borders, in light and dark.",
    ],
  },
  {
    version: "v1.1.7",
    date: "2026-12-01",
    icon: "link",
    title: "IIS links open One EMB",
    subtitle: "Every IIS reference number opens the One EMB document tracker, with the number copied to paste in its search.",
    details: [
      "IIS numbers in the Monitoring Plan, the record window, the Legal Services tab and both calendars open the One EMB document tracker.",
      "One EMB does not take the number in its address, so a click also copies it: paste it in the tracker's search (Ctrl+V) and press Enter.",
    ],
  },
  {
    version: "v1.1.6",
    date: "2026-12-01",
    icon: "pdf",
    title: "Scanned documents open again",
    subtitle: "The PDF viewer loads in every browser, and Monitoring Plan records have a Legal Services tab.",
    details: [
      "The PDF viewer no longer stops at \"Setting up fake worker failed\".",
      "A Legal Services tab on Monitoring Plan records: the case's progress, the NOV, violations per law, technical conference, order and payment.",
    ],
  },
  {
    version: "v1.1.5",
    date: "2026-12-01",
    icon: "database",
    title: "Year spreadsheets in the database",
    subtitle: "The 2026 and 2027 spreadsheets were re-imported, checked sheet by sheet, and shown in the Monitoring Plan's look.",
    details: [
      "Only the sheets a workbook shows are imported, with their real column names.",
      "The tables are kept in the database: the year menus no longer need the files.",
      "The table screens use the Monitoring Plan's header, toolbar, table and record window.",
    ],
  },
  {
    version: "v1.1.4",
    date: "2026-12-01",
    icon: "cloud",
    title: "The office server updates itself",
    subtitle: "Each release reaches the office server within minutes of passing its checks, with no one signing in.",
    details: ["A release tag that passes its checks is installed on the office server within about three minutes, and rolled back by itself if the server does not come back healthy."],
  },
  {
    version: "v1.1.3",
    date: "2026-12-01",
    icon: "table",
    title: "2026 and 2027 registers",
    subtitle: "2026 has its own register from the Planning Unit's workbooks, and every spreadsheet is a menu under its year.",
    details: [
      "2026 reads its own register, loaded from the Planning Unit's 2026 workbooks with the year's monitoring activity.",
      "2027 was reloaded from the final workbooks, with VERA's approved fixes applied again.",
      "Every spreadsheet in a year's folder is a menu under that year in the Universe Central DB.",
    ],
  },
  {
    version: "v1.1.2",
    date: "2026-11-30",
    icon: "gift",
    title: "Christmas decorations",
    subtitle: "The sidebar, header and sign-in pages dress up from December 1 to January 6. Administrators can turn them off.",
    details: ["Snow in the sidebar, parols in the header and on the sign-in pages, from December 1 to January 6.", "Turned off for everyone in Settings › Appearance › Christmas decorations."],
  },
];
