/* eslint-disable react/prop-types -- the application does not use PropTypes */
import { useEffect, useState } from "react";
import { Avatar } from "antd";
import DefaultAvatar from "../../components/DefaultAvatar";
import { API_BASE_URL } from "../../config/api";

// ---------------------------------------------------------------------------
// A person's avatar (2 Dec 2026): their photo, or — with no photo, or a photo
// that will not load — their initials on their own colour (DefaultAvatar),
// never a blank circle. With `status`, a dot at the lower right, as Facebook
// shows it: green while they are active, gray when they are not, ringed in
// the surface colour so it reads as its own mark over the photo.
// ---------------------------------------------------------------------------

const DOT = { active: "#31a24c", away: "#8a8d91" };

export default function UserAvatar({ name, src, size = 36, status = null, title }) {
  const [broken, setBroken] = useState(false);
  const url = src ? (/^(https?:|data:|blob:)/.test(src) ? src : `${API_BASE_URL}${src}`) : null;
  // A new photo gets its own chance to load.
  useEffect(() => setBroken(false), [url]);

  const face =
    url && !broken ? (
      <Avatar
        src={url}
        size={size}
        alt={name || ""}
        title={title ?? name}
        style={{ flex: "none" }}
        // Returning false keeps antd from showing an empty circle; the initials take over.
        onError={() => {
          setBroken(true);
          return false;
        }}
      />
    ) : (
      <DefaultAvatar name={name} size={size} title={title} />
    );

  if (!status) return face;
  const dot = Math.max(10, Math.round(size * 0.3));
  return (
    <span style={{ position: "relative", display: "inline-flex", flex: "none" }}>
      {face}
      <span
        role="img"
        aria-label={status === "active" ? "Active now" : "Not active"}
        style={{
          position: "absolute",
          right: -1,
          bottom: -1,
          width: dot,
          height: dot,
          borderRadius: "50%",
          background: DOT[status] || DOT.away,
          // The ring: the card's own colour, so the dot sits apart from the photo in either theme.
          boxShadow: "0 0 0 2px var(--ant-color-bg-container, #fff)",
          transition: "background-color 0.3s ease",
        }}
      />
    </span>
  );
}
