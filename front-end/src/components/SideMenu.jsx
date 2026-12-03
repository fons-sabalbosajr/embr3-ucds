import React, { useState, useEffect, useContext, useRef } from "react";
import { APP_VERSION, RELEASE } from "../shared/appVersion";
import { Layout, Menu, Button, Tooltip, Tag } from "antd";
import {
  DashboardFilled,
  DatabaseFilled,
  LockOutlined,
  SettingFilled,
  MedicineBoxFilled,
  ReconciliationFilled,
  CaretLeftOutlined,
  CaretRightOutlined,
  FolderOpenOutlined,
  FileProtectOutlined,
  AuditOutlined,
  CloudUploadOutlined,
  ExperimentOutlined,
  ToolOutlined,
  DashboardOutlined,
  FileSearchOutlined,
  MailOutlined,
  InboxOutlined,
  BarChartOutlined,
  SettingOutlined,
  FileTextOutlined,
  FireOutlined,
  FileAddOutlined,
  PlusOutlined,
} from "@ant-design/icons";
import { Link, useNavigate, useLocation } from "react-router-dom";
import { HolidayGarland, HolidaySiderLayer } from "./holiday/HolidayDecor";
import { useHolidayOn } from "./holiday/useHolidayOn";
// Known boundary debt: the shared layout drives province selection, but the
// province state lives in a UCDS-owned context that also fetches the register.
// The fix is to lift "currently selected province" into shared navigation state
// and leave the data fetching in UCDS. Tracked in docs/UNIFICATION-PLAN.md.
// eslint-disable-next-line no-restricted-imports
import { DataContext } from "../modules/ucds/province/DataContext";
import {
  initializeSocket,
  emitJoinProvince,
  emitLeaveProvince,
  onSocketConnect,
  // onSocketDisconnect, // If needed
} from "../api/socketService"; // Import socket service
import Logo from "./Logo";
import MenuItemModal from "./MenuItemModal";
import { useYear } from "../context/YearContext";
import { API_BASE_URL } from "../config/api";
import { message } from "../shared/feedback";
import { useErmsAvailability } from "../shared/ermsAvailability";
import { ROUTES } from "../config/routes";
import { sortSubmenus } from "./menuSort";
import "./sidemenu.css";

const { Sider } = Layout;

// `key` matches the per-province grant on the user account; `value` is the
// province as written in the register and in the route. These were previously
// two parallel lists kept in sync by array position, so that the sidebar could
// read permissions[i + 5] to decide whether to show province i.
const PROVINCE_MENU = [
  { key: "aurora", value: "Aurora" },
  { key: "bataan", value: "Bataan" },
  { key: "bulacan", value: "Bulacan" },
  { key: "nuevaEcija", value: "Nueva_Ecija" },
  { key: "pampanga", value: "Pampanga" },
  { key: "tarlac", value: "Tarlac" },
  { key: "zambales", value: "Zambales" },
];
// The Healthcare Industries screen: the province screen over the year's
// healthcare list (see server/modules/ucds/services/healthcare.js).
const HEALTHCARE_ROUTE = "Healthcare_Industries";

/**
 * @param collapsed / setCollapsed  owned by the shell (Universe), which starts
 *                    it collapsed on a tablet and closed on a phone
 * @param mobile      a phone: the navigation is a drawer over the page — no
 *                    width of its own, a backdrop behind it, opened from the
 *                    header's menu button and closed by choosing somewhere
 */
