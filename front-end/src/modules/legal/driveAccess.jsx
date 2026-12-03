import { useEffect, useRef, useState } from "react";
import { Alert, Button, Input, Modal, Space, Tag, Tooltip, Typography } from "antd";
import { GoogleOutlined } from "@ant-design/icons";
import { useQueryClient } from "@tanstack/react-query";
import { message } from "../../shared/feedback";
import { setDriveEmail } from "./legalService";
import { LEGAL_META_KEY, useLegalMetaCore } from "./legalMetaCore";

const { Paragraph } = Typography;

// ---------------------------------------------------------------------------
// The case folders on Google Drive, opened with the legal user's own Google
// account (3 Dec 2026).
//
// The folders are shared to the Legal unit's staff by their Google accounts,
// and a browser signed in to several opens a link with the first — which is
// often not the one the folder is shared to ("You need access"). So the
// first time a legal user opens a folder they give the Google email they use
// for the unit's Drive; it is kept on their account, and every folder opens
// with it (Drive's authuser=…). It can be changed at any time.
//
//   openDrive(url)        open a folder (asks for the email the first time)
//   <DriveGate />         mounted once, for the Legal Docket's pages
//   <DriveAccountChip />  the account folders open with, and Change
// ---------------------------------------------------------------------------

const OPEN = "legal:open-drive";
const ACCOUNT = "legal:drive-account";
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** The link opened as `email`'s Google account. */
export function driveHref(url, email) {
  if (!url || !email) return url;
  try {
    const u = new URL(url);
    if (!/(^|\.)google\.com$/.test(u.hostname)) return url;
    u.searchParams.set("authuser", email);
    return u.toString();
  } catch {
    return url;
  }
}

/** Open a Drive link with the legal user's Google account (asked for once). */
export const openDrive = (url) => window.dispatchEvent(new CustomEvent(OPEN, { detail: { url } }));
/** Ask for (or change) the Google account. */
export const changeDriveAccount = () => window.dispatchEvent(new CustomEvent(ACCOUNT));

/** Click props for a Drive link: it opens through openDrive; a middle-click still opens it plainly. */
export const driveLinkProps = (url) => ({
  href: url,
  target: "_blank",
  rel: "noopener noreferrer",
  onClick: (e) => {
    e.preventDefault();
    e.stopPropagation();
    openDrive(url);
  },
  onDoubleClick: (e) => e.stopPropagation(),
});

/** The one dialog behind openDrive and changeDriveAccount. */
export function DriveGate({ enabled = true }) {
  const { meta } = useLegalMetaCore({ enabled });
  const queryClient = useQueryClient();
  const [ask, setAsk] = useState(null); // { url? }
  const [email, setEmail] = useState("");
  const [saving, setSaving] = useState(false);
  const known = meta?.driveEmail || "";
  const knownRef = useRef(known);
  knownRef.current = known;

  useEffect(() => {
    if (!enabled) return undefined;
    const onOpen = (e) => {
      const url = e.detail?.url;
      if (!url) return;
      // Opened at once, in the click: a window opened later is blocked by the browser.
      if (knownRef.current) window.open(driveHref(url, knownRef.current), "_blank", "noopener,noreferrer");
      else {
        setEmail("");
        setAsk({ url });
      }
    };
    const onAccount = () => {
      setEmail(knownRef.current);
      setAsk({});
    };
    window.addEventListener(OPEN, onOpen);
    window.addEventListener(ACCOUNT, onAccount);
    return () => {
      window.removeEventListener(OPEN, onOpen);
      window.removeEventListener(ACCOUNT, onAccount);
    };
  }, [enabled]);

  const save = async (clear = false) => {
    const value = clear ? "" : email.trim().toLowerCase();
    if (!clear && !EMAIL_RE.test(value)) return message.error("Give the Google email you use for the Legal unit's Drive.");
    setSaving(true);
    try {
      await setDriveEmail(value);
      queryClient.setQueryData(LEGAL_META_KEY, (old) => (old ? { ...old, driveEmail: value } : old));
      knownRef.current = value;
      message.success(value ? `Case folders open as ${value}.` : "The Google account was cleared.");
      const url = ask?.url;
      setAsk(null);
      if (url && value) window.open(driveHref(url, value), "_blank", "noopener,noreferrer");
    } catch (e) {
      message.error(e?.response?.data?.message || "The Google account could not be saved.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      className="lg-modal"
      open={Boolean(ask)}
      onCancel={() => setAsk(null)}
      title={
        <Space>
          <GoogleOutlined />
          Your Google account for the case folders
        </Space>
      }
      footer={
        <Space>
          {known && (
            <Button onClick={() => save(true)} loading={saving}>
              Clear
            </Button>
          )}
          <Button onClick={() => setAsk(null)}>Cancel</Button>
          <Button type="primary" icon={<GoogleOutlined />} loading={saving} onClick={() => save(false)}>
            {ask?.url ? "Save and open the folder" : "Save"}
          </Button>
        </Space>
      }
      destroyOnHidden
    >
      <Paragraph type="secondary">
        The case folders are on Google Drive, shared to the Legal unit&rsquo;s staff by their Google accounts. Give the email of the account the folders are shared to: every folder will open with it, even when your browser is signed in to other Google accounts too.
      </Paragraph>
      <Input autoFocus size="large" prefix={<GoogleOutlined />} placeholder="name@gmail.com" value={email} onChange={(e) => setEmail(e.target.value)} onPressEnter={() => save(false)} />
      <Alert
        style={{ marginTop: 12 }}
        type="info"
        showIcon
        message="Not signed in to it in this browser yet?"
        description="Google asks you to sign in to that account the first time. A folder not yet shared to it shows Request access: send the request, and the folder's owner shares it."
      />
    </Modal>
  );
}

/** The Google account folders open with, and Change. */
export function DriveAccountChip({ compact = false }) {
  const { meta } = useLegalMetaCore();
  const email = meta?.driveEmail;
  return (
    <Tooltip title={email ? "Case folders open with this Google account" : "Give the Google account the case folders are shared to"}>
      <Tag icon={<GoogleOutlined />} color={email ? "blue" : "default"} className="lg-drive-chip" onClick={changeDriveAccount} style={{ cursor: "pointer", marginInlineEnd: 0 }}>
        {email ? (compact ? email.replace(/@.*/, "@…") : email) : "Set your Google account"}
      </Tag>
    </Tooltip>
  );
}

