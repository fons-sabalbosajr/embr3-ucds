import { useMemo } from "react";
import { useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import ContentLoading from "../../shared/components/ContentLoading";
import ErrorCard from "../../shared/components/ErrorCard";
import CustomTable from "../ucds/custom/CustomTable";
import { legalTableService, listTables } from "./legalService";
import LegalHeader from "./LegalHeader";
import "./legal.css";

// ---------------------------------------------------------------------------
// A table the Legal unit added to a year container (3 Dec 2026): the
// Universe Central DB's own table editor (ucds/custom/CustomTable), on the
// Legal Docket's store (server modules/legal/services/tables.js).
// ---------------------------------------------------------------------------

export default function LegalTablePage() {
  const { year: y, id } = useParams();
  const year = Number(y);
  const { data: items, isLoading } = useQuery({ queryKey: ["legal", "tables", year], queryFn: () => listTables(year) });
  const service = useMemo(() => legalTableService(year), [year]);
  if (isLoading) return <ContentLoading />;
  const item = items?.find((t) => t.id === id);
  if (!item) return <ErrorCard kind="notfound" code="404" title={`No such table in the ${year} Legal Docket`} description="Pick a table from the year's list in the sidebar." />;
  return (
    <div className="province-container-card lg-page">
      <LegalHeader title={`${item.label} — ${year}`} description={`A table of the Legal Docket's ${year} container, made by ${item.createdBy || "someone"}.`} />
      <CustomTable key={id} id={id} label={item.label} service={service} cacheKey={`legal-${year}`} />
    </div>
  );
}
