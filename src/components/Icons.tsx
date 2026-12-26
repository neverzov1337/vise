import React from "react";

interface IconProps {
  size?: number;
  className?: string;
}

/* Precision 16x16 optical icon system (rendered 1:1 at 16px, 2:1 at 32px for hero mark).
   Every glyph shares the [2..14] safe area and uniform 1.35px stroke weight.
   Window caption controls use a dedicated 10x10 grid snapped to .5px for razor 1px edges. */
const iconProps = (size: number, className?: string) => ({
  width: size,
  height: size,
  viewBox: "0 0 16 16",
  fill: "none",
  shapeRendering: "geometricPrecision" as const,
  className,
  "aria-hidden": true as const,
});

const strokeProps = {
  stroke: "currentColor",
  strokeWidth: 1.35,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
};

/* Architectural vise jaws gripping a centered precision block (pure integer coordinates) */
export const IconViseMark: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...iconProps(size, className)} shapeRendering="crispEdges">
    <rect x="2" y="2" width="2" height="12" fill="currentColor" />
    <rect x="12" y="2" width="2" height="12" fill="currentColor" />
    <rect x="6" y="4" width="4" height="8" fill="currentColor" opacity="0.48" />
  </svg>
);

export const IconSidebar: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...iconProps(size, className)} {...strokeProps}>
    <rect x="2" y="2.5" width="12" height="11" rx="2" />
    <path d="M5.5 2.5v11" />
  </svg>
);

export const IconPlus: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...iconProps(size, className)} {...strokeProps}>
    <path d="M8 3.25v9.5M3.25 8h9.5" />
  </svg>
);

export const IconSearch: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...iconProps(size, className)} {...strokeProps}>
    <circle cx="7.25" cy="7.25" r="4.25" />
    <path d="M10.35 10.35L13.5 13.5" />
  </svg>
);

export const IconChevronDown: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...iconProps(size, className)} {...strokeProps}>
    <path d="M4.5 6.25L8 9.75l3.5-3.5" />
  </svg>
);

export const IconChevronLeft: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...iconProps(size, className)} {...strokeProps}>
    <path d="M9.75 4.5L6.25 8l3.5 3.5" />
  </svg>
);

export const IconChevronRight: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...iconProps(size, className)} {...strokeProps}>
    <path d="M6.25 4.5L9.75 8l-3.5 3.5" />
  </svg>
);

export const IconFolder: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...iconProps(size, className)} {...strokeProps}>
    <path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h2.3l1.4 1.5h5.3A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5z" />
  </svg>
);

/* Open-corner folder-plus so the + never cramps inside the folder cavity */
export const IconFolderPlus: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...iconProps(size, className)} {...strokeProps}>
    <path d="M14 7.25V6a1.5 1.5 0 0 0-1.5-1.5H7.2L5.8 3H3.5A1.5 1.5 0 0 0 2 4.5v7A1.5 1.5 0 0 0 3.5 13h4.25" />
    <path d="M11.5 8.75v4.5M9.25 11h4.5" />
  </svg>
);

/* Full 270-degree dial optically centered at (8, 8.0) matching IconLayers mass */
export const IconGauge: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...iconProps(size, className)} {...strokeProps}>
    <path d="M4.15 12.65a5.45 5.45 0 1 1 7.7 0" />
    <path d="M8 8.8l2.55-2.55" />
    <circle cx="8" cy="8.8" r="1.05" fill="currentColor" stroke="none" />
  </svg>
);

/* Equal 2.75px isometric pitch inside [2.25..13.75] x [2.5..13.5] */
export const IconLayers: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...iconProps(size, className)} {...strokeProps}>
    <path d="M8 2.5L13.75 5.25 8 8 2.25 5.25z" />
    <path d="M2.25 8L8 10.75l5.75-2.75" />
    <path d="M2.25 10.75L8 13.5l5.75-2.75" />
  </svg>
);

/* Compact symmetric 6-tooth machined gear matching [2.7..13.3] optical bounds */
export const IconSettings: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...iconProps(size, className)} {...strokeProps}>
    <path d="M6.82 4.23L7.16 2.72L8.84 2.72L9.18 4.23L10.67 5.09L12.16 4.63L12.99 6.08L11.85 7.14L11.85 8.86L12.99 9.92L12.16 11.37L10.67 10.91L9.18 11.77L8.84 13.28L7.16 13.28L6.82 11.77L5.33 10.91L3.84 11.37L3.01 9.92L4.15 8.86L4.15 7.14L3.01 6.08L3.84 4.63L5.33 5.09Z" />
    <circle cx="8" cy="8" r="1.9" />
  </svg>
);

export const IconCopy: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...iconProps(size, className)} {...strokeProps}>
    <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
    <path d="M10.5 5.5V3.75A1.25 1.25 0 0 0 9.25 2.5h-5.5A1.25 1.25 0 0 0 2.5 3.75v5.5a1.25 1.25 0 0 0 1.25 1.25H5.5" />
  </svg>
);

export const IconCheck: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...iconProps(size, className)} {...strokeProps} strokeWidth={1.6}>
    <path d="M3.25 8.5l3 3 6.5-6.75" />
  </svg>
);

/* Symmetric centered refresh arc with tangent-aligned arrowhead */
export const IconRefresh: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...iconProps(size, className)} {...strokeProps}>
    <path d="M12.68 8.82a4.75 4.75 0 1 1-.65-3.34" />
    <path d="M12.05 3.0v2.5h-2.5" />
  </svg>
);

