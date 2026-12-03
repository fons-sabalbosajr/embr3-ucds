import { barangaysOf, citiesOf, placePoint } from "../../components/Autocomplete/places";
import { LegalOfficersOptions } from "../../components/Autocomplete/LegalOfficers";
import { INDUSTRY_CLASSES } from "../ucds/province/actions/autocomplete/IndustryClass";

// ---------------------------------------------------------------------------
// The data the app already holds, for the Legal Docket's auto-populate
// (3 Dec 2026), so a case is filled from the same lists the rest of the app
// uses rather than a copy of them:
//
//   Region III's provinces, cities / municipalities and barangays, each with
//     its centre point (components/Autocomplete/places, data/*.csv)
//   the Monitoring Plan's industry classifications (its PSIC list, data/psiccode.csv)
//   the Legal Services Unit's officers (components/Autocomplete/LegalOfficers)
//
// The Legal Docket's own settings may add to a list; they never replace it.
// ---------------------------------------------------------------------------

const uniq = (list) => [...new Set(list.filter(Boolean))];

/** The province's cities and municipalities, the built-in list first, then any the settings add. */
export const municipalitiesOf = (provinceLabel, extra = []) => uniq([...citiesOf(provinceLabel), ...extra]);

/** A town's barangays. */
export const barangaysIn = (provinceLabel, town) => barangaysOf(provinceLabel, town);

/** The Monitoring Plan's industry classifications, for the nature of business. */
export const businessKinds = () => INDUSTRY_CLASSES;

/** The legal officers who preside over conferences: the app's list, then the settings'. */
export const presidingOfficers = (extra = []) => uniq([...LegalOfficersOptions.map((o) => o.value), ...extra]);

/** A barangay's (else the town's) centre, rounded as the register writes coordinates. */
export function pointOf(provinceLabel, town, barangay) {
  const p = placePoint(provinceLabel, town, barangay);
  return p ? { latitude: String(Math.round(p.lat * 1e6) / 1e6), longitude: String(Math.round(p.lng * 1e6) / 1e6), of: p.of } : null;
}

/** "Street, Brgy. X, Town, Province", as the workbook writes an address. */
export const addressOf = ({ street, barangay, town, province }) =>
  [street, barangay && (/^(brgy|barangay)\b/i.test(barangay) ? barangay : `Brgy. ${barangay}`), town, province].map((x) => String(x || "").trim()).filter(Boolean).join(", ");
