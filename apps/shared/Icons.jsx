import React from 'react';

function Svg({ size = 18, className = '', children, viewBox = '0 0 24 24' }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox={viewBox}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      style={{ flexShrink: 0, display: 'inline-block', verticalAlign: 'middle' }}
    >
      {children}
    </svg>
  );
}

export function IconAdmin({ size = 20, className = '' }) {
  return (
    <Svg size={size} className={className}>
      <path d="M12 3l7 3v5c0 4.5-3 8.2-7 9.5C8 19.2 5 15.5 5 11V6l7-3z" />
      <circle cx="12" cy="10.5" r="2.2" />
      <path d="M8.5 16c.8-1.4 2-2 3.5-2s2.7.6 3.5 2" />
    </Svg>
  );
}

export function IconHospital({ size = 20, className = '' }) {
  return (
    <Svg size={size} className={className}>
      <rect x="4" y="4" width="16" height="16" rx="2" />
      <path d="M12 8v8" />
      <path d="M8 12h8" />
    </Svg>
  );
}

export function IconScience({ size = 20, className = '' }) {
  return (
    <Svg size={size} className={className}>
      <path d="M9 3h6" />
      <path d="M10 3v5.5L5.2 17.6A2 2 0 0 0 7 20.5h10a2 2 0 0 0 1.8-2.9L14 8.5V3" />
      <path d="M7.5 14.5h9" />
    </Svg>
  );
}

export function IconEncrypted({ size = 20, className = '' }) {
  return (
    <Svg size={size} className={className}>
      <path d="M12 2.5l7 3.2v5.8c0 4.7-3 8.6-7 10-4-1.4-7-5.3-7-10V5.7l7-3.2z" />
      <rect x="9.2" y="11" width="5.6" height="4.5" rx="1" />
      <path d="M10.4 11V9.5a1.6 1.6 0 0 1 3.2 0V11" />
    </Svg>
  );
}

export function IconShieldLock({ size = 16, className = '' }) {
  return (
    <Svg size={size} className={className}>
      <path d="M12 3l6.5 2.8v5.2c0 4.2-2.7 7.8-6.5 9.2-3.8-1.4-6.5-5-6.5-9.2V5.8L12 3z" />
      <circle cx="12" cy="11" r="1.4" />
      <path d="M12 12.4v2.1" />
    </Svg>
  );
}

export function IconQrScanner({ size = 18, className = '' }) {
  return (
    <Svg size={size} className={className}>
      <path d="M4 8V5a1 1 0 0 1 1-1h3" />
      <path d="M16 4h3a1 1 0 0 1 1 1v3" />
      <path d="M20 16v3a1 1 0 0 1-1 1h-3" />
      <path d="M8 20H5a1 1 0 0 1-1-1v-3" />
      <rect x="7.5" y="7.5" width="3" height="3" />
      <rect x="13.5" y="7.5" width="3" height="3" />
      <rect x="7.5" y="13.5" width="3" height="3" />
      <path d="M14 14h2.5v2.5" />
    </Svg>
  );
}

export function IconCopy({ size = 16, className = '' }) {
  return (
    <Svg size={size} className={className}>
      <rect x="9" y="9" width="11" height="11" rx="1.5" />
      <path d="M5 15H4a1.5 1.5 0 0 1-1.5-1.5V4A1.5 1.5 0 0 1 4 2.5h9.5A1.5 1.5 0 0 1 15 4v1" />
    </Svg>
  );
}

export function IconDownload({ size = 16, className = '' }) {
  return (
    <Svg size={size} className={className}>
      <path d="M12 4v11" />
      <path d="M7.5 11.5L12 16l4.5-4.5" />
      <path d="M4 19h16" />
    </Svg>
  );
}

export function IconRefresh({ size = 16, className = '' }) {
  return (
    <Svg size={size} className={className}>
      <path d="M20 11a8 8 0 0 0-14.5-4.5L4 8" />
      <path d="M4 4v4h4" />
      <path d="M4 13a8 8 0 0 0 14.5 4.5L20 16" />
      <path d="M20 20v-4h-4" />
    </Svg>
  );
}

export function IconVisibilityOff({ size = 18, className = '' }) {
  return (
    <Svg size={size} className={className}>
      <path d="M3 3l18 18" />
      <path d="M10.6 10.6a2.5 2.5 0 0 0 3.5 3.5" />
      <path d="M9.4 5.3A10.2 10.2 0 0 1 12 5c5.5 0 9.3 4.5 10 7-.4 1.3-1.4 3-3 4.4" />
      <path d="M6.2 6.6C4.2 8 2.8 10.1 2 12c.7 2.5 4.5 7 10 7 1.6 0 3.1-.4 4.4-1" />
    </Svg>
  );
}