export const IconArrowUp: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...iconProps(size, className)} {...strokeProps} strokeWidth={1.65}>
    <path d="M8 12.25V3.75M4.5 7.25L8 3.75l3.5 3.5" />
  </svg>
);

export const IconStop: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...iconProps(size, className)}>
    <rect x="4.5" y="4.5" width="7" height="7" rx="1.4" fill="currentColor" />
  </svg>
);

export const IconPlay: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...iconProps(size, className)}>
    <path
      d="M5.25 3.5L12.5 8l-7.25 4.5z"
      fill="currentColor"
      stroke="currentColor"
      strokeWidth="0.8"
      strokeLinejoin="round"
    />
  </svg>
);

export const IconTrash: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...iconProps(size, className)} {...strokeProps}>
    <path d="M3 4.5h10" />
    <path d="M6 4.5V3.25a.75.75 0 0 1 .75-.75h2.5a.75.75 0 0 1 .75.75V4.5" />
    <path d="M4.25 4.5l.6 8a1 1 0 0 0 1 .92h4.3a1 1 0 0 0 1-.92l.6-8" />
  </svg>
);

export const IconFile: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...iconProps(size, className)} {...strokeProps}>
    <path d="M4.25 2.5H9L12.5 6v6.75a.75.75 0 0 1-.75.75h-7.5a.75.75 0 0 1-.75-.75V3.25a.75.75 0 0 1 .75-.75z" />
    <path d="M9 2.5V6h3.5" />
  </svg>
);

export const IconDownload: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...iconProps(size, className)} {...strokeProps}>
    <path d="M8 2.5v7.25M5 6.75l3 3 3-3M3 12.75h10" />
  </svg>
);

/* Broken rails snapped to .5px around hollow circles so hover backgrounds stay seamless */
export const IconSliders: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...iconProps(size, className)} {...strokeProps}>
    <path d="M2.5 5.5h2M8 5.5h5.5" />
    <circle cx="6.25" cy="5.5" r="1.75" />
    <path d="M2.5 10.5h5.5M11.5 10.5h2" />
    <circle cx="9.75" cy="10.5" r="1.75" />
  </svg>
);

export const IconAlert: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...iconProps(size, className)} {...strokeProps}>
    <path d="M8 2.75L13.5 12.75H2.5z" />
    <path d="M8 6.5v2.75" />
    <circle cx="8" cy="11.15" r="0.7" fill="currentColor" stroke="none" />
  </svg>
);

export const IconSun: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...iconProps(size, className)} {...strokeProps}>
    <circle cx="8" cy="8" r="2.75" />
    <path d="M8 2.25v1.15M8 12.6v1.15M2.25 8h1.15M12.6 8h1.15M3.93 3.93l.82.82M11.25 11.25l.82.82M12.07 3.93l-.82.82M4.75 11.25l-.82.82" />
  </svg>
);

export const IconMoon: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...iconProps(size, className)} {...strokeProps}>
    <path d="M12.5 9.75A4.9 4.9 0 0 1 6.25 3.5a5.1 5.1 0 1 0 6.25 6.25z" />
  </svg>
);

export const IconExternal: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...iconProps(size, className)} {...strokeProps}>
    <path d="M9.5 2.75h3.75V6.5M13 3L7.5 8.5" />
    <path d="M12.75 9.25v2.5a1.5 1.5 0 0 1-1.5 1.5h-7a1.5 1.5 0 0 1-1.5-1.5v-7a1.5 1.5 0 0 1 1.5-1.5h2.5" />
  </svg>
);

export const IconCloseX: React.FC<IconProps> = ({ size = 10, className }) => (
  <svg width={size} height={size} viewBox="0 0 10 10" fill="none" shapeRendering="geometricPrecision" className={className} aria-hidden="true">
    <path d="M0.75 0.75l8.5 8.5M9.25 0.75l-8.5 8.5" stroke="currentColor" strokeWidth="1.05" strokeLinecap="round" />
  </svg>
);

export const IconWinMin: React.FC<IconProps> = ({ size = 10 }) => (
  <svg width={size} height={size} viewBox="0 0 10 10" fill="none" shapeRendering="crispEdges" aria-hidden="true">
    <path d="M0 5.5h10" stroke="currentColor" strokeWidth="1" />
  </svg>
);

export const IconWinMax: React.FC<IconProps> = ({ size = 10 }) => (
  <svg width={size} height={size} viewBox="0 0 10 10" fill="none" shapeRendering="crispEdges" aria-hidden="true">
    <rect x="0.5" y="0.5" width="9" height="9" stroke="currentColor" strokeWidth="1" />
  </svg>
);

export const IconTerminal: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...iconProps(size, className)} {...strokeProps}>
    <rect x="2" y="2.75" width="12" height="10.5" rx="1.8" />
    <path d="M4.75 6.25L7 8l-2.25 1.75M8.25 10h2.75" />
  </svg>
);

export const IconWrench: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...iconProps(size, className)} {...strokeProps}>
    <path d="M9.6 3.1a3.2 3.2 0 0 0-3.7 4.4L2.9 10.5a1.5 1.5 0 1 0 2.1 2.1l3-3a3.2 3.2 0 0 0 4.4-3.7l-1.9 1.9-2-2 1.9-1.9z" />
  </svg>
);

export const IconEdit: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...iconProps(size, className)} {...strokeProps}>
    <path d="M9.75 3.25l3 3L6 13H3v-3z" />
    <path d="M8.5 4.5l3 3" />
  </svg>
);

export const IconPanelRight: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...iconProps(size, className)} {...strokeProps}>
    <rect x="2" y="2.5" width="12" height="11" rx="2" />
    <path d="M10.5 2.5v11" />
  </svg>
);
