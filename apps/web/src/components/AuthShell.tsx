import { ThemeToggle } from './ThemeToggle';
import { BrandMark } from './Logo';

export function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen">
      <aside className="relative hidden w-[44%] max-w-[560px] flex-col justify-between overflow-hidden bg-[#171615] p-10 text-[#f8f7f3] lg:flex">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'radial-gradient(600px 420px at 15% 12%, rgba(214,173,89,0.20), transparent 60%), radial-gradient(520px 420px at 90% 95%, rgba(214,173,89,0.10), transparent 65%)',
          }}
        />
        <div className="relative">
          <BrandMark dark size={40} />
        </div>
        <div className="relative">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/branding/emblem-transparent.png" alt="" width={132} height={132} className="mb-8 opacity-90" />
          <p className="font-[family-name:var(--font-display)] text-3xl font-bold leading-tight">
            Hospitality,
            <br />
            beautifully connected.
          </p>
          <p className="mt-4 max-w-sm text-sm leading-relaxed text-[#b7b2a8]">
            One elegant platform for your restaurant, hotel, kitchen, cash desk and back office — from the guest&apos;s first scan to the
            final report.
          </p>
        </div>
        <p className="relative text-xs text-[#8d887f]">© {new Date().getFullYear()} AUREVIA. All rights reserved.</p>
      </aside>

      <main className="relative flex flex-1 flex-col">
        <div className="absolute right-4 top-4 z-10">
          <ThemeToggle />
        </div>
        <div className="flex items-center justify-between p-6 lg:hidden">
          <BrandMark size={34} />
        </div>
        <div className="flex flex-1 items-center justify-center px-6 py-10">
          <div className="w-full max-w-md">{children}</div>
        </div>
      </main>
    </div>
  );
}
