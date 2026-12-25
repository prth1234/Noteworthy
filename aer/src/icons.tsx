import type { JSX } from "preact";

type P = { size?: number; class?: string };
const base = (size = 14, cls?: string): JSX.SVGAttributes<SVGSVGElement> => ({
  width: size,
  height: size,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.8,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  class: cls,
});

export const IconSidebar = ({ size = 15, class: c }: P) => (
  <svg {...base(size, c)}><rect x="3" y="4" width="18" height="16" rx="3" /><line x1="9" y1="4" x2="9" y2="20" /></svg>
);
export const IconCompose = ({ size = 14, class: c }: P) => (
  <svg {...base(size, c)}><path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" /><path d="M18.5 2.5a2.1 2.1 0 0 1 3 3L12 15l-4 1 1-4Z" /></svg>
);
export const IconSearch = ({ size = 14, class: c }: P) => (
  <svg {...base(size, c)}><circle cx="11" cy="11" r="7" /><line x1="20" y1="20" x2="16.2" y2="16.2" /></svg>
);
export const IconHeart = ({ size = 14, class: c, filled }: P & { filled?: boolean }) => (
  <svg {...base(size, c)} fill={filled ? "currentColor" : "none"}><path d="M12 20.5s-7.5-4.6-9.5-9.2C1 7.6 3.5 4 7 4c2 0 3.7 1.1 5 2.7C13.3 5.1 15 4 17 4c3.5 0 6 3.6 4.5 7.3-2 4.6-9.5 9.2-9.5 9.2Z" /></svg>
);
export const IconTag = ({ size = 13, class: c }: P) => (
  <svg {...base(size, c)}><path d="M20.6 13.4 12.4 21.6a2 2 0 0 1-2.8 0L2 14V4h10l8.6 8.6a1.1 1.1 0 0 1 0 .8Z" /><circle cx="7.5" cy="8.5" r="1.2" fill="currentColor" stroke="none" /></svg>
);
export const IconChevron = ({ direction, size = 14 }: { direction: "left" | "right"; size?: number }) => (
  <svg {...base(size)} aria-hidden="true"><path d={direction === "left" ? "m14 7-5 5 5 5" : "m10 7 5 5-5 5"} /></svg>
);
export const IconDots = ({ size = 14, class: c }: P) => (
  <svg {...base(size, c)} fill="currentColor" stroke="none"><circle cx="5" cy="12" r="1.7" /><circle cx="12" cy="12" r="1.7" /><circle cx="19" cy="12" r="1.7" /></svg>
);
export const IconDotsSixVertical = ({ size = 14, class: c }: P) => (
  <svg width={size} height={size} viewBox="0 0 256 256" fill="currentColor" stroke="none" class={c}>
    <circle cx="92" cy="60" r="16" />
    <circle cx="164" cy="60" r="16" />
    <circle cx="92" cy="128" r="16" />
    <circle cx="164" cy="128" r="16" />
    <circle cx="92" cy="196" r="16" />
    <circle cx="164" cy="196" r="16" />
  </svg>
);
export const IconPlus = ({ size = 14, class: c }: P) => (
  <svg {...base(size, c)}><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></svg>
);
export const IconPin = ({ size = 12, filled, class: c }: P & { filled?: boolean }) =>
  filled ? (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" stroke="none" class={c}>
      <path d="M12.8636 3.26029C13.9444 1.74708 16.1254 1.56658 17.4403 2.88151L21.1185 6.55974C22.4335 7.87467 22.2529 10.0556 20.7397 11.1364L16.4786 14.1801C16.1638 14.405 16 14.7306 16 15V17.5C16 18.907 15.0409 19.9513 13.976 20.4105C12.9046 20.8724 11.4792 20.8468 10.4568 19.8244L8.02332 17.3909L3.70711 21.7071C3.31658 22.0977 2.68342 22.0977 2.29289 21.7071C1.90237 21.3166 1.90237 20.6835 2.29289 20.2929L6.60911 15.9767L4.17567 13.5433C3.1532 12.5208 3.12762 11.0955 3.58957 10.024C4.04871 8.95911 5.09306 8.00003 6.5 8.00003H9C9.26948 8.00003 9.59505 7.83624 9.81994 7.52139L12.8636 3.26029Z" />
    </svg>
  ) : (
    <svg {...base(size, c)}><path d="m15 4 5 5-3 3-2-1-4 4 1 3-1 1-4-4-4 4-1-1 4-4-4-4 1-1 3 1 4-4-1-2 3-3Z" /></svg>
  );
