import { useEffect, useState } from "react";
import axios from "axios";
import { API_BASE } from "../../config/api";

// The on/off switch for everyone, read from the public GET /api/public/holiday-decor
// so the sign-in pages can use it before anyone signs in. Fetched once per page
// load and shared. Starts "off" so a switched-off season never flashes.
let settingPromise = null;

export function refreshHolidayDecorSetting(enabled) {
  settingPromise = Promise.resolve(enabled);
}

export function useHolidayDecorSetting() {
  const [enabled, setEnabled] = useState(false);

  useEffect(() => {
    let alive = true;
    if (!settingPromise) {
      settingPromise = axios
        .get(`${API_BASE}/public/holiday-decor`, { withCredentials: true })
        .then(({ data }) => data?.enabled !== false)
        .catch(() => true);
    }
    settingPromise.then((value) => {
      if (alive) setEnabled(value);
    });
    return () => {
      alive = false;
    };
  }, []);

  return enabled;
}
