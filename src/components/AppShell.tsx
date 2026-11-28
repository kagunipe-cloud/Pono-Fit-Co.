"use client";

import { usePathname } from "next/navigation";
import ClientNavLink from "./ClientNavLink";
import Sidebar from "./Sidebar";

export default function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const isEmbed = pathname?.startsWith("/embed");
  const isLanding = pathname === "/small-group-training";
  const isBoardTv = pathname?.startsWith("/admin/the-board/tv");
  const isMarketingTv = pathname?.startsWith("/admin/in-store-marketing/tv");
  const isPublicBoard = pathname === "/board" || pathname?.startsWith("/board/");
  const isLobbyTv = pathname?.startsWith("/lobby-tv/");
  const isInStoreMarketingTv = pathname === "/ismtv";

  if (isEmbed || isLanding || isBoardTv || isMarketingTv || isPublicBoard || isLobbyTv || isInStoreMarketingTv) {
    return <>{children}</>;
  }

  return (
    <div className="flex min-h-screen">
      <Sidebar />
      {/* min-h-0: flex default min-height:auto lets main grow past the viewport so overflow-auto
          never scrolls; window scroll breaks sticky table headers. */}
      <main className="flex min-h-0 flex-1 flex-col overflow-auto bg-gradient-to-r from-white to-brand-200 p-4 pt-14 md:p-6 md:pt-6">
        <div className="min-h-0 flex-1">{children}</div>
        <footer className="mt-12 pt-6 border-t border-stone-200 text-sm text-stone-500 text-center">
          <ClientNavLink href="/privacy" className="text-brand-600 hover:underline">
            Privacy Policy
          </ClientNavLink>
          {" · "}
          <ClientNavLink href="/terms" className="text-brand-600 hover:underline">
            Terms of Service
          </ClientNavLink>
          <p className="mt-2">© 2026 PBJB LLC. All rights reserved.</p>
        </footer>
      </main>
    </div>
  );
}
