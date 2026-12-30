// Every page is its own code-split chunk, so the first screen only downloads what it needs
// (the graph library and chart library are only fetched when a page that uses them opens).
import { lazy } from "react";

const loaders = {
  LoginPage: () => import("./LoginPage"),
  DashboardPage: () => import("./DashboardPage"),
  UploadPage: () => import("./UploadPage"),
  AnalysisPage: () => import("./AnalysisPage"),
  GraphPage: () => import("./GraphPage"),
  ReportsPage: () => import("./ReportsPage"),
  PerformancePage: () => import("./PerformancePage"),
  AdminPage: () => import("./AdminPage"),
  CasesPage: () => import("./CasesPage"),
  AccountPage: () => import("./AccountPage"),
  AccountsPage: () => import("./AccountsPage"),
  PlatformPage: () => import("./PlatformPage"),
  OrgActivityPage: () => import("./OrgActivityPage"),
  NoOrganizationPage: () => import("./NoOrganizationPage"),
};

export const pages = Object.fromEntries(
  Object.entries(loaders).map(([name, load]) => [name, lazy(load)]),
);

// Warm a page's code before the user clicks (hovering a sidebar link), so navigation feels instant.
const ROUTE_TO_PAGE = {
  "/dashboard": "DashboardPage",
  "/upload": "UploadPage",
  "/reports": "ReportsPage",
  "/performance": "PerformancePage",
  "/admin": "AdminPage",
  "/analysis": "AnalysisPage",
  "/graph": "GraphPage",
  "/cases": "CasesPage",
  "/accounts/": "AccountPage",
  "/accounts": "AccountsPage",
  "/platform": "PlatformPage",
};
const warmed = new Set();
export function prefetchRoute(path) {
  const key = Object.keys(ROUTE_TO_PAGE).find((p) => path.startsWith(p));
  const name = key && ROUTE_TO_PAGE[key];
  if (!name || warmed.has(name)) return;
  warmed.add(name);
  loaders[name]().catch(() => warmed.delete(name));
}
