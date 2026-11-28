"use client";

import React, { useEffect, useState, useRef } from "react";
import { createPortal } from "react-dom";
import Image from "next/image";
import ClientNavLink from "./ClientNavLink";
import { usePathname, useRouter } from "next/navigation";
import { BRAND } from "@/lib/branding";
import {
  SECTIONS,
  getReportSubSections,
  getBookingsSubSections,
  REPORT_SUB_SLUGS,
  BOOKINGS_SUB_SLUGS,
  BOOKINGS_EXTRA_LINKS,
  REPORT_EXTRA_LINKS,
  SERVICES_SUB_SLUGS,
} from "../lib/sections";

type MemberMe = {
  member_id: string;
  email: string | null;
  name: string;
  role?: string | null;
  /** Admin: false when Settings → hide onboarding. Omitted/true = show link. */
  show_onboarding_nav?: boolean;
  /** From /api/auth/member-me: purchased membership/passes/bookings etc. but no signed waiver yet */
  needs_waiver?: boolean;
} | null;

function NavList({
  pathname,
  member,
  isMember,
  isAdmin,
  isTrainer,
  showMemberNav,
  needsWaiver,
  onLogout,
}: {
  pathname: string | null;
  member: MemberMe;
  isMember: boolean;
  isAdmin: boolean;
  isTrainer: boolean;
  showMemberNav: boolean;
  needsWaiver: boolean;
  onLogout: () => void;
}) {
  const [reportsOpen, setReportsOpen] = useState(false);
  const reportsRef = useRef<HTMLLIElement>(null);
  const reportsButtonRef = useRef<HTMLButtonElement>(null);
  const reportsDropdownRef = useRef<HTMLDivElement>(null);
  const [dropdownPosition, setDropdownPosition] = useState({ top: 0, left: 0 });

  const [bookingsOpen, setBookingsOpen] = useState(false);
  const bookingsRef = useRef<HTMLLIElement>(null);
  const bookingsButtonRef = useRef<HTMLButtonElement>(null);
  const bookingsDropdownRef = useRef<HTMLDivElement>(null);
  const [bookingsPosition, setBookingsPosition] = useState({ top: 0, left: 0 });

  const [servicesOpen, setServicesOpen] = useState(false);
  const servicesRef = useRef<HTMLLIElement>(null);
  const servicesButtonRef = useRef<HTMLButtonElement>(null);
  const servicesDropdownRef = useRef<HTMLDivElement>(null);
  const [servicesPosition, setServicesPosition] = useState({ top: 0, left: 0 });

  const [programsOpen, setProgramsOpen] = useState(false);
  const programsRef = useRef<HTMLLIElement>(null);
  const programsButtonRef = useRef<HTMLButtonElement>(null);
  const programsDropdownRef = useRef<HTMLDivElement>(null);
  const [programsPosition, setProgramsPosition] = useState({ top: 0, left: 0 });

  useEffect(() => {
    setReportsOpen(false);
    setBookingsOpen(false);
    setServicesOpen(false);
    setProgramsOpen(false);
  }, [pathname]);

  // Position dropdown to the right of the Reports button (for portal)
  useEffect(() => {
    if (!reportsOpen || !reportsButtonRef.current) return;
    const rect = reportsButtonRef.current.getBoundingClientRect();
    setDropdownPosition({ top: rect.top, left: rect.right });
  }, [reportsOpen]);

  // Position Bookings dropdown to the right
  useEffect(() => {
    if (!bookingsOpen || !bookingsButtonRef.current) return;
    const rect = bookingsButtonRef.current.getBoundingClientRect();
    setBookingsPosition({ top: rect.top, left: rect.right });
  }, [bookingsOpen]);

  // Close reports dropdown when clicking outside (sidebar row or dropdown panel)
  useEffect(() => {
    if (!reportsOpen) return;
    function handleClick(e: MouseEvent) {
      const target = e.target as Node;
      const inReports = reportsRef.current?.contains(target);
      const inDropdown = reportsDropdownRef.current?.contains(target);
      if (!inReports && !inDropdown) setReportsOpen(false);
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [reportsOpen]);

  // Close Bookings dropdown when clicking outside
  useEffect(() => {
    if (!bookingsOpen) return;
    function handleClick(e: MouseEvent) {
      const target = e.target as Node;
      const inRow = bookingsRef.current?.contains(target);
      const inDropdown = bookingsDropdownRef.current?.contains(target);
      if (!inRow && !inDropdown) setBookingsOpen(false);
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [bookingsOpen]);

  // Position Services dropdown to the right
  useEffect(() => {
    if (!servicesOpen || !servicesButtonRef.current) return;
    const rect = servicesButtonRef.current.getBoundingClientRect();
    setServicesPosition({ top: rect.top, left: rect.right });
  }, [servicesOpen]);

  // Close Services dropdown when clicking outside
  useEffect(() => {
    if (!servicesOpen) return;
    function handleClick(e: MouseEvent) {
      const target = e.target as Node;
      const inRow = servicesRef.current?.contains(target);
      const inDropdown = servicesDropdownRef.current?.contains(target);
      if (!inRow && !inDropdown) setServicesOpen(false);
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [servicesOpen]);

  useEffect(() => {
    if (!programsOpen || !programsButtonRef.current) return;
    const rect = programsButtonRef.current.getBoundingClientRect();
    setProgramsPosition({ top: rect.top, left: rect.right });
  }, [programsOpen]);

  useEffect(() => {
    if (!programsOpen) return;
    function handleClick(e: MouseEvent) {
      const target = e.target as Node;
      const inRow = programsRef.current?.contains(target);
      const inDropdown = programsDropdownRef.current?.contains(target);
      if (!inRow && !inDropdown) setProgramsOpen(false);
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [programsOpen]);

  const isOnProgramsPage =
    pathname != null &&
    (pathname.startsWith("/member/programs") ||
      ((isTrainer || isAdmin) && pathname.startsWith("/trainer/programs")));

  const link = (href: string, label: string | React.ReactNode, active?: boolean) => {
    const isActive = active ?? (pathname === href || (href !== "/" && pathname?.startsWith(href + "/")));
    return (
      <ClientNavLink
        href={href}
        className={`block px-3 py-2 rounded-lg text-sm font-medium text-white ${
          isActive ? "bg-brand-gray-100 text-brand-500" : "hover:bg-brand-gray-100 hover:text-brand-500"
        }`}
      >
        {label}
      </ClientNavLink>
    );
  };

  const reportSubs = getReportSubSections();
  const bookingsSubs = getBookingsSubSections();
  const mainSections = SECTIONS.filter(
    (s) => !REPORT_SUB_SLUGS.includes(s.slug) && !BOOKINGS_SUB_SLUGS.includes(s.slug) && !SERVICES_SUB_SLUGS.includes(s.slug)
  );
  const isOnReportPage =
    pathname != null &&
    (pathname === "/reports" ||
      REPORT_SUB_SLUGS.some((slug) => pathname === `/${slug}` || pathname.startsWith(`/${slug}/`)) ||
      REPORT_EXTRA_LINKS.some((l) => pathname === l.href || pathname.startsWith(`${l.href}/`)) ||
      pathname === "/admin/usage" ||
      pathname.startsWith("/admin/usage/"));
  const isOnBookingsPage =
    pathname != null &&
    (BOOKINGS_SUB_SLUGS.some((slug) => pathname === `/${slug}` || pathname.startsWith(`/${slug}/`)) ||
      BOOKINGS_EXTRA_LINKS.some((l) => pathname === l.href || pathname.startsWith(`${l.href}/`)));
  const isOnServicesPage = pathname != null && (pathname.startsWith("/rec-leagues") || pathname.startsWith("/class-packs") || pathname.startsWith("/pt-packs") || SERVICES_SUB_SLUGS.some((slug) => pathname === `/${slug}` || pathname.startsWith(`/${slug}/`)));

  if (showMemberNav) {
    const waiverRedirect =
      pathname && pathname.startsWith("/") ? `?redirect=${encodeURIComponent(pathname)}` : "?redirect=/member";
    return (
      <ul className="space-y-0.5">
        <li>{link("/member", "Home", pathname === "/member")}</li>
        {needsWaiver && (
          <li>
            <ClientNavLink
              href={`/sign-waiver-required${waiverRedirect}`}
              className="block px-3 py-2 rounded-lg text-sm font-bold bg-amber-300 text-amber-950 hover:bg-amber-200 shadow-sm border border-amber-400/50"
            >
              Sign waiver
            </ClientNavLink>
          </li>
        )}
        <li>{link("/member/profile", "Profile", pathname === "/member/profile")}</li>
        <li>{link("/member/membership", "My Membership")}</li>
        <li>
          <ClientNavLink
            href="/schedule"
            className={`block px-3 py-2 rounded-lg text-sm font-medium text-white ${
              pathname === "/schedule" || pathname?.startsWith("/schedule/")
                ? "bg-brand-gray-100 text-brand-500"
                : "hover:bg-brand-gray-100 hover:text-brand-500"
            }`}
          >
            <span className="block">Schedule</span>
            <span className="block text-xs font-normal text-white/80 mt-0.5">Book Classes & PT</span>
          </ClientNavLink>
        </li>
        <li ref={bookingsRef} className="relative">
          <button
            ref={bookingsButtonRef}
            type="button"
            onClick={() => setBookingsOpen((open) => !open)}
            className="w-full text-left block px-3 py-2 rounded-lg text-sm font-medium text-white hover:bg-brand-gray-100 hover:text-brand-500"
          >
            <span className="flex items-center justify-between gap-1">
              Bookings
              <svg
                className={`w-4 h-4 shrink-0 transition-transform ${bookingsOpen ? "rotate-90" : ""}`}
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
                aria-hidden
              >
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
              </svg>
            </span>
          </button>
          {bookingsOpen &&
            typeof document !== "undefined" &&
            createPortal(
              <div
                ref={bookingsDropdownRef}
                className="fixed min-w-[10rem] py-1 rounded-lg border border-stone-200 bg-white shadow-lg z-[100]"
                style={{ top: bookingsPosition.top, left: bookingsPosition.left, marginLeft: 4 }}
                role="menu"
              >
                <ClientNavLink
                  href="/member/class-bookings"
                  className="block px-3 py-2 text-sm font-medium text-stone-600 hover:bg-stone-100 hover:text-stone-900"
                  role="menuitem"
                  onClick={() => setBookingsOpen(false)}
                >
                  Class Bookings
                </ClientNavLink>
                <ClientNavLink
                  href="/member/pt-bookings"
                  className="block px-3 py-2 text-sm font-medium text-stone-600 hover:bg-stone-100 hover:text-stone-900"
                  role="menuitem"
                  onClick={() => setBookingsOpen(false)}
                >
                  PT Bookings
                </ClientNavLink>
              </div>,
              document.body
            )}
        </li>
        <li>{link("/member/workouts", "My Workouts", pathname?.startsWith("/member/workouts"))}</li>
        <li ref={programsRef} className="relative">
          <button
            ref={programsButtonRef}
            type="button"
            onClick={() => setProgramsOpen((open) => !open)}
            className={`w-full text-left block px-3 py-2 rounded-lg text-sm font-medium text-white hover:bg-brand-gray-100 hover:text-brand-500 ${
              isOnProgramsPage ? "bg-brand-gray-100 text-brand-500" : ""
            }`}
          >
            <span className="flex items-center justify-between gap-1">
              My Programs
              <svg
                className={`w-4 h-4 shrink-0 transition-transform ${programsOpen ? "rotate-90" : ""}`}
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
                aria-hidden
              >
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
              </svg>
            </span>
          </button>
          {programsOpen &&
            typeof document !== "undefined" &&
            createPortal(
              <div
                ref={programsDropdownRef}
                className="fixed min-w-[11rem] py-1 rounded-lg border border-stone-200 bg-white shadow-lg z-[100]"
                style={{ top: programsPosition.top, left: programsPosition.left, marginLeft: 4 }}
                role="menu"
              >
                <ClientNavLink
                  href="/member/programs?view=mine"
                  className="block px-3 py-2 text-sm font-medium text-stone-600 hover:bg-stone-100 hover:text-stone-900"
                  role="menuitem"
                  onClick={() => setProgramsOpen(false)}
                >
                  My Programs
                </ClientNavLink>
                <ClientNavLink
                  href="/member/programs?view=shop"
                  className="block px-3 py-2 text-sm font-medium text-stone-600 hover:bg-stone-100 hover:text-stone-900"
                  role="menuitem"
                  onClick={() => setProgramsOpen(false)}
                >
                  Programs for Purchase
                </ClientNavLink>
                {(isTrainer || isAdmin) && (
                  <ClientNavLink
                    href="/trainer/programs"
                    className="block px-3 py-2 text-sm font-medium text-stone-600 hover:bg-stone-100 hover:text-stone-900 border-t border-stone-100"
                    role="menuitem"
                    onClick={() => setProgramsOpen(false)}
                  >
                    My Created Programs
                  </ClientNavLink>
                )}
              </div>,
              document.body
            )}
        </li>
        <li>{link("/member/macros", "My Macros", pathname?.startsWith("/member/macros"))}</li>
        <li>{link("/member/weekly-goals", "Weekly Goals", pathname?.startsWith("/member/weekly-goals"))}</li>
        <li>{link("/rec-leagues", "Rec Leagues", pathname?.startsWith("/rec-leagues"))}</li>
        <li className="pt-2 mt-2 border-t border-white/20">
          <span className="block px-3 py-1 text-xs font-medium text-white/80">Purchase</span>
        </li>
        <li>{link("/member/classes", "Browse Classes")}</li>
        <li>{link("/member/pt-sessions", "Browse PT Sessions")}</li>
        <li>{link("/member/class-packs", "Class Packs")}</li>
        <li>{link("/member/pt-packs", "PT Packs")}</li>
        <li>{link("/member/memberships", "Memberships")}</li>
        <li>{link("/member/cart", "Cart")}</li>
        {!isMember && (
          <li className="pt-2 mt-2 border-t border-white/20">
            <ClientNavLink href="/login" className="block px-3 py-2 rounded-lg text-sm font-medium text-white hover:bg-brand-gray-100 hover:text-brand-500">
              Log in
            </ClientNavLink>
          </li>
        )}
        {isMember && (
          <li className="pt-2 mt-2 border-t border-white/20">
            <button
              type="button"
              onClick={onLogout}
              className="block w-full text-left px-3 py-2 rounded-lg text-sm font-medium text-white hover:bg-brand-gray-100 hover:text-brand-500"
            >
              Log Out
            </button>
          </li>
        )}
      </ul>
    );
  }

  return (
    <ul className="space-y-0.5">
      <li>{link("/", "Home", pathname === "/")}</li>
      {!isMember && (
        <li>
          <ClientNavLink href="/login" className="block px-3 py-2 rounded-lg text-sm font-medium text-white hover:bg-brand-gray-100 hover:text-brand-500">
            Login
          </ClientNavLink>
        </li>
      )}
      {isTrainer && (
        <li>{link("/trainer", "My Schedule", pathname === "/trainer" || (pathname != null && pathname.startsWith("/trainer/") && !pathname.startsWith("/trainer/my-clients")))}</li>
      )}
      {isTrainer && (
        <li>{link("/trainer/my-clients", "My Clients", pathname === "/trainer/my-clients")}</li>
      )}
      {(isTrainer || isAdmin) && (
        <li>{link("/trainer/programs", "My Created Programs", pathname?.startsWith("/trainer/programs"))}</li>
      )}
      {!isAdmin && <li>{link("/schedule", "Schedule", pathname === "/schedule" || pathname?.startsWith("/schedule/"))}</li>}
      {isAdmin && <li>{link("/master-schedule", "Master Schedule")}</li>}
      {isAdmin && <li>{link("/admin/trainers", "Trainers")}</li>}
      {isAdmin && <li>{link("/admin/analytics", "Analytics")}</li>}
      {isAdmin && <li>{link("/admin/leads", "Leads")}</li>}
      {isAdmin && <li>{link("/admin/in-store-marketing", "In-Store Marketing")}</li>}
      {isAdmin && <li>{link("/admin/settings", "Settings")}</li>}
      {isAdmin && member?.show_onboarding_nav !== false && (
        <li>{link("/admin/settings/onboarding", "Onboarding Docs")}</li>
      )}
      {isAdmin && <li>{link("/admin/email-members", "Email Members")}</li>}
      {isAdmin && <li>{link("/admin/retail-products", "Pro Shop Inventory")}</li>}
      {mainSections.map((s) => (
        <React.Fragment key={s.slug}>
          <li>{link(`/${s.slug}`, s.title, pathname === `/${s.slug}`)}</li>
          {s.slug === "members" && (
            <li ref={bookingsRef} className="relative">
              <button
                ref={bookingsButtonRef}
                type="button"
                onClick={() => setBookingsOpen((open) => !open)}
                className={`w-full text-left block px-3 py-2 rounded-lg text-sm font-medium text-white hover:bg-brand-gray-100 hover:text-brand-500 ${
                  isOnBookingsPage ? "bg-brand-gray-100 text-brand-500" : ""
                }`}
              >
                <span className="flex items-center justify-between gap-1">
                  Bookings
                  <svg
                    className={`w-4 h-4 shrink-0 transition-transform ${bookingsOpen ? "rotate-90" : ""}`}
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                    aria-hidden
                  >
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                  </svg>
                </span>
              </button>
              {bookingsOpen &&
                typeof document !== "undefined" &&
                createPortal(
                  <div
                    ref={bookingsDropdownRef}
                    className="fixed min-w-[10rem] py-1 rounded-lg border border-stone-200 bg-white shadow-lg z-[100]"
                    style={{ top: bookingsPosition.top, left: bookingsPosition.left, marginLeft: 4 }}
                    role="menu"
                  >
                    {bookingsSubs.map(({ slug, title }) => (
                      <ClientNavLink
                        key={slug}
                        href={`/${slug}`}
                        className={`block px-3 py-2 text-sm font-medium ${
                          pathname === `/${slug}` ? "bg-brand-gray-100 text-brand-500" : "text-stone-600 hover:bg-stone-100 hover:text-stone-900"
                        }`}
                        role="menuitem"
                        onClick={() => setBookingsOpen(false)}
                      >
                        {title}
                      </ClientNavLink>
                    ))}
                    {BOOKINGS_EXTRA_LINKS.map(({ href, title }) => (
                      <ClientNavLink
                        key={href}
                        href={href}
                        className={`block px-3 py-2 text-sm font-medium ${
                          pathname === href || pathname?.startsWith(`${href}/`)
                            ? "bg-brand-gray-100 text-brand-500"
                            : "text-stone-600 hover:bg-stone-100 hover:text-stone-900"
                        }`}
                        role="menuitem"
                        onClick={() => setBookingsOpen(false)}
                      >
                        {title}
                      </ClientNavLink>
                    ))}
                  </div>,
                  document.body
                )}
            </li>
          )}
          {s.slug === "members" && (
            <li ref={servicesRef} className="relative">
              <button
                ref={servicesButtonRef}
                type="button"
                onClick={() => setServicesOpen((open) => !open)}
                className={`w-full text-left block px-3 py-2 rounded-lg text-sm font-medium text-white hover:bg-brand-gray-100 hover:text-brand-500 ${
                  isOnServicesPage ? "bg-brand-gray-100 text-brand-500" : ""
                }`}
              >
                <span className="flex items-center justify-between gap-1">
                  Services
                  <svg
                    className={`w-4 h-4 shrink-0 transition-transform ${servicesOpen ? "rotate-90" : ""}`}
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                    aria-hidden
                  >
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                  </svg>
                </span>
              </button>
              {servicesOpen &&
                typeof document !== "undefined" &&
                createPortal(
                  <div
                    ref={servicesDropdownRef}
                    className="fixed min-w-[10rem] py-1 rounded-lg border border-stone-200 bg-white shadow-lg z-[100]"
                    style={{ top: servicesPosition.top, left: servicesPosition.left, marginLeft: 4 }}
                    role="menu"
                  >
                    {[
                      { href: "/membership-plans", label: "Membership Plans" },
                      { href: "/pt-sessions", label: "PT Sessions" },
                      { href: "/pt-packs", label: "PT Packs" },
                      { href: "/classes", label: "Classes" },
                      { href: "/class-packs", label: "Class Packs" },
                      { href: "/rec-leagues", label: "Rec Leagues" },
                    ].map(({ href, label }) => (
                      <ClientNavLink
                        key={href}
                        href={href}
                        className={`block px-3 py-2 text-sm font-medium ${
                          pathname === href || pathname?.startsWith(href + "/")
                            ? "bg-brand-gray-100 text-brand-500"
                            : "text-stone-600 hover:bg-stone-100 hover:text-stone-900"
                        }`}
                        role="menuitem"
                        onClick={() => setServicesOpen(false)}
                      >
                        {label}
                      </ClientNavLink>
                    ))}
                  </div>,
                  document.body
                )}
            </li>
          )}
        </React.Fragment>
      ))}
      <li ref={reportsRef} className="relative">
        <button
          ref={reportsButtonRef}
          type="button"
          onClick={() => setReportsOpen((open) => !open)}
          className={`w-full text-left block px-3 py-2 rounded-lg text-sm font-medium text-white hover:bg-brand-gray-100 hover:text-brand-500 ${
            isOnReportPage ? "bg-brand-gray-100 text-brand-500" : ""
          }`}
        >
          <span className="flex items-center justify-between gap-1">
            Reports
            <svg
              className={`w-4 h-4 shrink-0 transition-transform ${reportsOpen ? "rotate-90" : ""}`}
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              aria-hidden
            >
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
            </svg>
          </span>
        </button>
        {reportsOpen &&
          typeof document !== "undefined" &&
          createPortal(
            <div
              ref={reportsDropdownRef}
              className="fixed min-w-[10rem] py-1 rounded-lg border border-stone-200 bg-white shadow-lg z-[100] overflow-y-auto overscroll-contain"
              style={{
                top: dropdownPosition.top,
                left: dropdownPosition.left,
                marginLeft: 4,
                maxHeight: `calc(100vh - ${dropdownPosition.top + 16}px)`,
              }}
              role="menu"
            >
              <ClientNavLink
                href="/reports"
                className={`block px-3 py-2 text-sm font-medium ${
                  pathname === "/reports" ? "bg-brand-gray-100 text-brand-500" : "text-stone-600 hover:bg-stone-100 hover:text-stone-900"
                }`}
                role="menuitem"
                onClick={() => setReportsOpen(false)}
              >
                All Reports
              </ClientNavLink>
              <div className="my-1 border-t border-stone-200" role="separator" />
              {reportSubs.map(({ slug, title }) => (
                <ClientNavLink
                  key={slug}
                  href={`/${slug}`}
                className={`block px-3 py-2 text-sm font-medium ${
                  pathname === `/${slug}` ? "bg-brand-gray-100 text-brand-500" : "text-stone-600 hover:bg-stone-100 hover:text-stone-900"
                }`}
                  role="menuitem"
                  onClick={() => setReportsOpen(false)}
                >
                  {title}
                </ClientNavLink>
              ))}
              {REPORT_EXTRA_LINKS.map(({ href, title }) => (
                <ClientNavLink
                  key={href}
                  href={href}
                  className={`block px-3 py-2 text-sm font-medium ${
                    pathname === href || pathname?.startsWith(`${href}/`)
                      ? "bg-brand-gray-100 text-brand-500"
                      : "text-stone-600 hover:bg-stone-100 hover:text-stone-900"
                  }`}
                  role="menuitem"
                  onClick={() => setReportsOpen(false)}
                >
                  {title}
                </ClientNavLink>
              ))}
              <ClientNavLink
                href="/admin/usage"
                className={`block px-3 py-2 text-sm font-medium ${
                  pathname === "/admin/usage" || pathname?.startsWith("/admin/usage/") ? "bg-brand-gray-100 text-brand-500" : "text-stone-600 hover:bg-stone-100 hover:text-stone-900"
                }`}
                role="menuitem"
                onClick={() => setReportsOpen(false)}
              >
                Check-Ins
              </ClientNavLink>
            </div>,
            document.body
          )}
      </li>
      {isAdmin && (
        <>
          <li className="pt-2 mt-2 border-t border-white/20">
            <span className="block px-3 py-1 text-xs font-medium text-white/80">Member Area</span>
          </li>
          <li>{link("/member", "Member Home", pathname === "/member")}</li>
          <li>{link("/member/workouts", "My Workouts", pathname?.startsWith("/member/workouts"))}</li>
          <li>{link("/member/programs", "My Programs", pathname?.startsWith("/member/programs"))}</li>
          {(isTrainer || isAdmin) && (
            <li>{link("/trainer/programs", "My Created Programs", pathname?.startsWith("/trainer/programs"))}</li>
          )}
          <li>{link("/member/macros", "My Macros", pathname?.startsWith("/member/macros"))}</li>
          <li>{link("/member/weekly-goals", "Weekly Goals", pathname?.startsWith("/member/weekly-goals"))}</li>
          <li className="pt-2 mt-2 border-t border-white/20">
            <button
              type="button"
              onClick={onLogout}
              className="block w-full text-left px-3 py-2 rounded-lg text-sm font-medium text-white hover:bg-brand-gray-100 hover:text-brand-500"
            >
              Log Out
            </button>
          </li>
        </>
      )}
    </ul>
  );
}

export default function Sidebar() {
  const pathname = usePathname();
  const router = useRouter();
  const [member, setMember] = useState<MemberMe | undefined>(undefined);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    function loadMember() {
      fetch("/api/auth/member-me")
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => setMember(data ?? null))
        .catch(() => setMember(null));
    }
    loadMember();
    window.addEventListener("member-me-refresh", loadMember);
    return () => window.removeEventListener("member-me-refresh", loadMember);
  }, [pathname]);

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [pathname]);

  async function handleLogout() {
    await fetch("/api/auth/member-logout", { method: "POST" });
    const { clearWaiverGateCache } = await import("@/components/WaiverGate");
    clearWaiverGateCache();
    setMember(null);
    setMobileMenuOpen(false);
    router.push("/");
    router.refresh();
  }

  const isMember = member !== undefined && member !== null;
  const isAdmin = member?.role === "Admin";
  const isTrainer = member?.role === "Trainer" || member?.role === "Admin";
  const inMemberArea = pathname === "/member" || pathname?.startsWith("/member/");
  const inTrainerArea = pathname === "/trainer" || pathname?.startsWith("/trainer/");
  /** Staff (admin or trainer) always get the staff sidebar except inside /member/* or admin Schedule shortcut. Regular members never see staff nav. */
  const isStaff = isAdmin || member?.role === "Trainer";
  // Prior to login: show member nav so visitors see what the app offers. Logged-in regular members always use member nav (not staff).
  const showMemberNav =
    !isMember ||
    inMemberArea ||
    (isAdmin && pathname === "/schedule") ||
    (isMember && !isStaff);

  const logoHref = isMember ? (showMemberNav ? "/member" : inTrainerArea ? "/trainer" : "/") : "/";
  const navProps = {
    pathname,
    member: member ?? null,
    isMember,
    isAdmin,
    isTrainer,
    showMemberNav,
    needsWaiver: Boolean(member?.needs_waiver),
    onLogout: handleLogout,
  };

  return (
    <>
      {/* Mobile: fixed header with hamburger */}
      <div className="md:hidden fixed top-0 left-0 right-0 z-[70] h-14 bg-white border-b border-stone-200 flex items-center justify-between px-4 safe-area-inset">
        <ClientNavLink href={logoHref} className="flex items-center shrink-0" aria-label={BRAND.name} onClick={() => setMobileMenuOpen(false)}>
          <Image src="/Lei_Logos.png" alt="" width={160} height={40} className="h-8 w-auto" priority />
        </ClientNavLink>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
          className="p-2 -mr-2 rounded-lg text-stone-600 hover:bg-stone-100"
          aria-label={mobileMenuOpen ? "Close menu" : "Open menu"}
          aria-expanded={mobileMenuOpen}
        >
          <span className="sr-only">{mobileMenuOpen ? "Close menu" : "Open menu"}</span>
          {mobileMenuOpen ? (
            <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
          ) : (
            <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" /></svg>
          )}
        </button>
      </div>

      {/* Mobile: overlay + drawer when menu open */}
      {mobileMenuOpen && (
        <>
          <div
            className="md:hidden fixed inset-0 z-40 bg-stone-900/50"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden
          />
          <div className="md:hidden fixed inset-y-0 left-0 z-[70] w-72 max-w-[85vw] bg-brand-gray shadow-xl flex flex-col overflow-hidden border-r border-white/20">
            <div className="p-4 border-b border-white/20 shrink-0">
              <ClientNavLink href={logoHref} className="block rounded-lg overflow-hidden" onClick={() => setMobileMenuOpen(false)}>
                <Image src="/Lei_Logos.png" alt={BRAND.name} width={240} height={64} className="w-full h-auto block" priority />
              </ClientNavLink>
              {isMember && member && (
                <p className="text-xs text-white mt-1 truncate" title={member.email ?? undefined}>{member.name}</p>
              )}
            </div>
            <nav className="p-2 flex-1 overflow-y-auto">
              <NavList {...navProps} />
            </nav>
            <div className="p-3 border-t border-white/20 shrink-0">
              <ClientNavLink href="/privacy" className="text-xs text-white/80 hover:text-white" onClick={() => setMobileMenuOpen(false)}>
                Privacy
              </ClientNavLink>
              <span className="text-white/60 mx-1">·</span>
              <ClientNavLink href="/terms" className="text-xs text-white/80 hover:text-white" onClick={() => setMobileMenuOpen(false)}>
                Terms
              </ClientNavLink>
            </div>
          </div>
        </>
      )}

      {/* Desktop: sidebar */}
      <aside className="hidden md:flex relative z-[60] w-56 shrink-0 border-r border-white/20 bg-brand-gray flex-col">
      <div className="p-4 border-b border-white/20">
        <ClientNavLink href={logoHref} className="block rounded-lg overflow-hidden" aria-label={BRAND.name}>
          <Image src="/Lei_Logos.png" alt={BRAND.name} width={240} height={64} className="w-full h-auto block" priority />
        </ClientNavLink>
        {isMember && member && (
          <p className="text-xs text-white mt-1 truncate" title={member.email ?? undefined}>{member.name}</p>
        )}
      </div>
      <nav className="p-2 flex-1 overflow-y-auto">
        <NavList {...navProps} />
      </nav>
      <div className="p-3 border-t border-white/20 shrink-0">
        <ClientNavLink href="/privacy" className="text-xs text-white/80 hover:text-white">
          Privacy
        </ClientNavLink>
        <span className="text-white/60 mx-1">·</span>
        <ClientNavLink href="/terms" className="text-xs text-white/80 hover:text-white">
          Terms
        </ClientNavLink>
      </div>
    </aside>
    </>
  );
}
