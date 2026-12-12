import type { WallpaperSettings } from '../hooks/useCompanion.js';

export interface BackgroundLayerProps {
  readonly wallpaper: WallpaperSettings;
}

export function BackgroundLayer({ wallpaper }: BackgroundLayerProps) {
  return (
    <div className="bg-root" aria-hidden="true">
      {wallpaper.imageUrl ? (
        <div
          className="bg-image"
          style={{
            backgroundImage: `url("${wallpaper.imageUrl}")`,
            backgroundSize: wallpaper.fit,
            filter: `blur(${wallpaper.blurPx}px)`,
            transform: wallpaper.blurPx > 0 ? 'scale(1.06)' : 'none',
          }}
        />
      ) : (
        <div className="bg-celestial">
          <div className="bg-orb orb-a" />
          <div className="bg-orb orb-b" />
          <div className="bg-orb orb-c" />
          <div className="bg-stars" />
        </div>
      )}
      <div
        className="bg-dim"
        style={{
          background: `radial-gradient(circle at 50% 45%, rgba(8, 10, 24, ${(wallpaper.dimOpacity * 0.65).toFixed(2)}) 0%, rgba(5, 7, 18, ${Math.min(0.92, wallpaper.dimOpacity + 0.25).toFixed(2)}) 100%)`,
        }}
      />
    </div>
  );
}
