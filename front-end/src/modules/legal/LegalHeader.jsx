import { AuditOutlined } from "@ant-design/icons";
import PageHeader from "../../shared/components/PageHeader";
import { LEGAL_ACCENT } from "./legalFormat";

/** The header band of a Legal Docket page: the Universe Central DB's look, in the Legal Docket's colour. */
const LegalHeader = ({ title = "Legal Docket", description, actions, extra }) => (
  <PageHeader compact accent={LEGAL_ACCENT} icon={<AuditOutlined />} title={title} description={description ?? "The Legal Services Unit's docket of cases, by year and province."} actions={actions} extra={extra} />
);

export default LegalHeader;
