import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App.jsx";
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { isServerDown, onServerBack, reportFailure } from "./shared/serverStatus";
import { installSessionTransport } from "./shared/sessionTransport";
import { installSameAccountTabs } from "./shared/sameAccountTabs";
import "./index.css";

// Before anything can make a request: each tab sends its own sign-in.
installSessionTransport();
// Links opened in a new tab from inside the application keep this tab's account.
installSameAccountTabs();

// Every screen's reads, unless one sets its own.
//
// Coming back to the window read everything on the screen again, each time:
// people move between E-Universe and a spreadsheet all day, and with 200 of
// them that was load nobody asked for. Now only what is over a minute old.
// Changes still arrive as they happen, over the socket.
//
// A refusal (signed out, not allowed, not found, too many requests) is an
// answer: asking three more times changes nothing and adds to the load.
const REFOCUS_AFTER_MS = 60 * 1000;
const refused = (error) => {
  const status = error?.response?.status ?? error?.status;
  return status >= 400 && status < 500;
};
//
// The server not answering at all (the office offline, shared/serverStatus)
// is not retried either: each try waited for the VPS's timeout, so a screen
// spun for half a minute before it said anything. The banner says why, and
// when the server is back every screen loads again by itself.
const queryClient = new QueryClient({
  queryCache: new QueryCache({ onError: reportFailure }),
  mutationCache: new MutationCache({ onError: reportFailure }),
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: (query) => Date.now() - query.state.dataUpdatedAt > REFOCUS_AFTER_MS,
      retry: (failures, error) => !refused(error) && !isServerDown() && failures < 2,
    },
  },
});
onServerBack(() => queryClient.invalidateQueries());

// No ConfigProvider here. Theming lives in ThemeProvider inside App, so there
// is one provider for the whole application; a bare outer ConfigProvider only
// supplied Ant Design defaults for anything the inner one did not set, which
// is how the login and year-selection screens ended up unthemed.
ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </React.StrictMode>
);
