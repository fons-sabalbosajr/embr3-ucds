import { Navigate } from "react-router-dom";
import ContentLoading from "../../shared/components/ContentLoading";
import ErrorCard from "../../shared/components/ErrorCard";
import { useLegalMeta } from "./useLegalMeta";

/** /e-universe/legal: the latest year's dashboard. */
export default function LegalHome() {
  const { meta, isLoading, error } = useLegalMeta();
  if (isLoading) return <ContentLoading />;
  if (error || !meta) return <ErrorCard title="The Legal Docket could not be loaded." description={error?.response?.data?.message} />;
  const latest = meta.years[meta.years.length - 1]?.year;
  return <Navigate to={`/e-universe/legal/${latest}/dashboard`} replace />;
}
