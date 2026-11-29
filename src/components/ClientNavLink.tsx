"use client";

import Link, { type LinkProps } from "next/link";
import { useRouter } from "next/navigation";
import type { ComponentPropsWithoutRef, MouseEvent, ReactNode } from "react";

/** If App Router soft nav does not update the URL (seen on heavy /member/macros routes), hard-navigate. */
const NAV_FALLBACK_MS = 450;

function hrefToAssignUrl(href: LinkProps["href"]): string | null {
  if (typeof href === "string") {
    if (href.startsWith("http://") || href.startsWith("https://")) return href;
    return href;
  }
  if (href && typeof href === "object") {
    let path = href.pathname ?? "/";
    if (href.search) path += href.search.startsWith("?") ? href.search : `?${href.search}`;
    if (href.hash) path += href.hash.startsWith("#") ? href.hash : `#${href.hash}`;
    return path;
  }
  return null;
}

type Props = ComponentPropsWithoutRef<typeof Link> & { prefetch?: boolean };

export function pushWithHardFallback(router: ReturnType<typeof useRouter>, href: LinkProps["href"]) {
  const assignUrl = hrefToAssignUrl(href);
  if (!assignUrl) return;
  const start = window.location.pathname + window.location.search;
  router.push(assignUrl);
  window.setTimeout(() => {
    const now = window.location.pathname + window.location.search;
    if (now === start) window.location.assign(assignUrl);
  }, NAV_FALLBACK_MS);
}

export default function ClientNavLink({ href, children, onClick, prefetch = false, ...rest }: Props) {
  const router = useRouter();

  function handleClick(e: MouseEvent<HTMLAnchorElement>) {
    onClick?.(e);
    if (e.defaultPrevented) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;

    const assignUrl = hrefToAssignUrl(href);
    if (!assignUrl || assignUrl.startsWith("http")) return;

    e.preventDefault();
    const start = window.location.pathname + window.location.search;
    router.push(assignUrl);
    window.setTimeout(() => {
      const now = window.location.pathname + window.location.search;
      if (now === start) window.location.assign(assignUrl);
    }, NAV_FALLBACK_MS);
  }

  return (
    <Link href={href} prefetch={prefetch} onClick={handleClick} {...rest}>
      {children}
    </Link>
  );
}