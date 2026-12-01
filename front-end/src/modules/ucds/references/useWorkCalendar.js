import { useCallback, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import axios from "axios";
import { API_BASE } from "../../../config/api";
import { useYear } from "../../../context/YearContext";
import { DEFAULT_DAY_COUNT, closedDays, countWorkDays, daysText } from "../../../shared/workDays";

const client = axios.create({ baseURL: API_BASE, withCredentials: true });

/** The active year's day-count rules and every year's holidays (Settings › Data references). */
export const fetchWorkCalendar = async () => (await client.get("/ucds/data-references/calendar")).data;

/**
 * Counting a record's "Total no. of days" with the year's data references:
 * `days(start, end)` gives "12 days" (or "" while a date is missing). The
 * record's city and province decide which local holidays apply when the
 * settings count them only for their place. Until the calendar has loaded —
 * or if it cannot — weekends alone are skipped, as before.
 */
export function useWorkCalendar(place) {
  const { activeYear } = useYear();
  const { data } = useQuery({ queryKey: ["ucds", "work-calendar", activeYear], queryFn: fetchWorkCalendar, staleTime: 5 * 60 * 1000, retry: false, enabled: Boolean(activeYear) });
  const rules = data?.dayCount || DEFAULT_DAY_COUNT;
  const city = place?.city || "";
  const province = place?.province || "";
  const closed = useMemo(() => closedDays(data?.holidays, rules, { city, province }), [data, rules, city, province]);
  const days = useCallback((start, end) => daysText(countWorkDays(start, end, { rules, closed })), [rules, closed]);
  return { days, ready: Boolean(data), rules, holidays: data?.holidays || [] };
}