export const IconCopy = ({ size = 12, class: c }: P) => (
  <svg {...base(size, c)}><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></svg>
);
export const IconCheck = ({ size = 12, class: c }: P) => (
  <svg {...base(size, c)}><polyline points="20 6 9 17 4 12" /></svg>
);
export const IconTrash = ({ size = 12, class: c }: P) => (
  <svg {...base(size, c)}><polyline points="3 6 5 6 21 6" /><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /></svg>
);
export const IconRestore = ({ size = 12, class: c }: P) => (
  <svg {...base(size, c)}><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /></svg>
);
export const IconLock = ({ size = 13, locked, class: c }: P & { locked?: boolean }) =>
  locked ? (
    <svg {...base(size, c)}><rect x="5" y="11" width="14" height="10" rx="2" fill="currentColor" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></svg>
  ) : (
    <svg {...base(size, c)}><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 7.6-1.7" /></svg>
  );
export const IconCommand = ({ size = 128, class: c }: P) => (
  <svg {...base(size, c)} strokeWidth={1.6}>
    <path d="M18 3a3 3 0 0 0-3 3v12a3 3 0 0 0 3 3 3 3 0 0 0 3-3 3 3 0 0 0-3-3H6a3 3 0 0 0-3 3 3 3 0 0 0 3 3 3 3 0 0 0 3-3V6a3 3 0 0 0-3-3 3 3 0 0 0-3 3 3 3 0 0 0 3 3h12a3 3 0 0 0 3-3 3 3 0 0 0-3-3z" />
  </svg>
);
export const IconFilter = ({ size = 12, class: c }: P) => (
  <svg {...base(size, c)}>
    <line x1="3" y1="6" x2="21" y2="6" />
    <line x1="6" y1="12" x2="18" y2="12" />
    <line x1="10" y1="18" x2="14" y2="18" />
  </svg>
);
export const IconSort = ({ size = 12, class: c }: P) => (
  <svg {...base(size, c)}>
    <line x1="3" y1="6" x2="13" y2="6" />
    <line x1="3" y1="11" x2="10" y2="11" />
    <line x1="3" y1="16" x2="7" y2="16" />
    <path d="M18 4v16m-3-3 3 3 3-3" />
  </svg>
);
export const IconDot = ({ size = 15, color = "#facc15", class: c }: P & { color?: string }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill={color} class={c}>
    <circle cx="8" cy="8" r="5" />
  </svg>
);
export const IconSaved = ({ size = 14, class: c }: P) => (
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" class={c}>
    <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" fill="#facc15" />
  </svg>
);
export const IconBookmarkOutline = ({ size = 12, class: c }: P) => (
  <svg {...base(size, c)} aria-hidden="true">
    <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
  </svg>
);
export const IconSpinner = ({ size = 13, class: c }: P) => (
  <svg {...base(size, c)} strokeWidth={2}>
    <g>
      <animateTransform attributeName="transform" type="rotate" from="0 12 12" to="360 12 12" dur="0.75s" repeatCount="indefinite" />
      <path d="M12 2v4" />
      <path d="m16.2 7.8 2.9-2.9" />
      <path d="M18 12h4" />
      <path d="m16.2 16.2 2.9 2.9" />
      <path d="M12 18v4" />
      <path d="m4.9 19.1 2.9-2.9" />
      <path d="M2 12h4" />
      <path d="m4.9 4.9 2.9 2.9" />
    </g>
  </svg>
);
