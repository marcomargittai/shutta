/** Icons for the board's Flows-style frame: 18 px, 1.5 stroke, round caps, no fill. Our own drawings. */
const s = { width: 18, height: 18, viewBox: "0 0 18 18", fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round" } as const;

export const FI = {
  /** Shutta's own mark (build/icon.svg): the four bars, one colour */
  app: (
    <svg width="18" height="18" viewBox="248 248 528 528" fill="currentColor" stroke="none">
      <rect x="256" y="256" width="128" height="256" rx="34" />
      <rect x="512" y="256" width="256" height="128" rx="34" />
      <rect x="640" y="512" width="128" height="256" rx="34" />
      <rect x="256" y="640" width="256" height="128" rx="34" />
    </svg>
  ),
  filter: (
    <svg {...s}>
      <path d="M5 3v12M13 3v12" />
      <circle cx="5" cy="11" r="1.7" />
      <circle cx="13" cy="7" r="1.7" />
    </svg>
  ),
  caret: (
    <svg {...s}>
      <path d="M5.5 7.5L9 11l3.5-3.5" />
    </svg>
  ),
  close: (
    <svg {...s}>
      <path d="M5 5l8 8M13 5l-8 8" />
    </svg>
  ),
  select: (
    <svg {...s}>
      <path d="M4 3.5l9.5 5.2-4.2 1.1-1.9 4.2z" />
    </svg>
  ),
  hand: (
    <svg {...s}>
      <path d="M6.3 9V4.6a1.1 1.1 0 012.2 0V8.5M8.5 8V3.6a1.1 1.1 0 012.2 0V8.5M10.7 8.5V5a1.1 1.1 0 012.2 0v5.6c0 2.7-1.8 4.6-4.5 4.6-2 0-3.2-1-4.2-2.7L2.9 10a1.1 1.1 0 011.8-1.2l1.6 1.6" />
    </svg>
  ),
  bubble: (
    <svg {...s}>
      <path d="M9 14.5c3.6 0 6-2.3 6-5.3S12.6 4 9 4 3 6.2 3 9.2c0 1.2.4 2.3 1.1 3.1L3.5 15l2.9-1a7 7 0 002.6.5z" />
    </svg>
  ),
  plus: (
    <svg {...s}>
      <path d="M9 4v10M4 9h10" />
    </svg>
  ),
  folder: (
    <svg {...s}>
      <path d="M2.5 5.5a1.5 1.5 0 011.5-1.5h3l1.5 1.7h5.5a1.5 1.5 0 011.5 1.5v5.8a1.5 1.5 0 01-1.5 1.5H4a1.5 1.5 0 01-1.5-1.5z" />
    </svg>
  ),
  /** Claude: a chat bubble with a spark */
  claude: (
    <svg {...s}>
      <path d="M8.5 3.5H5a2 2 0 00-2 2v6a2 2 0 002 2h1v2l3-2h4a2 2 0 002-2V9.5" />
      <path d="M13.5 2v4M11.5 4h4" />
    </svg>
  ),
  clip: (
    <svg {...s}>
      <path d="M14.5 8.5l-5.3 5.3a3.2 3.2 0 01-4.5-4.5l5.6-5.6a2.1 2.1 0 013 3l-5.5 5.5a1 1 0 01-1.5-1.5L11.4 5.6" />
    </svg>
  ),
  mic: (
    <svg {...s}>
      <rect x="6.5" y="2.5" width="5" height="8.5" rx="2.5" />
      <path d="M4 9a5 5 0 0010 0M9 14v2" />
    </svg>
  ),
  up: (
    <svg {...s}>
      <path d="M9 14V4.5M5 8.5l4-4 4 4" />
    </svg>
  ),
  gear: (
    <svg {...s}>
      {/* a cog (Lucide's "settings", ISC licence), scaled from 24 to 18 */}
      <g transform="scale(0.75)" strokeWidth="2">
        <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
        <circle cx="12" cy="12" r="3" />
      </g>
    </svg>
  ),
  image: (
    <svg {...s}>
      <rect x="2.5" y="3" width="13" height="12" rx="2" />
      <circle cx="6.5" cy="7" r="1.2" />
      <path d="M15.5 12l-3.5-3.5-6.5 6.5" />
    </svg>
  ),
  /** image generation: a picture with a small spark */
  imageGen: (
    <svg {...s}>
      <path d="M10 3H4.5a2 2 0 00-2 2v8a2 2 0 002 2h8a2 2 0 002-2V8" />
      <path d="M14 1.8v3.6M12.2 3.6h3.6" />
      <path d="M14.5 12.5L11 9l-6 6" />
    </svg>
  ),
  video: (
    <svg {...s}>
      <rect x="2" y="4.5" width="10" height="9" rx="2" />
      <path d="M12 8l4-2.2v6.4L12 10" />
    </svg>
  ),
  videoGen: (
    <svg {...s}>
      <path d="M9 4.5H4a2 2 0 00-2 2v5a2 2 0 002 2h6a2 2 0 002-2V10" />
      <path d="M12 8.5l4-2.2v6.4L12 10.5" />
      <path d="M13 1.5v3.4M11.3 3.2h3.4" />
    </svg>
  ),
  sound: (
    <svg {...s}>
      <path d="M3 7.5v3M6 5v8M9 3v12M12 5.5v7M15 7.5v3" />
    </svg>
  ),
  speech: (
    <svg {...s}>
      <path d="M3 8v2M5.5 6v6M8 4v10M10.5 6.5v5" />
      <path d="M13 6.5a3.5 3.5 0 010 5M14.8 4.8a6 6 0 010 8.4" />
    </svg>
  ),
  music: (
    <svg {...s}>
      <path d="M7 13.5V4l8-1.5V12" />
      <circle cx="5" cy="13.5" r="2" />
      <circle cx="13" cy="12" r="2" />
    </svg>
  ),
  text: (
    <svg {...s}>
      <path d="M4 4.5h10M9 4.5v10" />
    </svg>
  ),
  note: (
    <svg {...s}>
      <path d="M3.5 3.5h11v7l-4 4h-7z" />
      <path d="M10.5 14.5v-4h4" />
    </svg>
  ),
  section: (
    <svg {...s}>
      <rect x="2.5" y="2.5" width="13" height="13" rx="2" strokeDasharray="2.4 2.2" />
    </svg>
  ),
  link: (
    <svg {...s}>
      <path d="M7.5 10.5a3 3 0 004.2 0l2.4-2.4a3 3 0 00-4.2-4.2l-.8.8" />
      <path d="M10.5 7.5a3 3 0 00-4.2 0L3.9 9.9a3 3 0 004.2 4.2l.8-.8" />
    </svg>
  ),
  swatch: (
    <svg {...s}>
      <circle cx="9" cy="9" r="6.5" />
      <path d="M9 2.5v13" />
    </svg>
  ),
  doc: (
    <svg {...s}>
      <path d="M10.5 2.5H5a1.5 1.5 0 00-1.5 1.5v10A1.5 1.5 0 005 15.5h8a1.5 1.5 0 001.5-1.5V6.5z" />
      <path d="M10.5 2.5v4h4M6.5 10h5M6.5 12.5h3" />
    </svg>
  ),
  upload: (
    <svg {...s}>
      <path d="M9 11.5V3M5.5 6.5L9 3l3.5 3.5M3 12v1.5A1.5 1.5 0 004.5 15h9a1.5 1.5 0 001.5-1.5V12" />
    </svg>
  ),
  edit: (
    <svg {...s}>
      <path d="M11.5 3.5l3 3-8 8H3.5v-3z" />
    </svg>
  ),
  upscale: (
    <svg {...s}>
      <path d="M10.5 3h4.5v4.5M15 3l-5.5 5.5M7.5 15H3v-4.5M3 15l5.5-5.5" />
    </svg>
  ),
  cutout: (
    <svg {...s}>
      <circle cx="9" cy="7" r="3" />
      <path d="M3.5 15.5a5.5 5.5 0 0111 0" />
      <path d="M2.5 2.5h2M13.5 2.5h2M2.5 2.5v2M15.5 2.5v2" />
    </svg>
  ),
  extend: (
    <svg {...s}>
      <rect x="2" y="5" width="8" height="8" rx="1.5" />
      <path d="M12.5 9h4M14.5 7l2 2-2 2" />
    </svg>
  ),
  film: (
    <svg {...s}>
      <rect x="2.5" y="3" width="13" height="12" rx="2" />
      <path d="M5.5 3v12M12.5 3v12M2.5 7h3M2.5 11h3M12.5 7h3M12.5 11h3" />
    </svg>
  ),
  download: (
    <svg {...s}>
      <path d="M9 3v8.5M5.5 8L9 11.5 12.5 8M3 13v.5A1.5 1.5 0 004.5 15h9a1.5 1.5 0 001.5-1.5V13" />
    </svg>
  ),
  trash: (
    <svg {...s}>
      <path d="M3 5h12M7 5V3.5h4V5M4.5 5l.7 9.2A1.5 1.5 0 006.7 15.5h4.6a1.5 1.5 0 001.5-1.3L13.5 5M7.5 8v4.5M10.5 8v4.5" />
    </svg>
  ),
  more: (
    <svg {...s}>
      <circle cx="4" cy="9" r=".6" fill="currentColor" />
      <circle cx="9" cy="9" r=".6" fill="currentColor" />
      <circle cx="14" cy="9" r=".6" fill="currentColor" />
    </svg>
  ),
  soundOn: (
    <svg {...s}>
      <path d="M3 7v4h2.5L9 14V4L5.5 7z" />
      <path d="M12 6.5a3.5 3.5 0 010 5M14 4.5a6.5 6.5 0 010 9" />
    </svg>
  ),
  soundOff: (
    <svg {...s}>
      <path d="M3 7v4h2.5L9 14V4L5.5 7z" />
      <path d="M12 7l4 4M16 7l-4 4" />
    </svg>
  ),
  /** Run (round 6): a plain play triangle, rounded like the rest */
  run: (
    <svg {...s}>
      <path d="M5.5 3.8v10.4a.8.8 0 001.2.7l8.3-5.2a.8.8 0 000-1.4L6.7 3.1a.8.8 0 00-1.2.7z" />
    </svg>
  ),
  /** the empty made node: a frame with a spark */
  spark: (
    <svg {...s}>
      <path d="M3 6V4.5A1.5 1.5 0 014.5 3H6M12 3h1.5A1.5 1.5 0 0115 4.5V6M15 12v1.5a1.5 1.5 0 01-1.5 1.5H12M6 15H4.5A1.5 1.5 0 013 13.5V12" />
      <path d="M9.6 5.5L7.4 9.2h3.2l-2.2 3.3" />
    </svg>
  ),
  startFrame: (
    <svg {...s}>
      <path d="M4 4v10" />
      <rect x="7" y="4.5" width="7.5" height="9" rx="1.5" />
    </svg>
  ),
  endFrame: (
    <svg {...s}>
      <path d="M14 4v10" />
      <rect x="3.5" y="4.5" width="7.5" height="9" rx="1.5" />
    </svg>
  ),
  check: (
    <svg {...s}>
      <path d="M4 9.5l3.2 3L14 5.5" />
    </svg>
  ),
  list: (
    <svg {...s}>
      <path d="M6.5 5h8M6.5 9h8M6.5 13h8M3.5 5h0M3.5 9h0M3.5 13h0" />
    </svg>
  ),
  grid: (
    <svg {...s}>
      <rect x="3" y="3" width="5" height="5" rx="1" />
      <rect x="10" y="3" width="5" height="5" rx="1" />
      <rect x="3" y="10" width="5" height="5" rx="1" />
      <rect x="10" y="10" width="5" height="5" rx="1" />
    </svg>
  ),
  search: (
    <svg {...s}>
      <circle cx="8" cy="8" r="4.8" />
      <path d="M11.5 11.5L15 15" />
    </svg>
  ),
  replace: (
    <svg {...s}>
      <path d="M3.5 7a5.5 5.5 0 019.7-2.5L15 6.5M15 3v3.5h-3.5M14.5 11a5.5 5.5 0 01-9.7 2.5L3 11.5M3 15v-3.5h3.5" />
    </svg>
  ),
  wall: (
    <svg {...s}>
      <rect x="4.5" y="2.5" width="9" height="4" rx="1" />
      <rect x="4.5" y="8" width="9" height="7.5" rx="1" />
    </svg>
  ),
  key: (
    <svg {...s}>
      <rect x="2" y="4.5" width="14" height="9" rx="2" />
      <path d="M5 7.5h0M8 7.5h0M11 7.5h0M13 7.5h0M5.5 10.5h7" />
    </svg>
  ),
  sun: (
    <svg {...s}>
      <circle cx="9" cy="9" r="3" />
      <path d="M9 2v1.5M9 14.5V16M16 9h-1.5M3.5 9H2M14 4l-1 1M5 13l-1 1M14 14l-1-1M5 5L4 4" />
    </svg>
  ),
  moon: (
    <svg {...s}>
      <path d="M14.5 11A6 6 0 017 3.5a6 6 0 107.5 7.5z" />
    </svg>
  ),
  system: (
    <svg {...s}>
      <rect x="2.5" y="3.5" width="13" height="9" rx="1.5" />
      <path d="M6.5 15.5h5M9 12.5v3" />
    </svg>
  ),
  tree: (
    <svg {...s}>
      <rect x="2.5" y="2.5" width="13" height="13" rx="2" />
      <path d="M7 2.5v13" />
    </svg>
  ),
  /** round 5: the picture tools' own icons */
  duplicate: (
    <svg {...s}>
      <rect x="6" y="6" width="9" height="9" rx="2" />
      <path d="M12 6V4.5A1.5 1.5 0 0 0 10.5 3h-6A1.5 1.5 0 0 0 3 4.5v6A1.5 1.5 0 0 0 4.5 12H6" />
    </svg>
  ),
  crop: (
    <svg {...s}>
      <path d="M5 2v9.5A1.5 1.5 0 0 0 6.5 13H16M2 5h9.5A1.5 1.5 0 0 1 13 6.5V16" />
    </svg>
  ),
  adjust: (
    <svg {...s}>
      <path d="M3 5h6M13 5h2M3 13h2M9 13h6" />
      <circle cx="11" cy="5" r="2" />
      <circle cx="7" cy="13" r="2" />
    </svg>
  ),
  layers: (
    <svg {...s}>
      <path d="M9 2.8 2.8 6 9 9.2 15.2 6 9 2.8Z" />
      <path d="m2.8 9 6.2 3.2L15.2 9" />
      <path d="m2.8 12 6.2 3.2 6.2-3.2" />
    </svg>
  ),
  angle: (
    <svg {...s}>
      <rect x="2.5" y="5.5" width="9" height="7" rx="1.5" />
      <path d="m11.5 8 4-2v6l-4-2" />
      <path d="M4 3.2a6 6 0 0 1 6-.4" />
    </svg>
  ),
  recolor: (
    <svg {...s}>
      <path d="M9 2.5s4.5 4.6 4.5 8a4.5 4.5 0 0 1-9 0c0-3.4 4.5-8 4.5-8Z" />
      <path d="M6.6 11a2.4 2.4 0 0 0 2.4 2.2" />
    </svg>
  ),
  editText: (
    <svg {...s}>
      <path d="M3 4.5V3h9v1.5M7.5 3v10M5.5 13h4" />
      <path d="m12 15 3.5-3.5-1.5-1.5-3.5 3.5V15Z" />
    </svg>
  ),
  animate: (
    <svg {...s}>
      <rect x="2.5" y="3.5" width="13" height="11" rx="2" />
      <path d="m7.5 6.8 3.8 2.2-3.8 2.2Z" />
    </svg>
  ),
  move: (
    <svg {...s}>
      <rect x="4" y="5" width="10" height="8" rx="1.5" />
      <path d="M1.5 9h1.5M15 9h1.5M9 1.5V3M9 15v1.5" />
    </svg>
  ),
};

/** The type icon for a port. */
export const portIcon = (role: string, kind: string) =>
  role === "start_frame" ? FI.startFrame : role === "end_frame" ? FI.endFrame : kind === "picture" ? FI.image : kind === "video" ? FI.video : kind === "sound" ? FI.sound : FI.text;
