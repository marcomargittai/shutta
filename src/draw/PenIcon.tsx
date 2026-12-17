/** The Draw tool's glyph (round 6, D6): a small pen with a red tip. Takes the button's colour for the body. */
export function PenIcon({ size = 18 }: { size?: number }) {
  return (
    <svg className="dw-pen" viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M15.5 4.5l4 4L10 18l-4.5 1.2L6.7 14.7z" />
      <path d="M13.2 6.8l4 4" />
      <path className="tip" d="M6.7 14.7l2.6 2.6-3.8 1.2z" strokeWidth="1.2" />
    </svg>
  );
}
