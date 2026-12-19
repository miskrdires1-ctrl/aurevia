export function BrandMark({ size = 36, dark = false }: { size?: number; dark?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={dark ? '/branding/emblem-dark.png' : '/branding/emblem-transparent.png'} alt="" width={size} height={size} className="rounded-lg" />
      <span className={`font-[family-name:var(--font-display)] font-extrabold tracking-[0.28em] ${dark ? 'text-[#f8f7f3]' : 'text-ink'}`} style={{ fontSize: size * 0.42 }}>
        AUREVIA
      </span>
    </span>
  );
}

export function BrandLockup({ variant = 'dark', height = 220 }: { variant?: 'dark' | 'light' | 'compact'; height?: number }) {
  const src = variant === 'light' ? '/branding/lockup-light.png' : variant === 'compact' ? '/branding/lockup-compact.png' : '/branding/lockup-dark.png';
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="AUREVIA — Hospitality, beautifully connected." height={height} style={{ height, width: 'auto' }} className="select-none" draggable={false} />;
}