export function IconVerified({ size = 18, className = '' }) {
  return (
    <Svg size={size} className={className}>
      <path d="M12 3l2.2 1.8 2.8-.2.9 2.7 2.4 1.5-.8 2.7.8 2.7-2.4 1.5-.9 2.7-2.8-.2L12 21l-2.2-1.8-2.8.2-.9-2.7-2.4-1.5.8-2.7-.8-2.7 2.4-1.5.9-2.7 2.8.2L12 3z" />
      <path d="M9 12.2l2 2 4.2-4.2" />
    </Svg>
  );
}

export function IconCheckCircle({ size = 18, className = '' }) {
  return (
    <Svg size={size} className={className}>
      <circle cx="12" cy="12" r="9" />
      <path d="M8.5 12.3l2.4 2.4 4.8-4.8" />
    </Svg>
  );
}

export function IconInfo({ size = 18, className = '' }) {
  return (
    <Svg size={size} className={className}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5" />
      <circle cx="12" cy="7.8" r=".7" fill="currentColor" stroke="none" />
    </Svg>
  );
}

export function IconAdd({ size = 16, className = '' }) {
  return (
    <Svg size={size} className={className}>
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </Svg>
  );
}

export function IconLockOpen({ size = 18, className = '' }) {
  return (
    <Svg size={size} className={className}>
      <rect x="5" y="10.5" width="14" height="9.5" rx="2" />
      <path d="M8 10.5V7.5a4 4 0 0 1 7.7-1.5" />
    </Svg>
  );
}

export function IconLock({ size = 18, className = '' }) {
  return (
    <Svg size={size} className={className}>
      <rect x="5" y="10.5" width="14" height="9.5" rx="2" />
      <path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" />
    </Svg>
  );
}

export function IconKey({ size = 20, className = '' }) {
  return (
    <Svg size={size} className={className}>
      <circle cx="8" cy="14" r="3.5" />
      <path d="M10.8 11.8L19 4" />
      <path d="M16 7l2.5 2.5" />
      <path d="M14 9l2 2" />
    </Svg>
  );
}

export function IconPin({ size = 18, className = '' }) {
  return (
    <Svg size={size} className={className}>
      <rect x="3" y="6" width="18" height="12" rx="2" />
      <path d="M7.5 12h.01" />
      <path d="M12 12h.01" />
      <path d="M16.5 12h.01" />
    </Svg>
  );
}

export function IconMemory({ size = 18, className = '' }) {
  return (
    <Svg size={size} className={className}>
      <rect x="7" y="7" width="10" height="10" rx="1.5" />
      <path d="M10 4v3M14 4v3M10 17v3M14 17v3M4 10h3M4 14h3M17 10h3M17 14h3" />
    </Svg>
  );
}

export function IconWallet({ size = 18, className = '' }) {
  return (
    <Svg size={size} className={className}>
      <rect x="3" y="6" width="18" height="13" rx="2" />
      <path d="M16 12.5h5" />
      <circle cx="16.5" cy="12.5" r="1" fill="currentColor" stroke="none" />
      <path d="M6 6V4.5A1.5 1.5 0 0 1 7.5 3H18" />
    </Svg>
  );
}

export function IconFingerprint({ size = 18, className = '' }) {
  return (
    <Svg size={size} className={className}>
      <path d="M7 11a5 5 0 0 1 10 0v2" />
      <path d="M10 11a2 2 0 0 1 4 0v5" />
      <path d="M7 14.5v2" />
      <path d="M12 18v2" />
      <path d="M5 9.5a7.5 7.5 0 0 1 14 0" />
    </Svg>
  );
}

export function IconEmpty({ size = 26, className = '' }) {
  return (
    <Svg size={size} className={className}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M8.5 12h7" />
    </Svg>
  );
}

export function IconLogout({ size = 16, className = '' }) {
  return (
    <Svg size={size} className={className}>
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <path d="M16 17l5-5-5-5" />
      <path d="M21 12H9" />
    </Svg>
  );
}

export function IconEye({ size = 17, className = '' }) {
  return (
    <Svg size={size} className={className}>
      <path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12s-3.5 6.5-9.5 6.5S2.5 12 2.5 12Z" />
      <circle cx="12" cy="12" r="3" />
    </Svg>
  );
}

export function IconEyeOff({ size = 17, className = '' }) {
  return (
    <Svg size={size} className={className}>
      <path d="M3 3l18 18" />
      <path d="M10.6 5.7A9.6 9.6 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a16.5 16.5 0 0 1-4.1 4.8" />
      <path d="M6.7 6.7A16.5 16.5 0 0 0 2.5 12s3.5 6.5 9.5 6.5c1.6 0 3-.4 4.3-1" />
      <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />
    </Svg>
  );
}