// `legalMenu`: the Legal Docket's entry and dialog ({ item, element }), from
// its module (Universe passes it in: shared layout code imports no domain module).
const SideMenu = ({ theme, currentUser, collapsed, setCollapsed, mobile = false, legalMenu = null }) => {
  const [siderWidth, setSiderWidth] = useState(230);
  // Christmas decorations, Dec 1 – Jan 6, unless an administrator turned them off.
  const holidayOn = useHolidayOn();
  const [openKeys, setOpenKeys] = useState([]);
  const [currentProvince, setCurrentProvinceState] = useState(null);
  // Year containers and what each year's folder holds, for the Universe
  // Central DB tree. The registry is names only and is fetched once.
  const { years: yearContainers, activeYear, selectYear } = useYear();
  const [datasetRegistry, setDatasetRegistry] = useState({});
  // Items people added to a year's branch: folders and their own tables,
  // under the year or under the Monitoring Plan folder. Flat per year; the
  // tree is built while rendering.
  const [customItems, setCustomItems] = useState({});
  const [canManageMenu, setCanManageMenu] = useState(false);
  // Who may remove what: everything (Planning, administrators, the Developer —
  // the canRemoveMenuItems capability), or only what this person made.
  const [menuRemoval, setMenuRemoval] = useState({ anyone: false, me: null });
  const [menuItemsVersion, setMenuItemsVersion] = useState(0);
  // The add/rename dialog: { year, item?, parent? }.
  const [itemDialog, setItemDialog] = useState(null);

  const location = useLocation();
  // The sections open as popups while the menu is collapsed; none at first.
  const [popupKeys, setPopupKeys] = useState([]);
  useEffect(() => setPopupKeys([]), [collapsed, location.pathname]);
  // On a phone the drawer closes once somewhere is chosen.
  useEffect(() => {
    if (mobile) setCollapsed(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.pathname, location.search, mobile]);
  const navigate = useNavigate();
  const { setCurrentProvince, clearCache } = useContext(DataContext);
  const prevLocationPathnameRef = useRef(location.pathname); // To track previous path
  // Named entitlement from GET /api/auth/me. Hiding a menu item is a courtesy,
  // not a control: every route behind these links is checked again server-side.
  const capabilities = currentUser?.capabilities || {};
  const grantedProvinces = currentUser?.provinces || [];
  const canViewAdminPanel = capabilities.canViewAdminPanel === true;

  // Domain entitlement decides which business modules appear at all, so a
  // Records user is not shown the planning register and vice versa. The API
  // enforces the same boundary with requireDomain(); this only keeps the
  // sidebar honest about what the account can actually reach.
  const domains = currentUser?.domains || [];
  // Storage containers the Developer shared with this account. Present for a
  // Developer (all of them) and for a Planning or Records admin with a
  // designation; an Encoder never has any, so the entry never appears.
  const storageContainers = currentUser?.storageContainers || [];
  const hasUcds = domains.includes("ucds");
  const hasAdmin = domains.includes("admin");
  // The records share configuration is developer-only. It is a role question,
  // not a domain one — the share is infrastructure, not a business module.
  const role = currentUser?.permission ?? currentUser?.role;
  const isDeveloper = role === "developer";
  // Adds a year table from an Excel workbook (server canManageDatasets).
  const canImportExcel = ["developer", "admin", "planning"].includes(role);
  // Bumped when a table is added, renamed or removed, to read the registry again.
  const [registryVersion, setRegistryVersion] = useState(0);
  useEffect(() => {
    const onChanged = () => setRegistryVersion((v) => v + 1);
    window.addEventListener("ucds:datasets-changed", onChanged);
    return () => window.removeEventListener("ucds:datasets-changed", onChanged);
  }, []);
  const hasErms = domains.includes("erms");
  // The ERMS units this person may see (see /api/auth/me). Absent on an
  // older session: a Developer sees all three, an ERMS User the Records unit.
  const ermsUnits = Array.isArray(currentUser?.ermsUnits) && currentUser.ermsUnits.length
    ? currentUser.ermsUnits
    : isDeveloper ? ["records", "legal", "laboratory"] : role === "records" ? ["records"] : [];
  const visibleProvinces = PROVINCE_MENU.filter((p) =>
    grantedProvinces.includes(p.key)
  ).map((p) => p.value);

  // The main Dashboard: the planning dashboard for anyone with the Universe
  // Central DB, otherwise the person's ERMS unit dashboard — a Records clerk
  // has no planning dashboard to see, so theirs is the first item rather
  // than an entry inside the ERMS section.
  const ermsHome = ermsUnits.includes("records") || !ermsUnits.length
    ? "/e-universe/erms/dashboard"
    : `/e-universe/erms/${ermsUnits[0]}/dashboard`;
  const mainDashboard = hasUcds ? "/e-universe/dashboard" : hasErms ? ermsHome : null;
  // Whether a unit's own Dashboard entry is already the main one above.
  const unitDashboardIsMain = (path) => mainDashboard === path;
  // The unit whose upload is a main entry of its own: the person's unit, or
  // Records when they see it. Another unit's upload sits in its section.
  // Units taken down for maintenance (Admin Settings › System › ERMS Units):
  // greyed out for everyone but the Developer, who keeps their links.
  const availability = useErmsAvailability({ enabled: hasErms });
  const unitClosed = (u) => availability.isDown(u) && !isDeveloper;
  const maintenanceTag = <Tag color="warning" style={{ marginInlineStart: 6, fontSize: 10, lineHeight: "16px", paddingInline: 4 }}>maintenance</Tag>;
  // The Developer's open section of a down unit: a small wrench, which leaves the section's arrow room.
  const maintenanceMark = (
    <Tooltip title="Down for maintenance — only you can open it">
      <ToolOutlined style={{ color: "#faad14", marginInlineStart: 6, fontSize: 12 }} aria-label="down for maintenance" />
    </Tooltip>
  );
  const closedSection = (key, icon, name) => ({
    key,
    icon,
    disabled: true,
    label: (
      <Tooltip title={availability.units[key.replace(/^erms-?/, "") || "records"]?.reason || "Temporarily unavailable"} placement="right">
        <div className="menu-label-wrapper main">ERMS · {name}{maintenanceTag}</div>
      </Tooltip>
    ),
  });
  const uploadUnit = (() => {
    const open = ermsUnits.filter((u) => !unitClosed(u));
    return hasErms && open.length ? (open.includes("records") ? "records" : open[0]) : null;
  })();
  const uploadPath = (u) => (u === "records" ? "/e-universe/erms/records?new=1" : `/e-universe/erms/${u}/documents?upload=1`);

  // A unit's settings page has one menu entry and a tab per section in the
  // path (…/settings/privacy); the entry stays lit on every tab.
  const selectedKey = location.pathname.replace(/^(\/e-universe\/erms(?:\/[a-z]+)?\/settings)\/[^/]+$/, "$1");

  // Navigating opens the section the page lives in, added to whatever is
  // already open — it never folds anything away. Clicking a province, a
  // dataset, a year's + or another section used to collapse the Universe
  // Central DB tree under the click (and a year switch reset it entirely).
  useEffect(() => {
    const path = location.pathname;
    let needed = [];
    if (/^\/e-universe\/(province|datasets|custom|report|vera-check)(\/|$)/.test(path)) {
      needed = ["ucds-db", `year-${activeYear}`, ...(path.startsWith("/e-universe/province/") ? [`year-${activeYear}-monitoring`] : [])];
    } else if (path.startsWith("/e-universe/legal")) {
      // The Legal Docket: its section, the page's year, and Provinces for a province's cases.
      const m = /^\/e-universe\/legal\/(\d{4})\//.exec(path);
      needed = m ? ["legal-docket", `legal-year-${m[1]}`, ...(/\/cases\/(?!all)/.test(path) ? [`legal-year-${m[1]}-provinces`] : [])] : ["legal-docket"];
    } else if (path.startsWith("/e-universe/erms/messages")) {
      needed = [];
    } else if (flatErms && /^\/e-universe\/erms(\/[a-z]+)?\/settings(\/|$)/.test(path)) {
      // An ERMS User's unit settings are under Settings, beside General.
      needed = ["settings"];
    } else if (path.startsWith("/e-universe/erms/legal") || path.startsWith("/e-universe/erms/upload-tally/legal")) {
      needed = ["erms-legal"];
    } else if (path.startsWith("/e-universe/erms/laboratory") || path.startsWith("/e-universe/erms/upload-tally/laboratory")) {
      needed = ["erms-laboratory"];
    } else if (path.startsWith("/e-universe/erms/")) {
      needed = ["erms"];
    } else if (path.startsWith("/e-universe/settings/")) {
      needed = ["settings"];
    } else if (path.startsWith("/e-universe/admin/")) {
      needed = ["admin"];
    }
    if (needed.length) setOpenKeys((prev) => [...new Set([...prev, ...needed])]);
  }, [location.pathname, activeYear, mainDashboard]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!hasUcds) return undefined;
    let cancelled = false;
    fetch(`${API_BASE_URL}/api/ucds/datasets/registry`, { credentials: "include" })
      .then((r) => (r.ok ? r.json() : { years: [] }))
      .then((body) => {
        if (cancelled) return;
        const map = {};
        for (const y of body.years || []) map[y.year] = y.datasets || [];
        setDatasetRegistry(map);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [hasUcds, registryVersion]);

  useEffect(() => {
    if (!hasUcds) return undefined;
    let cancelled = false;
    fetch(`${API_BASE_URL}/api/ucds/menu-items`, { credentials: "include" })
      .then((r) => (r.ok ? r.json() : { years: [] }))
      .then((body) => {
        if (cancelled) return;
        const map = {};
        for (const y of body.years || []) map[y.year] = y.items || [];
        setCustomItems(map);
        setCanManageMenu(body.canManage === true);
        setMenuRemoval({ anyone: body.canRemoveAny === true, me: body.me || null });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [hasUcds, menuItemsVersion]);

  const refreshMenuItems = () => setMenuItemsVersion((v) => v + 1);

  // Open the dialog for a year: the server only changes the active year's
  // items, so another year is selected first (the content remounts under it).
  const addItem = async (year, parent) => {
    if (year !== activeYear) {
      try {
        await selectYear(year);
        clearCache?.();
      } catch {
        navigate(ROUTES.selectYear);
        return;
      }
    }
    setItemDialog({ year, parent });
  };

  // An item this person may remove: any, with the capability; otherwise one
  // they made with nothing inside made by someone else (the server holds to it).
  const mayRemove = (year, item) => {
    if (menuRemoval.anyone) return true;
    if (!menuRemoval.me) return false;
    const items = customItems[year] || [];
    const inside = [item];
    for (let i = 0; i < inside.length; i += 1) inside.push(...items.filter((x) => x.parent === inside[i].id));
    return inside.every((x) => x.createdBy === menuRemoval.me);
  };

  const removeItem = async (year, item) => {
    if (year !== activeYear) await selectYear(year).catch(() => null);
    const res = await fetch(`${API_BASE_URL}/api/ucds/menu-items/${item.id}`, { method: "DELETE", credentials: "include" });
    if (res.ok) refreshMenuItems();
    else message.error((await res.json().catch(() => null))?.message || "Could not remove the item.");
  };

  // A user-added item as a menu entry: a folder holds its children (and can
  // take more), a table opens its page. Hover shows the actions to whoever
  // may manage the menu; a click on them must not toggle the folder.
  // The click (and the key press) is kept from the menu row underneath, so
  // the action never toggles the folder or selects the entry it sits on.
  const stopEvent = (e) => { e.stopPropagation(); e.preventDefault(); };
  const actionButton = (label, onAct, content, extraClass = "") => (
    <Tooltip title={label}>
      <button
        type="button"
        className={`menu-item-action ${extraClass}`.trim()}
        aria-label={label}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { stopEvent(e); onAct(); } }}
        onClick={(e) => { stopEvent(e); onAct(); }}
      >
        {content}
      </button>
    </Tooltip>
  );
  const itemActions = (year, item) => {
    if (!canManageMenu) return null;
    return (
      <span className="menu-item-actions" onClick={stopEvent}>
        {item.kind === "folder" && actionButton("Add inside", () => addItem(year, item.id), <PlusOutlined />)}
        {actionButton("Rename or move", async () => { if (year !== activeYear) await selectYear(year).catch(() => null); setItemDialog({ year, item }); }, "✎")}
        {mayRemove(year, item) && actionButton(item.kind === "folder" ? "Remove folder and its contents" : "Remove", () => removeItem(year, item), "×", "is-danger")}
      </span>
    );
  };

  const customEntries = (year, parent, isActive) =>
    (customItems[year] || [])
      .filter((i) => i.parent === parent)
      .map((item) =>
        item.kind === "folder"
          ? {
              key: `custom-${item.id}`,
              className: "custom-folder",
              label: (
                <div className="menu-label-wrapper submenu-item-label custom-item">
                  <span className="custom-item-name">{item.label}</span>
                  {itemActions(year, item)}
                </div>
              ),
              children: customEntries(year, item.id, isActive),
            }
          : {
              key: isActive ? `/e-universe/custom/${item.id}` : `y${year}/custom/${item.id}`,
              className: "custom-table",
              onClick: () => openInYear(year, `/e-universe/custom/${item.id}`),
              label: (
                <div className="menu-label-wrapper submenu-item-label custom-item">
                  <span className="custom-item-name">{item.label}</span>
                  {itemActions(year, item)}
                </div>
              ),
            }
      );

  // Every dataset lives in one year container, and the server reads the year
  // from the session. Picking something under another year selects that
  // container first, then navigates in place: the content area is keyed on
  // the active year, so the screens remount and refetch under the new year
  // while the sidebar and header stay put. No page reload.
  const openInYear = async (year, path) => {
    if (year === activeYear) {
      navigate(path);
      return;
    }
    try {
      await selectYear(year);
      clearCache?.();
      navigate(path);
    } catch {
      navigate(ROUTES.selectYear);
    }
  };

  // Effect for handling responsive sidebar width
  useEffect(() => {
    const handleResize = () => {
      const newWidth = window.innerWidth <= 1080 ? 180 : 220; // Set to 160px for tablet
      setSiderWidth(newWidth);
    };

    window.addEventListener("resize", handleResize);
    handleResize(); // Set initial width

    return () => window.removeEventListener("resize", handleResize);
  }, []);

  // Effect for initializing socket and setting up listeners
  useEffect(() => {
    initializeSocket();

    // Who is viewing a province shows on the province page itself; the
    // sidebar no longer carries avatars on its entries.
    const cleanups = [];

    const handleSocketReconnect = () => {
      //console.log("[SideMenu] Socket reconnected. Re-joining rooms...");
      if (!currentUser?.username) return;

      const userPayload = {
        username: currentUser.username,
        avatar: currentUser.avatar || currentUser.avatarUrl,
        name: currentUser.name,
      };

      if (currentProvince) {
        // currentProvince is from component's state
        emitJoinProvince(currentProvince, userPayload);
      }
      // if (location.pathname === "/e-universe/mbu") {
      //   emitJoinMbu(userPayload);
      // }
      if (location.pathname === "/e-universe/admin") {
        // Add admin room join/leave if needed
      }
    };

    const connectCleanup = onSocketConnect(handleSocketReconnect);
    cleanups.push(connectCleanup);
    return () => {
      // If SideMenu unmounts, you might want to disconnect the socket
      // if no other component is using it. For now, we leave it connected.
      // disconnectSocket();
    };
  }, [currentUser, currentProvince, location.pathname]); // Add dependencies that handleSocketReconnect uses

  // Centralized effect for province join/leave based on URL changes
  useEffect(() => {
    const extractProvinceFromPath = (path) => {
      const match = path.match(/\/e-universe\/province\/([^/]+)/);
      return match ? match[1] : null;
    };
    if (!currentUser?.username) {
      const currentUrlProvince = extractProvinceFromPath(location.pathname);
      if (!currentUrlProvince) {
        setCurrentProvinceState(null);
        setCurrentProvince(null); // Update context as well
      }
      prevLocationPathnameRef.current = location.pathname; // Still update ref
      return;
    }

    const currentPath = location.pathname;
    const prevPath = prevLocationPathnameRef.current;

    const newUrlProvince = extractProvinceFromPath(currentPath);
    const oldUrlProvince = extractProvinceFromPath(prevPath);

    // Update local state (used for socket reconnect logic) and DataContext
    setCurrentProvinceState(newUrlProvince);
    setCurrentProvince(newUrlProvince);

    if (oldUrlProvince && oldUrlProvince !== newUrlProvince) {
      emitLeaveProvince();
    }

    // Handle joining the new province
    if (newUrlProvince && newUrlProvince !== oldUrlProvince) {
      emitJoinProvince(newUrlProvince, {
        username: currentUser.username,
        avatar: currentUser.avatar || currentUser.avatarUrl,
        name: currentUser.name,
      });
    }

    // Update the ref for the next render cycle
    prevLocationPathnameRef.current = currentPath;
  }, [location.pathname, currentUser, setCurrentProvince]); // Removed canViewDataHistory from deps

  // MBU join/leave logic
  // useEffect(() => {
  //   if (!currentUser?.username) {
  //     // Removed canViewDataHistory check
  //     return;
  //   }

  //   let didJoinMbuThisEffect = false;

  //   if (location.pathname === "/e-universe/mbu") {
  //     //console.log("[SideMenu] Path is /e-universe/mbu, attempting to joinMbu.");
  //     emitJoinMbu({
  //       // Corrected payload, removed path
  //       username: currentUser.username,
  //       avatar: currentUser.avatar || currentUser.avatarUrl,
  //       name: currentUser.name,
  //     });
  //     didJoinMbuThisEffect = true;
  //   }

  //   return () => {
  //     if (didJoinMbuThisEffect && currentUser?.username) {
  //       emitLeaveMbu();
  //     }
  //   };
  // }, [currentUser, location.pathname]);

  const handleProvinceSelect = (province) => {
    setCurrentProvinceState(province);
    setCurrentProvince(province);
    navigate(`/e-universe/province/${province}`);
  };

  // ERMS, one section per unit the person may see. The Developer, who sees
  // all three, keeps them grouped — ERMS · Records, · Legal, · Laboratory.
  // An ERMS User works in one unit only: its pages are main entries of their
  // own, with no "ERMS · Laboratory" group around them to open first.
  // The route keys and API namespace stay "erms", which nobody sees.
  const UNIT_ICON = { records: <FileProtectOutlined />, legal: <AuditOutlined />, laboratory: <ExperimentOutlined /> };
  const UNIT_NAME = { records: "Records", legal: "Legal", laboratory: "Laboratory" };
  const PAGE_ICON = {
    Dashboard: <DashboardOutlined />,
    "Upload document": <CloudUploadOutlined />,
    "Document Library": <FileSearchOutlined />,
    "Portal Requests": <MailOutlined />,
    "Archive Boxes": <InboxOutlined />,
    "Upload Tally": <BarChartOutlined />,
    Reports: <FileTextOutlined />,
    Settings: <SettingOutlined />,
  };
  const unitPages = (u) =>
    (u === "records"
      ? [
          // The unit's dashboard, unless it is already the main Dashboard above.
          // (Upload record is a main entry of its own, above.)
          !unitDashboardIsMain("/e-universe/erms/dashboard") && ["/e-universe/erms/dashboard", "Dashboard"],
          // The library is the register: every document, by its FSN.
          ["/e-universe/erms/records", "Document Library"],
          // Requests from the public Document Portal (/e-universe/document-portal).
          u === portalUnit && ["/e-universe/erms/portal-requests", "Portal Requests"],
          ["/e-universe/erms/archive", "Archive Boxes"],
          // Uploads per person per day, and the supervisor's check.
          ["/e-universe/erms/upload-tally/records", "Upload Tally"],
          // Ready-made lists of the collection, downloadable as CSV.
          ["/e-universe/erms/reports", "Reports"],
          // The Records Unit's own settings (Legal and Laboratory have theirs).
          ["/e-universe/erms/settings", "Settings"],
        ]
      : [
          !unitDashboardIsMain(`/e-universe/erms/${u}/dashboard`) && [`/e-universe/erms/${u}/dashboard`, "Dashboard"],
          // Unless it is the main Upload entry above, as Records' is.
          uploadUnit !== u && [`/e-universe/erms/${u}/documents?upload=1`, "Upload document"],
          // Named as Records names its own: every document, by its serial.
          [`/e-universe/erms/${u}/documents`, "Document Library"],
          // Where the unit's paper files sit, as the Records Unit's boxes.
          [`/e-universe/erms/${u}/archive`, "Archive Boxes"],
          // Portal requests for this unit's documents (the desk shows each unit
          // its own). One desk, one path: listed under the first unit only,
          // since a menu key may appear once.
          u === portalUnit && ["/e-universe/erms/portal-requests", "Portal Requests"],
          // Shared with the Records Unit's, so its path is not under the unit.
          ["/e-universe/erms/upload-tally/" + u, "Upload Tally"],
          // This unit's own settings, separate from the other units'.
          [`/e-universe/erms/${u}/settings`, "Settings"],
        ]
    ).filter(Boolean);
  const ermsUnitsShown = hasErms ? ["records", "legal", "laboratory"].filter((u) => ermsUnits.includes(u)) : [];
  // The unit whose section lists the shared Portal Requests desk.
  const portalUnit = ermsUnitsShown.find((u) => !unitClosed(u));
  const flatErms = ermsUnitsShown.length === 1 && !isDeveloper;
  const ermsSections = ermsUnitsShown.flatMap((u) => {
    const key = u === "records" ? "erms" : `erms-${u}`;
    if (unitClosed(u)) return [closedSection(key, UNIT_ICON[u], UNIT_NAME[u])];
    if (flatErms) {
      // Settings is not a main entry of its own here: it goes under the one
      // Settings section below, so the menu has a single "Settings".
      return unitPages(u).filter(([, label]) => label !== "Settings").map(([to, label]) => ({
        key: to,
        icon: PAGE_ICON[label],
        label: (
          <div className="menu-label-wrapper main">
            <Link to={to}>{label}</Link>
          </div>
        ),
      }));
    }
    return [
      {
        key,
        icon: UNIT_ICON[u],
        label: <div className="menu-label-wrapper main">ERMS · {UNIT_NAME[u]}{availability.isDown(u) && maintenanceMark}</div>,
        children: unitPages(u).map(([to, label]) => ({
          key: to,
          label: (
            <div className="menu-label-wrapper submenu-item-label">
              <Link to={to}>{label}</Link>
            </div>
          ),
        })),
      },
    ];
  });

  const menuItems = [
    mainDashboard && {
      key: mainDashboard,
      icon: <DashboardFilled />,
      label: (
        <div className="menu-label-wrapper main">
          <Link to={mainDashboard}>Dashboard</Link>
        </div>
      ),
    },
    // A unit's main job, one click from anywhere: the desktop system's
    // upload, as its own entry rather than inside the unit's section — the
    // same for Records, Legal and Laboratory.
    uploadUnit && {
      key: uploadPath(uploadUnit),
      icon: <CloudUploadOutlined />,
      label: (
        <div className="menu-label-wrapper main">
          <Link to={uploadPath(uploadUnit)}>{uploadUnit === "records" ? "Upload record" : "Upload document"}</Link>
        </div>
      ),
    },
    // The same register, named for the work the role does with it. Planning
    // staff are planning monitoring; a Records clerk is looking through the
    // universe of firms for the documents filed against one. One screen, one
    // set of data, one province scope — only the label differs, because
    // building two of these is what the unification was undoing.
    // Universe Central DB: one branch per year container, in order. The
    // active year is marked; a year that has not opened yet is listed but
    // locked, the same rule the year picker applies. Under each year: the
    // Monitoring Plan (the register, per province) and every other spreadsheet
    // in that year's data folder, as the server found it.
    hasUcds && {
      key: "ucds-db",
      icon: <DatabaseFilled />,
      label: <div className="menu-label-wrapper main">Universe Central DB</div>,
      children: [...yearContainers]
        .sort((a, b) => a.year - b.year)
        .map((y) => {
          const open = y.open !== false;
          const isActive = y.year === activeYear;
          const datasets = datasetRegistry[y.year] || [];
          // Not the Monitoring Plan (its own folder), nor a table the Developer removed.
          const tables = datasets.filter((d) => d.kind !== "monitoring-plan" && !d.removed);
          const addButton = (parent, title) =>
            canManageMenu ? (
              <span className="menu-item-actions" onClick={stopEvent}>
                {actionButton(title, () => addItem(y.year, parent), <PlusOutlined />)}
              </span>
            ) : null;
          const children = open
            ? [
                {
                  key: `year-${y.year}-monitoring`,
                  // Its own background, so the register's folder stands out
                  // from the year's other entries (see sidemenu.css).
                  className: "monitoring-folder",
                  label: (
                    <div className="menu-label-wrapper submenu-item-label custom-item">
                      <span className="custom-item-name">Monitoring Plan</span>
                      {addButton("monitoring", "Add an item under Monitoring Plan")}
                    </div>
                  ),
                  children: [
                    ...visibleProvinces.map((province) => ({
                      key: isActive ? `/e-universe/province/${province}` : `y${y.year}/province/${province}`,
                      onClick: () => openInYear(y.year, `/e-universe/province/${province}`),
                      label: isActive ? (
                        <div className="menu-label-wrapper submenu-item-label">
                          <Link to={`/e-universe/province/${province}`}>{province}</Link>
                        </div>
                      ) : (
                        <div className="menu-label-wrapper submenu-item-label">{province}</div>
                      ),
                    })),
                    // From 2026 the year's register carries the healthcare
                    // list (HC- and HCCL- serials) across the provinces: one
                    // screen of its own, scoped by the server to the
                    // provinces the account may see.
                    ...(y.year >= 2026 && visibleProvinces.length
                      ? [
                          {
                            key: isActive ? `/e-universe/province/${HEALTHCARE_ROUTE}` : `y${y.year}/province/${HEALTHCARE_ROUTE}`,
                            className: "healthcare-entry",
                            onClick: () => openInYear(y.year, `/e-universe/province/${HEALTHCARE_ROUTE}`),
                            label: isActive ? (
                              <div className="menu-label-wrapper submenu-item-label">
                                <Link to={`/e-universe/province/${HEALTHCARE_ROUTE}`}>Healthcare Industries</Link>
                              </div>
                            ) : (
                              <div className="menu-label-wrapper submenu-item-label">Healthcare Industries</div>
                            ),
                          },
                        ]
                      : []),
                    ...customEntries(y.year, "monitoring", isActive),
                  ],
                },
                ...customEntries(y.year, "root", isActive),
                ...tables.map((d) => ({
                  key: isActive ? `/e-universe/datasets/${d.key}` : `y${y.year}/datasets/${d.key}`,
                  onClick: () => openInYear(y.year, `/e-universe/datasets/${d.key}`),
                  label: (
                    <div className="menu-label-wrapper submenu-item-label" title={d.imported ? `${d.rowCount} rows` : "Not imported yet"}>
                      {d.label}
                    </div>
                  ),
                })),
              ]
            : [];
          return {
            key: `year-${y.year}`,
            disabled: !open,
            icon: open ? null : <LockOutlined />,
            label: (
              <div
                className={`menu-label-wrapper submenu-item-label year-label${isActive ? " is-active" : ""}`}
                title={open ? (isActive ? `${y.year} — active container` : undefined) : `Opens in January ${y.year}`}
              >
                {/* The active container carries a pulsing indicator before the
                    year, in the accent, rather than a tag fighting the caret. */}
                {isActive && <span className="year-active-dot" aria-label="active container" />}
                <span className="custom-item-name">{y.year}</span>
                {open && addButton("root", `Add an item to ${y.year}`)}
              </div>
            ),
            children,
          };
        })
        .concat([
          // The register's reports: the Monitoring Plan as Excel, the
          // accomplishment, permits to renew, and the ERMS validation list.
          {
            key: "/e-universe/report",
            icon: <FileTextOutlined />,
            label: (
              <div className="menu-label-wrapper submenu-item-label">
                <Link to="/e-universe/report">Reports</Link>
              </div>
            ),
          },
          // ECCs the Records Unit filed, to add to the register with VERA: the Planning Unit.
          (isDeveloper || role === "admin" || role === "planning") && {
            key: "/e-universe/ucds/register-intake",
            icon: <FileAddOutlined />,
            label: (
              <div className="menu-label-wrapper submenu-item-label">
                <Link to="/e-universe/ucds/register-intake">Register intake</Link>
              </div>
            ),
          },
          // VERA's check of the register: the Developer and administrators.
          (isDeveloper || role === "admin") && {
            key: "/e-universe/vera-check",
            icon: <FireOutlined />,
            label: (
              <div className="menu-label-wrapper submenu-item-label">
                <Link to="/e-universe/vera-check">VERA check</Link>
              </div>
            ),
          },
        ].filter(Boolean)),
    },
    // The Legal Docket: built by its module (modules/legal/legalMenu) and
    // handed in by Universe, for an account with Legal Docket access.
    legalMenu?.item,
    ...ermsSections,
    // Messages (the Action Center) is an icon in the header, beside the bell
    // (components/HeaderMessages).
    // Anyone with the ERMS domain but no unit yet (a Planning Admin who was
    // given ERMS) still reaches the library; documents are asked for in the
    // Document Portal.
    hasErms && !ermsUnits.length && {
      key: "erms",
      icon: <FileProtectOutlined />,
      label: <div className="menu-label-wrapper main">ERMS</div>,
      children: [
        { key: "/e-universe/erms/records", label: <div className="menu-label-wrapper submenu-item-label"><Link to="/e-universe/erms/records">Document Library</Link></div> },
      ],
    },
    storageContainers.length > 0 && {
      key: "/e-universe/storage",
      icon: <FolderOpenOutlined />,
      label: (
        <div className="menu-label-wrapper main">
          <Link to="/e-universe/storage">Storage</Link>
        </div>
      ),
    },
    // One administrative section. "Settings" and "Developer Settings" were two
    // menus over the same kind of work — every entry under both needed the
    // admin domain, so the split told the user nothing except that there were
    // two places to look. Related screens are now tabs rather than separate
    // entries.
    //
    // Planning and Records staff get their own settings later; personal
    // settings already live in the avatar menu, which is why nothing here is
    // offered to them.
    // Settings everyone has, whatever their role. Appearance is per-device and
    // affects nobody else, so it needs no entitlement — and it gives Records
    // and Planning staff a Settings section of their own, which they had none
    // of once the administrative one became developer and admin only.
    {
      key: "settings",
      icon: <SettingFilled />,
      label: <div className="menu-label-wrapper main">Settings</div>,
      children: [
        {
          key: "/e-universe/settings/general",
          label: (
            <div className="menu-label-wrapper submenu-item-label">
              <Link to="/e-universe/settings/general">General</Link>
            </div>
          ),
        },
        hasUcds && {
          key: "/e-universe/settings/ucds",
          label: (
            <div className="menu-label-wrapper submenu-item-label">
              <Link to="/e-universe/settings/ucds">Universe Central DB</Link>
            </div>
          ),
        },
        // An ERMS User's own unit settings, here beside General rather than a
        // second "Settings" in the menu. The Developer, who sees all three
        // units, finds each unit's under that unit's section above.
        ...(flatErms && !unitClosed(ermsUnitsShown[0])
          ? [
              {
                key: ermsUnitsShown[0] === "records" ? "/e-universe/erms/settings" : `/e-universe/erms/${ermsUnitsShown[0]}/settings`,
                label: (
                  <div className="menu-label-wrapper submenu-item-label">
                    <Link to={ermsUnitsShown[0] === "records" ? "/e-universe/erms/settings" : `/e-universe/erms/${ermsUnitsShown[0]}/settings`}>
                      ERMS {UNIT_NAME[ermsUnitsShown[0]]}
                    </Link>
                  </div>
                ),
              },
            ]
          : []),
      ].filter(Boolean),
    },
    hasAdmin && canViewAdminPanel && {
      key: "admin",
      icon: <ToolOutlined />,
      label: <div className="menu-label-wrapper main">Admin Settings</div>,
      children: [
        {
          key: "/e-universe/admin/users",
          label: (
            <div className="menu-label-wrapper submenu-item-label">
              <Link to="/e-universe/admin/users">User Accounts</Link>
            </div>
          ),
        },
        // Who signed in and out, when and from where.
        {
          key: "/e-universe/admin/sign-in-history",
          label: (
            <div className="menu-label-wrapper submenu-item-label">
              <Link to="/e-universe/admin/sign-in-history">Sign-in History</Link>
            </div>
          ),
        },
        // The audit trail, one tab per sub-application.
        {
          key: "/e-universe/admin/audit",
          label: (
            <div className="menu-label-wrapper submenu-item-label">
              <Link to="/e-universe/admin/audit">Audit Logs</Link>
            </div>
          ),
        },
        {
          key: "/e-universe/admin/posting",
          label: (
            <div className="menu-label-wrapper submenu-item-label">
              <Link to="/e-universe/admin/posting">Post to Bulletin</Link>
            </div>
          ),
        },
        // Database status and audit configuration are both "how the system
        // behaves", so they are tabs of one System screen.
        {
          key: "/e-universe/admin/system",
          label: (
            <div className="menu-label-wrapper submenu-item-label">
              <Link to="/e-universe/admin/system">System</Link>
            </div>
          ),
        },
        // Everything ERMS is configured with: the units, their document
        // types and forms, the filing layout on the shares, the menus.
        {
          key: "/e-universe/admin/erms-config",
          label: (
            <div className="menu-label-wrapper submenu-item-label">
              <Link to="/e-universe/admin/erms-config">ERMS Config</Link>
            </div>
          ),
        },
        // VERA, the assistant: on/off, the model, limits, the sign-in page
        // surface, and its activity log.
        {
          key: "/e-universe/admin/vera",
          label: (
            <div className="menu-label-wrapper submenu-item-label">
              <Link to="/e-universe/admin/vera">VERA Assistant</Link>
            </div>
          ),
        },
        // The records share. Developer-only on top of the admin domain,
        // because an Admin is not a developer.
        isDeveloper && {
          key: "/e-universe/admin/developer/storage-config",
          label: (
            <div className="menu-label-wrapper submenu-item-label">
              <Link to="/e-universe/admin/developer/storage-config">
                Storage Configuration
              </Link>
            </div>
          ),
        },
        // See the application as a Planning or ERMS officer, view only.
        isDeveloper && {
          key: "/e-universe/admin/developer/view-as",
          label: (
            <div className="menu-label-wrapper submenu-item-label">
              <Link to="/e-universe/admin/developer/view-as">View as an account</Link>
            </div>
          ),
        },
      ].filter(Boolean),
    },
    // canViewAdminPanel && {
    //   key: "/e-universe/mbu",
    //   icon: <EnvironmentFilled />,
    //   label: (
    //     <div className="menu-label-wrapper main">
    //       <Link to="/e-universe/mbu">Manila Bay Pipeline</Link>
    //       {renderAvatars(mbuViewers)}
    //     </div>
    //   ),
    // },
  ].filter(Boolean);
  // The main menu as ordered here; each submenu in alphabetical order (components/menuSort).
  const sortedItems = sortSubmenus(menuItems);

  return (
    <>
    {/* Behind the open drawer on a phone: a tap outside closes it. */}
    {mobile && !collapsed && <div className="side-menu-backdrop" onClick={() => setCollapsed(true)} aria-hidden="true" />}
    <Sider
      collapsed={collapsed}
      onCollapse={setCollapsed}
      className={mobile ? "side-menu-drawer" : undefined}
      // Always dark. The sider is a fixed, accent-derived surface rather than
      // something that inverts with the reading theme — see ThemeProvider.
      theme="dark"
      width={mobile ? 264 : 220} // expanded
      collapsedWidth={mobile ? 0 : 68} // collapsed; on a phone, out of sight
      trigger={null}
      // `isolation` keeps the holiday snow layer behind the logo and menu.
      style={{ isolation: "isolate" }}
    >
      {holidayOn && <HolidaySiderLayer />}
      <Logo theme={theme} collapsed={collapsed} holiday={holidayOn} />
      {holidayOn && <HolidayGarland />}

      {!mobile && (
        // Styled like the theme toggle in the header: the header surface with
        // navigation-coloured type. It used to be a primary button filled with
        // the accent, which sat on an accent-derived sider and was almost
        // invisible — the control blended into the surface it sits on.
        <Button
          type="text"
          onClick={() => setCollapsed(!collapsed)}
          icon={collapsed ? <CaretRightOutlined /> : <CaretLeftOutlined />}
          size="small"
          style={{
            position: "absolute",
            top: 18,
            right: collapsed ? -10 : -14,
            zIndex: 101,
            borderRadius: "50%",
            boxShadow: "0 2px 8px rgba(0, 0, 0, 0.25)",
            background: "var(--eu-header-bg, #1f242c)",
            color: "var(--eu-nav-text, #e8ecf2)",
            border: "1px solid rgba(255, 255, 255, 0.18)",
            width: 22,
            height: 22,
            minWidth: 22,
            padding: 0,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            transition: "right 0.2s cubic-bezier(.4,0,.2,1)",
          }}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        />
      )}

      {/* No ConfigProvider of its own: the menu's dark-surface tokens are set
          once in ThemeProvider, and re-applying the algorithm here only
          re-derived the same palette a second time on every render. */}
      <Menu
        className={isDeveloper ? "side-menu-list side-menu-compact" : "side-menu-list"}
        theme="dark"
        mode="inline"
        inlineIndent={14}
        selectedKeys={[selectedKey]}
        // Collapsed, a section opens as a popup on hover — never the open
        // sections of the expanded menu, which would float over the page.
        openKeys={collapsed ? popupKeys : openKeys}
        onOpenChange={(keys) => {
          if (collapsed) {
            setPopupKeys(keys);
            return;
          }
          // Only the section the user clicks opens or closes; the others stay
          // as they are (no accordion).
          setOpenKeys(keys);
        }}
        inlineCollapsed={collapsed}
        items={sortedItems}
        onClick={({ key }) => {
          if (key.startsWith("/e-universe/province/")) {
            const province = key.split("/").pop();
            handleProvinceSelect(province);
          }
        }}
      />
      {/* The application's version, at the foot (shared/appVersion.js). */}
      <div className="side-menu-version" title={`E-Universe ${APP_VERSION}`}>
        {collapsed ? RELEASE : `E-Universe ${RELEASE}`}
      </div>
      {legalMenu?.element}
      <MenuItemModal
        open={Boolean(itemDialog)}
        year={itemDialog?.year}
        item={itemDialog?.item}
        parent={itemDialog?.parent}
        folders={(customItems[itemDialog?.year] || []).filter((i) => i.kind === "folder")}
        canImportExcel={canImportExcel}
        onClose={(saved) => {
          setItemDialog(null);
          // A table imported from Excel: open it (the registry reloads on its own).
          if (saved?.kind === "dataset") {
            setOpenKeys((keys) => [...new Set([...keys, "ucds-db", `year-${saved.year}`])]);
            openInYear(saved.year, `/e-universe/datasets/${saved.key}`);
            return;
          }
          if (saved) {
            refreshMenuItems();
            setOpenKeys((keys) => [...new Set([...keys, "ucds-db", `year-${saved.year}`, ...(saved.parent === "monitoring" ? [`year-${saved.year}-monitoring`] : [])])]);
          }
        }}
      />
    </Sider>
    </>
  );
};

export default SideMenu;
