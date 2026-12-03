import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Button, Card, Carousel, Empty, Modal, Tabs, Tag, Tooltip, Typography } from "antd";
import {
  AppstoreOutlined,
  CalendarOutlined,
  CheckCircleFilled,
  CloudSyncOutlined,
  DatabaseOutlined,
  FilePdfOutlined,
  GiftOutlined,
  LinkOutlined,
  NotificationOutlined,
  RocketOutlined,
  SafetyCertificateOutlined,
  SoundOutlined,
  TableOutlined,
} from "@ant-design/icons";
import { useQuery } from "@tanstack/react-query";
import { API_BASE_URL } from "../../../config/api";
import { RELEASE_NOTES } from "../../releaseNotes";
import { RELEASE } from "../../appVersion";
import { useHolidayOn } from "../../../components/holiday/useHolidayOn";
import { usePrefersReducedMotion } from "../../../components/holiday/useHolidaySeason";
import "./bulletincard.css";

const { Text, Paragraph } = Typography;

// The header's snow: the sider's snowfall (components/holiday/HolidayDecor),
// fetched only in season.
const Snowfall = lazy(() => import("react-snowfall"));

// ---------------------------------------------------------------------------
// The Bulletin (1 Dec 2026): announcements and version updates, each on a tab
// of its own, as tiles in a carousel — an icon, the subject, a line under it,
// and the date. A tile opens its window: the whole announcement, or what the
// release brought, point by point.
//
// Version updates come with the application (shared/releaseNotes.js), one per
// release; the one running now is marked. Announcements are the postings an
// account may read (GET /api/postings, the Universe Central DB's bulletin);
// an account that may not read them sees the version updates.
//
// From December 1 to January 6 (and while the switch is on) it dresses for
// Christmas: a string of lights along its top and the greeting in its header
// (components/holiday).
// ---------------------------------------------------------------------------

const ICONS = {
  database: <DatabaseOutlined />,
  link: <LinkOutlined />,
  pdf: <FilePdfOutlined />,
  cloud: <CloudSyncOutlined />,
  table: <TableOutlined />,
  gift: <GiftOutlined />,
  window: <AppstoreOutlined />,
  legal: <SafetyCertificateOutlined />,
  rocket: <RocketOutlined />,
  announcement: <SoundOutlined />,
};

// The tiles' colours, in turn.
const TONES = ["blue", "cyan", "geekblue", "purple", "green", "orange", "magenta", "volcano"];
// Tiles to a slide: two, or — when the card fills the space beside the
// dashboard's header and tiles (`fill`, on a wide screen) — as many as its
// height holds, one at the least and three at the most. The tiles of a slide
// share its height, so the card ends level with the tiles beside it.
const TILE_HEIGHT = 70; // the smallest a tile is drawn: one line of subtitle
const SLIDE_GAP = 8;
const DOTS = 20; // the slide's padding: 2px over the tiles, 18px under them for the dots
const WIDE = "(min-width: 1200px)"; // where the card sits beside the tiles (antd xl)

/**
 * A string of Christmas lights along the card's top edge: round bulbs, a bulb
 * every 30px whatever the card's width (the shared garland is one drawing
 * stretched to the width, so on a narrow card its bulbs were squashed and the
 * card's clipping cut it in half), each twinkling in turn.
 */
function BulletinLights() {
  return (
    <div className="bl-lights" aria-hidden="true">
      {Array.from({ length: 48 }, (_, i) => (
        <span key={i} className={`bl-bulb bl-bulb-${i % 4}`} style={{ "--bl-delay": `${((i * 7) % 10) * 0.18}s` }} />
      ))}
    </div>
  );
}

/**
 * Snow falling across the header, as in the sider: flakes of different sizes
 * drifting on the wind (react-snowfall, a canvas the size of the header). Not
 * drawn when the device asks for reduced motion.
 */
function HeaderSnow() {
  const reducedMotion = usePrefersReducedMotion();
  if (reducedMotion) return null;
  return (
    <span className="bl-head-snow" aria-hidden="true">
      <Suspense fallback={null}>
        <Snowfall snowflakeCount={28} radius={[0.6, 2.2]} speed={[0.3, 1]} wind={[-0.4, 0.9]} color="rgba(255, 255, 255, 0.9)" />
      </Suspense>
    </span>
  );
}

/**
 * How many tiles fit the height of the element `ref` points to, watched as it
 * changes. Only on a wide screen: stacked under the tiles, the card's height
 * comes from its tiles, so there is nothing to measure.
 */
