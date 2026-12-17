import React, {useMemo} from 'react';
import qrcode from 'qrcode-generator';

/**
 * 100% offline, zero-network vector QR Code (ISO/IEC 18004) for the Full HD wall.
 * Renders a crisp inline SVG with high-contrast quiet zone readable across a banquet hall.
 */
export function QrSvg({value, size = 180, label = 'QR Code da galeria'}) {
  const matrix = useMemo(() => {
    if (!value || typeof value !== 'string') return null;
    try {
      const qr = qrcode(0, 'M');
      qr.addData(value);
      qr.make();
      const count = qr.getModuleCount();
      const rects = [];
      for (let r = 0; r < count; r += 1) {
        for (let c = 0; c < count; c += 1) {
          if (qr.isDark(r, c)) {
            rects.push(`M${c + 2},${r + 2}h1v1h-1z`);
          }
        }
      }
      return {viewSize: count + 4, path: rects.join('')};
    } catch {
      return null;
    }
  }, [value]);

  if (!matrix) return null;

  return (
    <svg
      className="qr-svg"
      width={size}
      height={size}
      viewBox={`0 0 ${matrix.viewSize} ${matrix.viewSize}`}
      role="img"
      aria-label={label}
      shapeRendering="crispEdges"
    >
      <rect width={matrix.viewSize} height={matrix.viewSize} rx="1.5" fill="#F6EFE2" />
      <path d={matrix.path} fill="#0D1B35" />
    </svg>
  );
}
