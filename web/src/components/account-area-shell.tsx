"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRef, type CSSProperties } from "react";
import { useObservedHeaderHeight } from "@/hooks/use-observed-header-height";
import { ArrowUp, ArrowUpRight } from "lucide-react";
import { AppTopBar } from "@/components/app-top-bar";
import { SiteFooter } from "@/components/site-footer";
import { PageHeading } from "@/components/ui/page-heading";
import { useMobileTopSection } from "@/hooks/use-mobile-top-section";

interface AccountAreaShellProps {
  title: string;
  description: string;
  children: React.ReactNode;
}

export function AccountAreaShell({ title, description, children }: AccountAreaShellProps) {
  const pathname = usePathname();
  const inWatchlist = pathname === "/watchlist";
  const headerRef = useRef<HTMLElement>(null);
  const height = useObservedHeaderHeight(headerRef);
  const { showBackToTop, scrollToTop } = useMobileTopSection();

  return (
    <div className="min-h-[100dvh]">
      <AppTopBar headerRef={headerRef} />
      <main
        id="main-content"
        style={{ "--account-shell-anchor-offset": height ? height + 16 + "px" : undefined } as CSSProperties}
        className="mx-auto w-full max-w-[1600px] px-3 py-5 sm:px-5 sm:py-7 xl:px-8"
      >
        <PageHeading
          title={title}
          description={description}
          className="mb-4 sm:mb-5"
          action={
            <nav aria-label="账户页面" className="hidden md:flex">
              <Link className="desk-button px-4" href={inWatchlist ? "/holdings" : "/watchlist"}>
                {inWatchlist ? "查看我的持仓" : "查看我的自选"}
                <ArrowUpRight aria-hidden="true" className="h-4 w-4" />
              </Link>
            </nav>
          }
        />
        {children}
      </main>
      <SiteFooter compact />
      {showBackToTop && (
        <button
          type="button"
          onClick={scrollToTop}
          className="fixed bottom-5 right-4 z-50 inline-flex min-h-11 items-center gap-2 rounded-full border border-[var(--card-border)] bg-[var(--card-bg)] px-4 py-3 text-sm font-medium text-theme-primary shadow-lg backdrop-blur md:hidden"
          aria-label="回到顶部"
        >
          <ArrowUp className="h-4 w-4" />
          顶部
        </button>
      )}
    </div>
  );
}