function useTilesThatFit(ref, enabled, fallback) {
  const [count, setCount] = useState(fallback);
  const [wide, setWide] = useState(() => typeof window !== "undefined" && !!window.matchMedia?.(WIDE).matches);
  useEffect(() => {
    const mq = window.matchMedia?.(WIDE);
    if (!mq) return undefined;
    const onChange = () => setWide(mq.matches);
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, []);
  const on = enabled && wide;
  useEffect(() => {
    const el = ref.current;
    if (!on || !el || typeof ResizeObserver === "undefined") return undefined;
    const measure = () => {
      const navEl = el.querySelector(".ant-tabs-nav");
      const nav = navEl ? navEl.offsetHeight + (parseFloat(getComputedStyle(navEl).marginBottom) || 0) : 0;
      const room = el.clientHeight - nav - DOTS;
      setCount(Math.max(1, Math.min(3, Math.floor((room + SLIDE_GAP) / (TILE_HEIGHT + SLIDE_GAP)))));
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [ref, on]);
  return on ? count : fallback;
}

const when = (iso) => {
  const d = iso ? new Date(iso) : null;
  return d && !Number.isNaN(d.getTime())
    ? d.toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
        year: "numeric",
      })
    : "";
};
const plain = (html) =>
  String(html || "")
    .replace(/<br\s*\/?>|<\/p>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n\n")
    .trim();

/** Announcements this account may read; none when it may not. */
async function fetchAnnouncements() {
  try {
    const res = await fetch(`${API_BASE_URL}/api/postings`, {
      credentials: "include",
    });
    if (!res.ok) return [];
    const list = await res.json();
    return (Array.isArray(list) ? list : [])
      // Live, and not past its "show until" date (Post to Bulletin).
      .filter((p) => p.status === "active" && !(p.expiresAt && new Date(p.expiresAt) < new Date()))
      .map((p) => {
        const text = plain(p.content || p.message || p.description);
        return {
          id: `post-${p._id}`,
          kind: "announcement",
          icon: "announcement",
          title: p.title || p.subject || "Announcement",
          subtitle: text.replace(/\s+/g, " ").slice(0, 160),
          body: text,
          author: p.postedBy || p.createdBy || null,
          date: p.createdDate || p.createdAt,
        };
      })
      .sort((a, b) => new Date(b.date) - new Date(a.date));
  } catch {
    return [];
  }
}

function Tile({ item, tone, onOpen }) {
  const current = item.kind === "release" && item.version === RELEASE;
  return (
    <button type="button" className={`bl-tile bl-tone-${tone}`} onClick={() => onOpen(item, tone)}>
      <span className="bl-icon" aria-hidden="true">
        {ICONS[item.icon] || <NotificationOutlined />}
      </span>
      <span className="bl-body">
        <span className="bl-title">{item.title}</span>
        {item.subtitle && <span className="bl-subtitle">{item.subtitle}</span>}
        <span className="bl-meta">
          {item.kind === "release" ? (
            <Tag color={current ? "green" : "blue"} bordered={false}>
              {current ? `${item.version} · current` : item.version}
            </Tag>
          ) : (
            <Tag color="gold" bordered={false}>
              Announcement
            </Tag>
          )}
          <span className="bl-date">{when(item.date)}</span>
        </span>
      </span>
    </button>
  );
}

function TileCarousel({ items, onOpen, empty, perSlide = 2 }) {
  if (!items.length) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={empty} className="bl-empty" />;
  const slides = [];
  for (let i = 0; i < items.length; i += perSlide) slides.push(items.slice(i, i + perSlide));
  const many = slides.length > 1;
  return (
    <Carousel autoplay={many} autoplaySpeed={7000} pauseOnHover dots={many ? { className: "bl-dots" } : false} className={`bl-carousel${many ? "" : " bl-single"}`}>
      {slides.map((slide, si) => (
        <div key={si}>
          <div className={`bl-slide bl-rows-${perSlide}`} style={{ "--bl-rows": perSlide }}>
            {slide.map((item, ti) => (
              <Tile key={item.id} item={item} tone={TONES[(si * perSlide + ti) % TONES.length]} onOpen={onOpen} />
            ))}
          </div>
        </div>
      ))}
    </Carousel>
  );
}

/** A tile's window: the announcement in full, or what the release brought. */
function BulletinWindow({ open, item, tone, holiday, onClose }) {
  const current = item?.kind === "release" && item.version === RELEASE;
  return (
    <Modal open={open} onCancel={onClose} footer={null} width={560} centered className={`bl-window${holiday ? " is-holiday" : ""}`} destroyOnHidden title={null}>
      {item && (
        <div className={`bl-window-inner bl-tone-${tone}`}>
          {holiday && <BulletinLights />}
          <div className="bl-window-head">
            <span className="bl-window-icon" aria-hidden="true">
              {ICONS[item.icon] || <NotificationOutlined />}
            </span>
            <div className="bl-window-heading">
              <div className="bl-window-kicker">{item.kind === "release" ? "Version update" : "Announcement"}</div>
              <div className="bl-window-title">{item.title}</div>
              <div className="bl-window-meta">
                {item.kind === "release" ? (
                  <Tag color={current ? "green" : "blue"} bordered={false}>
                    {current ? `${item.version} · running now` : item.version}
                  </Tag>
                ) : (
                  <Tag color="gold" bordered={false}>
                    Announcement
                  </Tag>
                )}
                <span className="bl-window-date">
                  <CalendarOutlined /> {when(item.date)}
                </span>
              </div>
            </div>
          </div>

          <div className="bl-window-body">
            {item.kind === "release" ? (
              <>
                <Paragraph className="bl-window-lead">{item.subtitle}</Paragraph>
                {item.details?.length > 0 && (
                  <>
                    <div className="bl-window-section">What&apos;s new</div>
                    <ul className="bl-window-list">
                      {item.details.map((d) => (
                        <li key={d}>
                          <CheckCircleFilled className="bl-window-check" />
                          <span>{d}</span>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </>
            ) : (
              <>
                {String(item.body || item.subtitle || "")
                  .split(/\n{2,}/)
                  .map((para, i) => (
                    <Paragraph key={i} className={i === 0 ? "bl-window-lead" : undefined}>
                      {para}
                    </Paragraph>
                  ))}
                {item.author && <Text type="secondary">Posted by {item.author}</Text>}
              </>
            )}
          </div>

          <div className="bl-window-foot">
            {holiday && <span className="bl-window-greeting">Maligayang Pasko at Manigong Bagong Taon!</span>}
            <Button type="primary" onClick={onClose}>
              Close
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}

/**
 * `compact`: no tabs — announcements, then the version updates, in one
 * carousel.
 *
 * `fill`: on a wide screen the card takes the height of the space it is in
 * (a `.bl-slot` column: the dashboard's upper right, beside its header and
 * tiles), top and bottom level with them, and shows as many tiles to a slide
 * as that height holds. Stacked on a narrow screen it is an ordinary card.
 */
const BulletinCard = ({ fill = false, compact = false }) => {
  const room = useRef(null);
  const perSlide = useTilesThatFit(room, fill, 2);
  const holiday = useHolidayOn();
  const announcements = useQuery({
    queryKey: ["bulletin", "announcements"],
    queryFn: fetchAnnouncements,
    staleTime: 5 * 60 * 1000,
    retry: false,
  });
  const [opened, setOpened] = useState(null); // { item, tone }
  const [tab, setTab] = useState(null);

  const releases = useMemo(
    () =>
      RELEASE_NOTES.map((r) => ({
        ...r,
        id: `rel-${r.version}`,
        kind: "release",
      })),
    [],
  );
  const posts = announcements.data || [];
  // Announcements first when there are any; otherwise the version updates.
  const activeTab = tab || (posts.length ? "announcements" : "updates");
  const open = (item, tone) => setOpened({ item, tone });

  const cardClass = `bl-card${fill ? " bl-fill" : ""}${compact ? " bl-compact" : ""}${holiday ? " holiday-card is-holiday" : ""}`;
  const cardHead = (
    <>
      {holiday && <HeaderSnow />}
      <span className="bl-heading">
        <NotificationOutlined /> Bulletin
      </span>
    </>
  );
  // In season the header carries the greeting (the garland hangs over it).
  const cardExtra = holiday ? (
    <Tooltip title="Season's greetings from EMB Region III">
      <span className="bl-extra-greeting">
        <GiftOutlined /> Maligayang Pasko!
      </span>
    </Tooltip>
  ) : (
    <Tooltip title="The version running now">
      <Tag color="green" bordered={false} style={{ marginInlineEnd: 0 }}>
        {RELEASE}
      </Tag>
    </Tooltip>
  );

  // --- Compact mode: no tabs, announcements then releases ---------------------
  if (compact) {
    // All items in one list so the carousel cycles through everything continuously.
    const allItems = [...posts, ...releases];
    return (
      <Card className={cardClass} title={cardHead} extra={cardExtra}>
        {holiday && <BulletinLights />}
        <div className="bl-feed" ref={room}>
          <TileCarousel items={allItems} onOpen={open} empty="Nothing to show yet." perSlide={perSlide} />
        </div>
        <BulletinWindow open={Boolean(opened)} item={opened?.item} tone={opened?.tone} holiday={holiday} onClose={() => setOpened(null)} />
      </Card>
    );
  }

  // --- Full mode: tabbed carousel -----------------------------------------
  return (
    <Card className={cardClass} title={cardHead} extra={cardExtra}>
      {holiday && <BulletinLights />}
      <div className="bl-feed bl-tabs-wrap" ref={room}>
        <Tabs
          size="small"
          activeKey={activeTab}
          onChange={setTab}
          className="bl-tabs"
          items={[
            {
              key: "announcements",
              label: (
                <span>
                  <SoundOutlined /> Announcements {posts.length > 0 && <span className="bl-count">{posts.length}</span>}
                </span>
              ),
              children: <TileCarousel items={posts} onOpen={open} empty="No announcements right now." perSlide={perSlide} />,
            },
            {
              key: "updates",
              label: (
                <span>
                  <RocketOutlined /> Version updates <span className="bl-count">{releases.length}</span>
                </span>
              ),
              children: <TileCarousel items={releases} onOpen={open} empty="No version updates yet." perSlide={perSlide} />,
            },
          ]}
        />
      </div>
      <BulletinWindow open={Boolean(opened)} item={opened?.item} tone={opened?.tone} holiday={holiday} onClose={() => setOpened(null)} />
    </Card>
  );
};

export default BulletinCard;
