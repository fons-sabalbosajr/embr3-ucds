import React, { useState } from "react";
import { Alert, Form, Input, Button, Radio, Select } from "antd";
import { Link, useNavigate } from "react-router-dom";
import axios from "axios";
import { modal } from "./shared/feedback";
import { API_BASE_URL } from "./config/api";
import { ROUTES } from "./config/routes";
import AuthShell, { AuthError } from "./components/AuthShell";
import VeraChat from "./modules/vera/VeraChat";

// The request is recorded and the notification emails are sent by the server.
// This page used to send the administrator's email itself through EmailJS
// from the browser, which meant a public key in the bundle, a second mail
// system to configure, and — because it was never configured — a
// "Configuration Error" dialog for everyone who registered.
//
// Legal (14 Dec 2026): the Legal Services Unit asks for the Legal Docket
// System and its own ERMS in one request. The Developer approves it as an
// ERMS User of the Legal Services Unit and sets the Docket access.

// The systems a person may ask for, three abreast: a name and what it is for.
const SYSTEM_CHOICES = [
  { value: "ucds", label: "UCDS", hint: "Planning" },
  { value: "erms", label: "ERMS", hint: "Records" },
  { value: "legal", label: "Legal", hint: "Docket & ERMS" },
];

const Register = () => {
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState(null);
  const navigate = useNavigate();

  const onFinish = async (values) => {
    setIsLoading(true);
    setError(null);
    try {
      const response = await axios.post(
        `${API_BASE_URL}/register`,
        {
          name: values.name.trim(),
          division: values.division.trim(),
          position: values.position.trim(),
          email: values.email.trim(),
          system: values.system,
          ermsUnit: values.system === "erms" ? values.ermsUnit : values.system === "legal" ? "legal" : undefined,
        },
        { withCredentials: true }
      );

      if (response.status === 201) {
        modal.success({
          title: "Request submitted",
          content:
            "Your access request has been sent to the Developer for approval. " +
            "You will receive your sign-in details by email once it is approved.",
          okText: "Back to sign in",
          onOk: () => navigate(ROUTES.login),
        });
      } else {
        setError("The request could not be submitted. Please try again later.");
      }
    } catch (err) {
      console.error("Error response:", err.response);
      setError(
        err.response?.data?.error || "An unexpected error occurred. Please try again later."
      );
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <AuthShell
      assistant={<VeraChat variant="public" />}
      width={460}
      title="Request access"
      intro="Accounts are issued to EMB Region III personnel. Tell us who you are and which system you need; the Developer approves each request."
      footer={
        <>
          Already have an account? <Link to={ROUTES.login}>Sign in</Link>
        </>
      }
    >
      <AuthError>{error}</AuthError>

      <Form layout="vertical" onFinish={onFinish} requiredMark={false}>
        <Form.Item
          name="name"
          label="Full name"
          rules={[{ required: true, whitespace: true, message: "Enter your full name." }]}
        >
          <Input size="large" placeholder="e.g. Juan D. dela Cruz" autoComplete="name" autoFocus />
        </Form.Item>

        <Form.Item
          name="division"
          label="Division / Section"
          rules={[{ required: true, whitespace: true, message: "Enter your division or section." }]}
        >
          <Input size="large" placeholder="e.g. Clearance and Permitting Division" />
        </Form.Item>

        <Form.Item
          name="position"
          label="Position"
          rules={[{ required: true, whitespace: true, message: "Enter your position." }]}
        >
          <Input size="large" placeholder="e.g. Environmental Management Specialist II" autoComplete="organization-title" />
        </Form.Item>

        <Form.Item
          name="system"
          label="System you need"
          extra="The Developer approves the request and sets up the access."
          rules={[{ required: true, message: "Choose the system you need." }]}
        >
          <Radio.Group optionType="button" buttonStyle="solid" style={{ display: "flex" }}>
            {SYSTEM_CHOICES.map((c) => (
              <Radio.Button
                key={c.value}
                value={c.value}
                style={{ flex: 1, textAlign: "center", height: "auto", lineHeight: 1.3, padding: "6px 4px" }}
              >
                <div style={{ fontWeight: 600 }}>{c.label}</div>
                <div style={{ fontSize: 12 }}>{c.hint}</div>
              </Radio.Button>
            ))}
          </Radio.Group>
        </Form.Item>

        <Form.Item noStyle shouldUpdate={(a, b) => a.system !== b.system}>
          {({ getFieldValue }) =>
            getFieldValue("system") === "erms" ? (
              <Form.Item
                name="ermsUnit"
                label="ERMS unit"
                extra="Legal Services Unit staff: choose Legal above, for the Docket and ERMS together."
                rules={[{ required: true, message: "Choose the unit you work in." }]}
              >
                <Select
                  size="large"
                  placeholder="Choose your unit"
                  options={[
                    { value: "records", label: "Records Unit" },
                    { value: "laboratory", label: "Laboratory Unit" },
                  ]}
                />
              </Form.Item>
            ) : getFieldValue("system") === "legal" ? (
              <Alert
                type="info"
                showIcon
                style={{ marginBottom: 24 }}
                message="For the Legal Services Unit"
                description="One request covers the Legal Docket System and the Legal Services Unit's ERMS. The Developer approves both and sets what you may do in the Docket."
              />
            ) : null
          }
        </Form.Item>

        <Form.Item
          name="email"
          label="Email address"
          extra="Your account details will be sent here."
          rules={[
            { required: true, message: "Enter your email address." },
            { type: "email", message: "Enter a valid email address." },
          ]}
        >
          <Input size="large" placeholder="name@denr.gov.ph" autoComplete="email" inputMode="email" />
        </Form.Item>

        <Form.Item>
          <Button type="primary" htmlType="submit" block size="large" loading={isLoading}>
            {isLoading ? "Submitting…" : "Submit request"}
          </Button>
        </Form.Item>
      </Form>
    </AuthShell>
  );
};

export default Register;
