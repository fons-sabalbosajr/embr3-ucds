import DatabaseSettings from "./developer/DatabaseSettings";

// ---------------------------------------------------------------------------
// How the system itself behaves.
//
// Overview & maintenance (3 Dec 2026): the application, its version and its
// developer, the server and database at a glance, and every maintenance
// switch in one place — the ERMS units and the Progress Tracker, once tabs of
// their own, are on it now (for the Developer). Old links to those tabs, and
// to ?tab=database, land on it.
//
// The records share's details are deliberately not here. They need the
// developer role and an emailed code on top of the admin domain, and folding
// a differently-guarded screen into this one would make that gate easy to
// lose; the page links to Storage Configuration instead.
// ---------------------------------------------------------------------------

const SystemSettings = ({ theme }) => {
  return <DatabaseSettings theme={theme} />;
};

export default SystemSettings;
