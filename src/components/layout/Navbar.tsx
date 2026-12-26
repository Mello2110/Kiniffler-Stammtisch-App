"use client";

import { useState, useEffect, useRef, useMemo } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
    ChevronLeft,
    ChevronsUpDown,
    Check,
    User,
    LogOut,
    MessageSquarePlus,
    ShieldCheck,
    LayoutDashboard,
    Dice5,
    Trophy,
    Wallet,
    Calendar,
    LayoutGrid,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useTitle } from "@/contexts/TitleContext";
import { useClub } from "@/contexts/ClubContext";
import { useAuth } from "@/contexts/AuthContext";
import { useLanguage } from "@/contexts/LanguageContext";
import { useFirestoreDocument } from "@/hooks/useFirestoreDocument";
import { ClubLogo } from "@/components/common/ClubLogo";
import { MemberAvatar } from "@/components/common/MemberAvatar";
import { triggerHaptic } from "@/lib/haptics";
import type { Member } from "@/types";

type OpenMenu = "club" | "account" | null;

export function Navbar() {
    const [openMenu, setOpenMenu] = useState<OpenMenu>(null);
    const pathname = usePathname();
    const { title } = useTitle();
    const { clubId, club, availableClubs, switchClub, clubDoc } = useClub();
    const { user, logout } = useAuth();
    const { dict, language } = useLanguage();
    const headerRef = useRef<HTMLElement>(null);

    const memberDocRef = useMemo(
        () => (user?.uid && clubId ? clubDoc("members", user.uid) : null),
        [user?.uid, clubId, clubDoc]
    );
    const { data: currentMember } = useFirestoreDocument<Member>(memberDocRef);

    // Close popovers on route change
    useEffect(() => {
        setOpenMenu(null);
    }, [pathname]);

    // Close popovers on outside pointerdown or Escape key
    useEffect(() => {
        if (!openMenu) return;

        const handlePointerDown = (e: PointerEvent) => {
            if (headerRef.current && !headerRef.current.contains(e.target as Node)) {
                setOpenMenu(null);
            }
        };
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === "Escape") setOpenMenu(null);
        };

        document.addEventListener("pointerdown", handlePointerDown);
        document.addEventListener("keydown", handleKeyDown);
        return () => {
            document.removeEventListener("pointerdown", handlePointerDown);
            document.removeEventListener("keydown", handleKeyDown);
        };
    }, [openMenu]);

    // Determine whether we're on a sub-route (show native back button + title) or a main tab
    const subRoute = useMemo(() => {
        if (pathname.startsWith("/gallery/")) {
            const year = pathname.split("/")[2];
            return {
                title: year ? `${dict.sidebar.gallery} ${year}` : dict.sidebar.gallery,
                backHref: "/gallery",
            };
        }
        if (pathname === "/gallery") {
            return { title: dict.sidebar.gallery, backHref: "/options" };
        }
        if (pathname.startsWith("/members")) {
            return { title: dict.sidebar.members, backHref: "/options" };
        }
        if (pathname.startsWith("/feedback")) {
            return { title: dict.sidebar.feedback, backHref: "/options" };
        }
        if (pathname.startsWith("/profile")) {
            return {
                title: language === "de" ? "Mein Profil" : language === "pl" ? "Mój profil" : "My Profile",
                backHref: "/dashboard",
            };
        }
        if (pathname.startsWith("/cash/ledger")) {
            return {
                title: language === "de" ? "Kassenbuch" : language === "pl" ? "Księga kasowa" : "Cash Ledger",
                backHref: "/cash",
            };
        }
        if (pathname.startsWith("/statistiken")) {
            return { title: dict.sidebar.statistiken, backHref: "/stats" };
        }
        if (pathname.startsWith("/hall-of-fame")) {
            return { title: dict.sidebar.hof, backHref: "/stats" };
        }
        if (pathname.includes("/game/")) {
            return {
                title: language === "de" ? "Spiele-Arena" : language === "pl" ? "Arena gier" : "Game Arena",
                backHref: "/kniffel",
            };
        }
        return null;
    }, [pathname, dict, language]);

    // Active main-tab metadata for iPad center context pill
    const activeSection = useMemo(() => {
        if (pathname === "/dashboard" || (pathname.startsWith("/club/") && !pathname.includes("/game/"))) {
            return { label: "Home", icon: LayoutDashboard };
        }
        if (pathname.startsWith("/kniffel")) {
            return { label: language === "de" ? "Spiele" : language === "pl" ? "Gry" : "Games", icon: Dice5 };
        }
        if (pathname.startsWith("/stats")) {
            return { label: language === "de" ? "Saison" : language === "pl" ? "Sezon" : "Season", icon: Trophy };
        }
        if (pathname.startsWith("/cash")) {
            return { label: language === "de" ? "Kasse" : language === "pl" ? "Kasa" : "Cash", icon: Wallet };
        }
        if (pathname.startsWith("/events")) {
            return { label: language === "de" ? "Termine" : language === "pl" ? "Terminy" : "Events", icon: Calendar };
        }
        if (pathname.startsWith("/options")) {
            return { label: "Club", icon: LayoutGrid };
        }
        return null;
    }, [pathname, language]);

    const hasMultipleClubs = availableClubs.length > 1;
    const displayName = currentMember?.name || user?.displayName || (language === "de" ? "Mitglied" : "Member");

    return (
        <header
            ref={headerRef}
            className="sticky top-0 z-40 w-full border-b border-white/[0.08] bg-background/80 backdrop-blur-xl pt-[env(safe-area-inset-top)] xl:hidden"
        >
            {/* Subtle primary accent sheen along the bottom edge */}
            <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 bottom-0 h-px bg-gradient-to-r from-transparent via-primary/40 to-transparent"
            />

            <div className="relative mx-auto flex h-14 md:h-16 w-full max-w-7xl items-center justify-between gap-2 pl-[max(0.875rem,env(safe-area-inset-left))] pr-[max(0.875rem,env(safe-area-inset-right))] sm:px-5 lg:px-6">
                {/* LEFT: Back navigation on sub-routes, or Club brand / switcher on main tabs */}
                <div className="relative flex items-center min-w-0 flex-1 md:flex-initial">
                    {subRoute ? (
                        <Link
                            href={subRoute.backHref}
                            onClick={() => triggerHaptic("tap")}
                            className="group flex items-center gap-1.5 -ml-2 px-2 py-1.5 rounded-xl min-h-[44px] hover:bg-white/[0.06] active:bg-primary/15 transition-colors min-w-0"
                            aria-label={language === "de" ? "Zurück" : language === "pl" ? "Wstecz" : "Back"}
                        >
                            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/[0.06] border border-white/10 text-muted-foreground group-hover:text-foreground group-hover:border-primary/40 transition-colors">
                                <ChevronLeft className="h-4.5 w-4.5" />
                            </span>
                            <span className="text-base sm:text-lg font-black text-[#F5F0EB] font-heading truncate">
                                {subRoute.title}
                            </span>
                        </Link>
                    ) : hasMultipleClubs ? (
                        <button
                            type="button"
                            onClick={() => {
                                triggerHaptic("tap");
                                setOpenMenu(openMenu === "club" ? null : "club");
                            }}
                            aria-haspopup="menu"
                            aria-expanded={openMenu === "club"}
                            aria-label={language === "de" ? "Verein wechseln" : "Switch club"}
                            className={cn(
                                "group flex items-center gap-2 -ml-2 px-2.5 py-1.5 rounded-xl min-h-[44px] transition-all cursor-pointer min-w-0 max-w-[235px] sm:max-w-[300px]",
                                openMenu === "club"
                                    ? "bg-primary/15 ring-1 ring-primary/35"
                                    : "hover:bg-white/[0.06] active:bg-primary/15"
                            )}
                        >
                            <ClubLogo club={club} size="sm" />
                            <span className="text-base sm:text-lg font-black text-[#F5F0EB] font-heading truncate">
                                {title}
                            </span>
                            <ChevronsUpDown className="h-3.5 w-3.5 text-muted-foreground group-hover:text-primary shrink-0 transition-colors" />
                        </button>
                    ) : (
                        <Link
                            href="/dashboard"
                            onClick={() => triggerHaptic("tap")}
                            className="flex items-center gap-2.5 py-1 pr-2 rounded-xl hover:opacity-85 active:opacity-65 transition-opacity min-w-0 max-w-[240px] sm:max-w-[300px]"
                        >
                            <ClubLogo club={club} size="sm" />
                            <span className="text-base sm:text-lg font-black text-[#F5F0EB] font-heading truncate">
                                {title}
                            </span>
                        </Link>
                    )}

                    {/* Club Switcher Popover */}
                    {openMenu === "club" && hasMultipleClubs && (
                        <div
                            role="menu"
                            className="absolute left-0 top-full mt-2 w-64 rounded-2xl border border-white/12 bg-card/95 backdrop-blur-2xl shadow-2xl shadow-black/60 p-1.5 z-50 animate-in fade-in zoom-in-95 duration-150"
                        >
                            <div className="px-3 py-1.5 text-[10px] font-bold uppercase tracking-widest text-muted-foreground/70">
                                {language === "de" ? "Verein wechseln" : language === "pl" ? "Zmień klub" : "Switch Club"}
                            </div>
                            <div className="flex flex-col gap-0.5">
                                {availableClubs.map((c) => {
                                    const isSelected = c.id === clubId;
                                    return (
                                        <button
                                            key={c.id}
                                            type="button"
                                            role="menuitem"
                                            onClick={() => {
                                                triggerHaptic("tap");
                                                switchClub(c.id);
                                                setOpenMenu(null);
                                            }}
                                            className={cn(
                                                "flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left transition-colors cursor-pointer min-h-[42px]",
                                                isSelected
                                                    ? "bg-primary/18 text-[#F5F0EB]"
                                                    : "text-foreground/80 hover:bg-white/[0.06] hover:text-foreground"
                                            )}
                                        >
                                            <span className="text-sm font-semibold truncate">{c.name}</span>
                                            {isSelected && <Check className="h-4 w-4 text-primary shrink-0" />}
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                    )}
                </div>

                {/* CENTER (iPad / Tablet): Subtle active section context pill */}
                {!subRoute && activeSection && (
                    <div className="hidden md:flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white/[0.04] border border-white/[0.08] text-xs font-bold text-muted-foreground tracking-wide">
                        <activeSection.icon className="h-3.5 w-3.5 text-primary" />
                        <span>{activeSection.label}</span>
                    </div>
                )}

                {/* RIGHT: Personal Avatar & Account Popover */}
                <div className="relative flex items-center shrink-0">
                    <button
                        type="button"
                        onClick={() => {
                            triggerHaptic("tap");
                            setOpenMenu(openMenu === "account" ? null : "account");
                        }}
                        aria-haspopup="menu"
                        aria-expanded={openMenu === "account"}
                        aria-label={language === "de" ? "Konto-Menü öffnen" : language === "pl" ? "Otwórz menu konta" : "Open account menu"}
                        className={cn(
                            "group flex h-11 w-11 items-center justify-center rounded-full transition-all cursor-pointer",
                            openMenu === "account"
                                ? "bg-primary/20"
                                : "hover:bg-white/[0.06] active:bg-primary/15"
                        )}
                    >
                        {currentMember ? (
                            <MemberAvatar
                                member={currentMember}
                                size="sm"
                                className={cn(
                                    "h-8 w-8 text-xs ring-2 transition-all",
                                    openMenu === "account"
                                        ? "ring-primary"
                                        : "ring-white/15 group-hover:ring-primary/60"
                                )}
                            />
                        ) : (
                            <span
                                className={cn(
                                    "flex h-8 w-8 items-center justify-center rounded-full bg-primary/15 text-primary ring-2 transition-all",
                                    openMenu === "account"
                                        ? "ring-primary"
                                        : "ring-white/15 group-hover:ring-primary/60"
                                )}
                            >
                                <User className="h-4 w-4" />
                            </span>
                        )}
                    </button>

                    {/* Account Popover */}
                    {openMenu === "account" && (
                        <div
                            role="menu"
                            className="absolute right-0 top-full mt-2 w-60 rounded-2xl border border-white/12 bg-card/95 backdrop-blur-2xl shadow-2xl shadow-black/60 p-1.5 z-50 animate-in fade-in zoom-in-95 duration-150"
                        >
                            {/* Identity Header */}
                            <div className="flex items-center gap-2.5 px-3 py-2.5 border-b border-white/10 mb-1">
                                {currentMember ? (
                                    <MemberAvatar member={currentMember} size="sm" className="h-9 w-9 text-xs shrink-0" />
                                ) : (
                                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
                                        <User className="h-4 w-4" />
                                    </div>
                                )}
                                <div className="min-w-0 flex-1">
                                    <div className="text-sm font-bold text-[#F5F0EB] truncate">
                                        {displayName}
                                    </div>
                                    <div className="flex items-center gap-1 text-[11px] text-muted-foreground truncate">
                                        {currentMember?.isAdmin ? (
                                            <>
                                                <ShieldCheck className="h-3 w-3 text-primary shrink-0" />
                                                <span className="text-primary font-semibold">Admin</span>
                                            </>
                                        ) : (
                                            <span className="truncate">{club?.name || "Stammtisch"}</span>
                                        )}
                                    </div>
                                </div>
                            </div>

                            {/* Actions */}
                            <div className="flex flex-col gap-0.5">
                                <Link
                                    href="/profile"
                                    role="menuitem"
                                    onClick={() => {
                                        triggerHaptic("tap");
                                        setOpenMenu(null);
                                    }}
                                    className={cn(
                                        "flex items-center gap-2.5 rounded-xl px-3 min-h-[42px] transition-colors",
                                        pathname.startsWith("/profile")
                                            ? "bg-primary/18 text-[#F5F0EB]"
                                            : "text-foreground/85 hover:bg-white/[0.06] hover:text-foreground"
                                    )}
                                >
                                    <User className="h-4 w-4 text-primary shrink-0" />
                                    <span className="text-sm font-medium">
                                        {language === "de" ? "Mein Profil" : language === "pl" ? "Mój profil" : "My Profile"}
                                    </span>
                                </Link>

                                <Link
                                    href="/feedback"
                                    role="menuitem"
                                    onClick={() => {
                                        triggerHaptic("tap");
                                        setOpenMenu(null);
                                    }}
                                    className={cn(
                                        "flex items-center gap-2.5 rounded-xl px-3 min-h-[42px] transition-colors",
                                        pathname.startsWith("/feedback")
                                            ? "bg-primary/18 text-[#F5F0EB]"
                                            : "text-foreground/85 hover:bg-white/[0.06] hover:text-foreground"
                                    )}
                                >
                                    <MessageSquarePlus className="h-4 w-4 text-muted-foreground shrink-0" />
                                    <span className="text-sm font-medium">{dict.sidebar.feedback}</span>
                                </Link>

                                <div className="my-1 h-px bg-white/10" />

                                <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                        triggerHaptic("tap");
                                        setOpenMenu(null);
                                        logout();
                                    }}
                                    className="flex w-full items-center gap-2.5 rounded-xl px-3 min-h-[42px] text-red-400 hover:bg-red-500/12 active:bg-red-500/20 transition-colors cursor-pointer text-left"
                                >
                                    <LogOut className="h-4 w-4 shrink-0" />
                                    <span className="text-sm font-medium">Logout</span>
                                </button>
                            </div>
                        </div>
                    )}
                </div>
            </div>
        </header>
    );
}
