// DeepGuard's own icon set — simple 20×20 line drawings made for this product
// (ledger, case file, money flow, sealed report …) instead of a generic icon pack.
// All icons inherit `currentColor` and accept className / style / title.

function Svg({
  children,
  className = "w-5 h-5",
  title,
  strokeWidth = 1.6,
  ...rest
}) {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden={title ? undefined : true}
      role={title ? "img" : undefined}
      {...rest}
    >
      {title && <title>{title}</title>}
      {children}
    </svg>
  );
}

/** Brand mark: a shield with a ledger line through it. */
export function BrandMark({ className = "w-8 h-8" }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
      <rect width="32" height="32" rx="7" fill="#13315c" />
      <path
        d="M16 6.5l7.5 2.8v5.9c0 4.7-3.2 8.6-7.5 9.9-4.3-1.3-7.5-5.2-7.5-9.9V9.3z"
        fill="none"
        stroke="#fff"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <path
        d="M11.5 15.5h9M11.5 18.5h5.5"
        stroke="#7fb2f0"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** Overview — a ledger page with columns. */
export const IconOverview = (p) => (
  <Svg {...p}>
    <rect x="3" y="3" width="14" height="14" rx="2" />
    <path d="M3 7.5h14M8 7.5V17" />
    <path d="M10.5 10.5h4M10.5 13.5h3" />
  </Svg>
);

/** Analyze file — a tray receiving a sheet. */
export const IconIntake = (p) => (
  <Svg {...p}>
    <path d="M3 12.5v2.5a2 2 0 002 2h10a2 2 0 002-2v-2.5" />
    <path d="M3 12.5h3.5l1 1.5h5l1-1.5H17" />
    <path d="M10 3v7M7 7l3 3 3-3" />
  </Svg>
);

/** Reports — a document with a seal. */
export const IconReport = (p) => (
  <Svg {...p}>
    <path d="M12 2.5H6a2 2 0 00-2 2v11a2 2 0 002 2h4" />
    <path d="M12 2.5l4 4V9" />
    <path d="M12 2.5v4h4" />
    <path d="M7 9.5h5M7 12.5h2.5" />
    <circle cx="14.5" cy="14" r="2.5" />
    <path d="M13.3 16.2l-.6 1.8 1.8-.7 1.8.7-.6-1.8" />
  </Svg>
);

/** Model performance — a target with a hit. */
export const IconPrecision = (p) => (
  <Svg {...p}>
    <circle cx="10" cy="10" r="7" />
    <circle cx="10" cy="10" r="3.5" />
    <path d="M10 10l5.5-5.5M13 4.5h2.5V7" />
  </Svg>
);

/** Admin — two adjustment sliders and a key. */
export const IconControls = (p) => (
  <Svg {...p}>
    <path d="M3 6h7M14 6h3M3 14h3M10 14h7" />
    <circle cx="12" cy="6" r="2" />
    <circle cx="8" cy="14" r="2" />
  </Svg>
);

/** Organizations: two buildings of different height. */
export const IconOrgs = (p) => (
  <Svg {...p}>
    <path d="M3 17V5.5L9 3v14M9 17V8l6 2.5V17M2 17h16" />
    <path d="M5.5 7.5h1M5.5 10.5h1M5.5 13.5h1M11.5 12h1M11.5 14.5h1" />
  </Svg>
);

export const IconSearch = (p) => (
  <Svg {...p}>
    <circle cx="8.5" cy="8.5" r="5" />
    <path d="M12.3 12.3L17 17" />
  </Svg>
);

export const IconSun = (p) => (
  <Svg {...p}>
    <circle cx="10" cy="10" r="3.2" />
    <path d="M10 2.5v1.8M10 15.7v1.8M2.5 10h1.8M15.7 10h1.8M4.7 4.7l1.3 1.3M14 14l1.3 1.3M4.7 15.3L6 14M14 6l1.3-1.3" />
  </Svg>
);

export const IconMoon = (p) => (
  <Svg {...p}>
    <path d="M16 12.3A6.5 6.5 0 017.7 4a6.5 6.5 0 108.3 8.3z" />
  </Svg>
);

export const IconMonitor = (p) => (
  <Svg {...p}>
    <rect x="2.5" y="3.5" width="15" height="10" rx="1.5" />
    <path d="M7 17h6M10 13.5V17" />
  </Svg>
);

/** Transactions — two opposite transfers. */
export const IconTransfers = (p) => (
  <Svg {...p}>
    <path d="M3 7h12.5M12.5 4l3 3-3 3" />
    <path d="M17 13H4.5M7.5 10l-3 3 3 3" />
  </Svg>
);

/** Flagged — a flag on a pole. */
export const IconFlag = (p) => (
  <Svg {...p}>
    <path d="M4.5 17.5V3" />
    <path d="M4.5 3.5h9.5l-2 3.5 2 3.5H4.5" />
  </Svg>
);

/** Critical — a warning triangle. */
export const IconAlert = (p) => (
  <Svg {...p}>
    <path d="M10 3L2.8 16h14.4z" />
    <path d="M10 8v3.5M10 13.8v.2" />
  </Svg>
);

/** Case files — stacked folders. */
export const IconCases = (p) => (
  <Svg {...p}>
    <path d="M2.5 6.5V15a1.5 1.5 0 001.5 1.5h12a1.5 1.5 0 001.5-1.5V8.5A1.5 1.5 0 0016 7h-6L8.5 5H4a1.5 1.5 0 00-1.5 1.5z" />
    <path d="M2.5 9.5h15" />
  </Svg>
);

/** Risk score — a meter. */
export const IconMeter = (p) => (
  <Svg {...p}>
    <path d="M3 14a7 7 0 1114 0" />
    <path d="M10 14l3-4.5" />
    <path d="M5.5 14h-.5M15 14h-.5" />
  </Svg>
);

/** Money trail — three linked accounts. */
export const IconTrail = (p) => (
  <Svg {...p}>
    <circle cx="4.5" cy="10" r="2" />
    <circle cx="15.5" cy="4.5" r="2" />
    <circle cx="15.5" cy="15.5" r="2" />
    <path d="M6.3 9.1l7.4-3.7M6.3 10.9l7.4 3.7" />
  </Svg>
);

export const IconSignOut = (p) => (
  <Svg {...p}>
    <path d="M8 3.5H5a1.5 1.5 0 00-1.5 1.5v10A1.5 1.5 0 005 16.5h3" />
    <path d="M12.5 6.5L16 10l-3.5 3.5M16 10H8" />
  </Svg>
);

export const IconMenu = (p) => (
  <Svg {...p}>
    <path d="M3 5.5h14M3 10h14M3 14.5h9" />
  </Svg>
);

export const IconLock = (p) => (
  <Svg {...p}>
    <rect x="4" y="9" width="12" height="8.5" rx="1.5" />
    <path d="M6.5 9V6.5a3.5 3.5 0 017 0V9" />
  </Svg>
);

export const IconSheet = (p) => (
  <Svg {...p}>
    <rect x="3.5" y="2.5" width="13" height="15" rx="1.5" />
    <path d="M3.5 7h13M3.5 11h13M3.5 15h13M8.5 7v10.5" />
  </Svg>
);
