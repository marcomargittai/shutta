/** Small line icons, 20 px, drawn like Figma's toolbar. */
const s = { width: 20, height: 20, viewBox: "0 0 20 20", fill: "none", stroke: "currentColor", strokeWidth: 1.4 } as const;

export const Icon = {
  move: (
    <svg {...s}>
      <path d="M5 3l10 6.5-4.6 1.1L8 15z" strokeLinejoin="round" />
    </svg>
  ),
  hand: (
    <svg {...s}>
      <path
        d="M7 10V5a1.2 1.2 0 012.4 0v4M9.4 9V4a1.2 1.2 0 012.4 0v5M11.8 9V5.5a1.2 1.2 0 012.4 0V12c0 3-2 5-5 5s-4.5-1.6-5.6-3.6L2.7 11a1.2 1.2 0 012-1.3L7 12"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  ),
  note: (
    <svg {...s}>
      <path d="M4 4h12v8l-4 4H4z" strokeLinejoin="round" />
      <path d="M12 16v-4h4" strokeLinejoin="round" />
    </svg>
  ),
  text: (
    <svg {...s}>
      <path d="M4 5h12M10 5v11" strokeLinecap="round" />
    </svg>
  ),
  section: (
    <svg {...s}>
      <rect x="3" y="5" width="14" height="11" rx="2" />
      <path d="M3 3.5h6" strokeLinecap="round" />
    </svg>
  ),
  image: (
    <svg {...s}>
      <rect x="3" y="4" width="14" height="12" rx="2" />
      <circle cx="7.5" cy="8.5" r="1.3" />
      <path d="M3.5 14l4-4 3 3 2-2 4 4" strokeLinejoin="round" />
    </svg>
  ),
  connect: (
    <svg {...s}>
      <circle cx="5" cy="15" r="1.8" />
      <circle cx="15" cy="5" r="1.8" />
      <path d="M6.3 13.7c3-1 3.4-6.4 7.4-7.4" strokeLinecap="round" />
    </svg>
  ),
  generate: (
    <svg {...s}>
      <path d="M10 3l1.6 4.4L16 9l-4.4 1.6L10 15l-1.6-4.4L4 9l4.4-1.6z" strokeLinejoin="round" />
      <path d="M15.5 13.5l.6 1.4 1.4.6-1.4.6-.6 1.4-.6-1.4-1.4-.6 1.4-.6z" strokeLinejoin="round" />
    </svg>
  ),
  /** Liking is a star (one mark for "keep this look"). */
  heart: (filled: boolean) => (
    <svg {...s} fill={filled ? "currentColor" : "none"}>
      <path d="M10 3.5l1.9 4 4.3.5-3.2 3 .9 4.3L10 13.2l-3.9 2.1.9-4.3-3.2-3 4.3-.5z" strokeLinejoin="round" />
    </svg>
  ),
  star: (filled: boolean) => (
    <svg {...s} fill={filled ? "currentColor" : "none"}>
      <path d="M10 3.5l1.9 4 4.3.5-3.2 3 .9 4.3L10 13.2l-3.9 2.1.9-4.3-3.2-3 4.3-.5z" strokeLinejoin="round" />
    </svg>
  ),
  folder: (
    <svg {...s}>
      <path d="M3 6.5A1.5 1.5 0 014.5 5H8l1.5 1.5h6A1.5 1.5 0 0117 8v6.5a1.5 1.5 0 01-1.5 1.5h-11A1.5 1.5 0 013 14.5z" strokeLinejoin="round" />
    </svg>
  ),
  sound: (
    <svg {...s}>
      <path d="M4 8h2.5L10 5v10l-3.5-3H4z" strokeLinejoin="round" />
      <path d="M13 7.5a3.5 3.5 0 010 5M15 5.5a6 6 0 010 9" strokeLinecap="round" />
    </svg>
  ),
  muted: (
    <svg {...s}>
      <path d="M4 8h2.5L10 5v10l-3.5-3H4z" strokeLinejoin="round" />
      <path d="M13 8l4 4M17 8l-4 4" strokeLinecap="round" />
    </svg>
  ),
  mic: (
    <svg {...s}>
      <rect x="7.5" y="3" width="5" height="9" rx="2.5" />
      <path d="M5 10a5 5 0 0010 0M10 15v2.5" strokeLinecap="round" />
    </svg>
  ),
  sliders: (
    <svg {...s}>
      <path d="M4 6h7M15 6h1M4 14h1M9 14h7" strokeLinecap="round" />
      <circle cx="13" cy="6" r="2" />
      <circle cx="7" cy="14" r="2" />
    </svg>
  ),
  up: (
    <svg {...s} strokeWidth={1.8}>
      <path d="M10 15.5V5M5.5 9.5L10 5l4.5 4.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  stop: (
    <svg {...s}>
      <rect x="6" y="6" width="8" height="8" rx="1.5" fill="currentColor" />
    </svg>
  ),
  close: (
    <svg {...s}>
      <path d="M6 6l8 8M14 6l-8 8" strokeLinecap="round" />
    </svg>
  ),
  more: (
    <svg {...s}>
      <circle cx="5" cy="10" r="1.2" fill="currentColor" />
      <circle cx="10" cy="10" r="1.2" fill="currentColor" />
      <circle cx="15" cy="10" r="1.2" fill="currentColor" />
    </svg>
  ),
  // More versions: a picture with another one behind it, and a plus.
  again: (
    <svg {...s}>
      <path d="M6.5 4.5h7a2 2 0 0 1 2 2v7" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="3.5" y="7" width="9.5" height="9.5" rx="2" />
      <path d="M8.25 9.5v4.5M6 11.75h4.5" strokeLinecap="round" />
    </svg>
  ),
  plus: (
    <svg {...s} strokeWidth={1.7}>
      <path d="M10 4.5v11M4.5 10h11" strokeLinecap="round" />
    </svg>
  ),
  download: (
    <svg {...s}>
      <path d="M10 3.5v9M6 9l4 4 4-4M4 16.5h12" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  film: (
    <svg {...s}>
      <rect x="3" y="5" width="14" height="10" rx="1.5" />
      <path d="M7 5v10M13 5v10M3 8.3h4M3 11.7h4M13 8.3h4M13 11.7h4" />
    </svg>
  ),
  comment: (
    <svg {...s}>
      <path d="M4 5h12v8H9l-4 3v-3H4z" strokeLinejoin="round" />
    </svg>
  ),
  /** An annotation: a pin with a note line. */
  annotation: (
    <svg {...s}>
      <path d="M10 17s-5-4.6-5-8.5a5 5 0 0110 0C15 12.4 10 17 10 17z" strokeLinejoin="round" />
      <path d="M8 8.5h4" strokeLinecap="round" />
    </svg>
  ),
  copy: (
    <svg {...s}>
      <rect x="7" y="7" width="9" height="9" rx="1.5" />
      <path d="M13 7V5.5A1.5 1.5 0 0011.5 4h-6A1.5 1.5 0 004 5.5v6A1.5 1.5 0 005.5 13H7" />
    </svg>
  ),
  duplicate: (
    <svg {...s}>
      <rect x="7" y="7" width="9" height="9" rx="1.5" />
      <path d="M13 7V5.5A1.5 1.5 0 0011.5 4h-6A1.5 1.5 0 004 5.5v6A1.5 1.5 0 005.5 13H7" />
      <path d="M11.5 9.5v4M9.5 11.5h4" strokeLinecap="round" />
    </svg>
  ),
  /** Follow: an eye. */
  eye: (
    <svg {...s}>
      <path d="M2.5 10s2.8-5 7.5-5 7.5 5 7.5 5-2.8 5-7.5 5-7.5-5-7.5-5z" strokeLinejoin="round" />
      <circle cx="10" cy="10" r="2.2" />
    </svg>
  ),
  compose: (
    <svg {...s}>
      <path d="M9 4H5.5A1.5 1.5 0 004 5.5v9A1.5 1.5 0 005.5 16h9a1.5 1.5 0 001.5-1.5V11" strokeLinecap="round" />
      <path d="M14.5 3.5l2 2L10 12l-2.6.6.6-2.6z" strokeLinejoin="round" />
    </svg>
  ),
  /** auto layout: cards in a wrap, with the arrow of the flow */
  flow: (
    <svg {...s}>
      <rect x="3.5" y="3.5" width="5" height="5" rx="1" />
      <rect x="11.5" y="3.5" width="5" height="5" rx="1" />
      <rect x="3.5" y="11.5" width="5" height="5" rx="1" />
      <path d="M12 14h4m-1.6-1.6L16 14l-1.6 1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  tidy: (
    <svg {...s}>
      <rect x="3.5" y="3.5" width="5" height="5" rx="1" />
      <rect x="11.5" y="3.5" width="5" height="5" rx="1" />
      <rect x="3.5" y="11.5" width="5" height="5" rx="1" />
      <rect x="11.5" y="11.5" width="5" height="5" rx="1" />
    </svg>
  ),
  alignLeft: (
    <svg {...s}>
      <path d="M3.5 3v14" strokeLinecap="round" />
      <rect x="6" y="5" width="9" height="3.5" rx="1" />
      <rect x="6" y="11.5" width="5.5" height="3.5" rx="1" />
    </svg>
  ),
  alignTop: (
    <svg {...s}>
      <path d="M3 3.5h14" strokeLinecap="round" />
      <rect x="5" y="6" width="3.5" height="9" rx="1" />
      <rect x="11.5" y="6" width="3.5" height="5.5" rx="1" />
    </svg>
  ),
  trash: (
    <svg {...s}>
      <path d="M4 6h12M8 6V4h4v2M6 6l.8 10h6.4L14 6" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  ),
  wrap: (
    <svg {...s}>
      <rect x="2.5" y="4.5" width="15" height="12" rx="2" strokeDasharray="2 2" />
      <rect x="6" y="8" width="8" height="5" rx="1" />
    </svg>
  ),
  panel: (
    <svg {...s}>
      <rect x="3" y="4" width="14" height="12" rx="2" />
      <path d="M12 4v12" />
    </svg>
  ),
  lock: (
    <svg {...s}>
      <rect x="5" y="9" width="10" height="8" rx="1.5" />
      <path d="M7 9V6.5a3 3 0 016 0V9" />
    </svg>
  ),
  unlock: (
    <svg {...s}>
      <rect x="5" y="9" width="10" height="8" rx="1.5" />
      <path d="M7 9V6.5a3 3 0 015.8-1" />
    </svg>
  ),
  search: (
    <svg {...s}>
      <circle cx="9" cy="9" r="5" />
      <path d="M13 13l4 4" strokeLinecap="round" />
    </svg>
  ),
  share: (
    <svg {...s}>
      <path d="M10 3v9M6.5 6.5L10 3l3.5 3.5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M6 9H5a1 1 0 00-1 1v6a1 1 0 001 1h10a1 1 0 001-1v-6a1 1 0 00-1-1h-1" strokeLinecap="round" />
    </svg>
  ),
  history: (
    <svg {...s}>
      <path d="M4 10a6 6 0 106-6 6 6 0 00-4.6 2.1" strokeLinecap="round" />
      <path d="M4.5 3.5v3h3M10 7v3.2l2.2 1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  sidebar: (
    <svg {...s}>
      <rect x="2.5" y="4" width="15" height="12" rx="3.5" />
      <rect x="5.5" y="7" width="2" height="6" rx="1" />
    </svg>
  ),
  sidebarRight: (
    <svg {...s}>
      <rect x="2.5" y="4" width="15" height="12" rx="3.5" />
      <rect x="12.5" y="7" width="2" height="6" rx="1" />
    </svg>
  ),
  chevron: (
    <svg {...s}>
      <path d="M8 6l4 4-4 4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  sparkle: (
    <svg {...s}>
      <path d="M10 2.8l1.5 4.2a2.4 2.4 0 001.5 1.5l4.2 1.5-4.2 1.5a2.4 2.4 0 00-1.5 1.5L10 17.2 8.5 13a2.4 2.4 0 00-1.5-1.5L2.8 10 7 8.5A2.4 2.4 0 008.5 7z" strokeLinejoin="round" />
    </svg>
  ),
  todo: (
    <svg {...s}>
      <rect x="3" y="4" width="4.5" height="4.5" rx="1.2" />
      <path d="M4.2 13.6l1.1 1.1 2.1-2.4M10 6.3h7M10 13.6h7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  link: (
    <svg {...s}>
      <path d="M8.6 11.4a3 3 0 004.2 0l2.6-2.6a3 3 0 00-4.2-4.2l-1 1M11.4 8.6a3 3 0 00-4.2 0l-2.6 2.6a3 3 0 004.2 4.2l1-1" strokeLinecap="round" />
    </svg>
  ),
  upload: (
    <svg {...s}>
      <path d="M10 13V3.5M6.2 7.2L10 3.4l3.8 3.8M3.5 12.5v2.5a1.5 1.5 0 001.5 1.5h10a1.5 1.5 0 001.5-1.5v-2.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  minus: (
    <svg {...s}>
      <path d="M5 10h10" strokeLinecap="round" />
    </svg>
  ),
  fit: (
    <svg {...s}>
      <path d="M3.5 7.5v-4h4M16.5 7.5v-4h-4M3.5 12.5v4h4M16.5 12.5v4h-4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  undo: (
    <svg {...s}>
      <path d="M7.5 5L4 8.5 7.5 12M4.5 8.5h7a4 4 0 010 8H9" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  redo: (
    <svg {...s}>
      <path d="M12.5 5L16 8.5 12.5 12M15.5 8.5h-7a4 4 0 000 8H11" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  strip: (
    <svg {...s}>
      <rect x="2.5" y="5" width="15" height="10" rx="1.8" />
      <path d="M7.5 5v10M12.5 5v10" />
    </svg>
  ),
  wall: (
    <svg {...s}>
      <rect x="5" y="2.8" width="10" height="14.4" rx="2" />
      <path d="M7.5 6.5h5M7.5 10h5M7.5 13.5h3" strokeLinecap="round" />
    </svg>
  ),
  swatch: (
    <svg {...s}>
      <circle cx="10" cy="10" r="6.8" />
      <circle cx="10" cy="6.6" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="6.9" cy="11.2" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="13.1" cy="11.2" r="1.1" fill="currentColor" stroke="none" />
    </svg>
  ),
  /* ----- The left panel and the top bar (shell) ----- */
  pages: (
    <svg {...s}>
      <rect x="4.5" y="5.5" width="10" height="11" rx="1.8" />
      <path d="M7 3.5h6.7a1.8 1.8 0 011.8 1.8V13" strokeLinecap="round" />
    </svg>
  ),
  page: (
    <svg {...s}>
      <path d="M5.5 3.5h6l3 3v9.2a.8.8 0 01-.8.8H5.5a.8.8 0 01-.8-.8V4.3a.8.8 0 01.8-.8z" strokeLinejoin="round" />
      <path d="M11.5 3.5v3h3" strokeLinejoin="round" />
    </svg>
  ),
  archive: (
    <svg {...s}>
      <rect x="3" y="4" width="14" height="3.6" rx="1" />
      <path d="M4.3 7.6v7.4a1 1 0 001 1h9.4a1 1 0 001-1V7.6M8.2 10.6h3.6" strokeLinecap="round" />
    </svg>
  ),
  sun: (
    <svg {...s}>
      <circle cx="10" cy="10" r="3.2" />
      <path d="M10 2.5v2M10 15.5v2M2.5 10h2M15.5 10h2M4.7 4.7l1.4 1.4M13.9 13.9l1.4 1.4M4.7 15.3l1.4-1.4M13.9 6.1l1.4-1.4" strokeLinecap="round" />
    </svg>
  ),
  moon: (
    <svg {...s}>
      <path d="M15.5 12.5A6.5 6.5 0 017.5 4.5a6.5 6.5 0 108 8z" strokeLinejoin="round" />
    </svg>
  ),
  themeSystem: (
    <svg {...s}>
      <circle cx="10" cy="10" r="6.5" />
      <path d="M10 3.5a6.5 6.5 0 010 13z" fill="currentColor" stroke="none" />
    </svg>
  ),
  /** Bring to front: the filled square on top. */
  front: (
    <svg {...s}>
      <rect x="3.5" y="3.5" width="8.5" height="8.5" rx="1.5" strokeDasharray="2 1.6" />
      <rect x="8" y="8" width="8.5" height="8.5" rx="1.5" fill="currentColor" fillOpacity="0.35" />
    </svg>
  ),
  /** Send to back: the filled square underneath. */
  back: (
    <svg {...s}>
      <rect x="3.5" y="3.5" width="8.5" height="8.5" rx="1.5" fill="currentColor" fillOpacity="0.35" />
      <rect x="8" y="8" width="8.5" height="8.5" rx="1.5" fill="var(--menu-bg, var(--surface))" />
    </svg>
  ),
  /** Zoom to: a magnifier with a frame. */
  zoomTo: (
    <svg {...s}>
      <circle cx="8.8" cy="8.8" r="5" />
      <path d="M12.5 12.5l4 4" strokeLinecap="round" />
      <path d="M6.6 8.8h4.4M8.8 6.6v4.4" strokeLinecap="round" />
    </svg>
  ),
};
