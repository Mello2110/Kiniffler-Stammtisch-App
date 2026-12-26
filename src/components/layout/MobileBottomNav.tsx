"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
    LayoutDashboard,
    Dice5,
    Trophy,
    Wallet,
    Calendar,
    LayoutGrid
} from "lucide-react";
import { cn } from "@/lib/utils";
import { triggerHaptic } from "@/lib/haptics";
import { useLanguage } from "@/contexts/LanguageContext";

export function MobileBottomNav() {
    const pathname = usePathname();
    const { language } = useLanguage();
    const [pendingHref, setPendingHref] = useState<string | null>(null);

    // Clear optimistic active state once navigation completes
    useEffect(() => {
        setPendingHref(null);
    }, [pathname]);

    const tabs = [
        {
            label: "Home",
            href: "/dashboard",
            icon: LayoutDashboard,
            match: (p: string) => p === "/dashboard" || p.startsWith("/club/"),
        },
        {
            label: language === "de" ? "Spiele" : language === "pl" ? "Gry" : "Games",
            href: "/kniffel",
            icon: Dice5,
            match: (p: string) => p.startsWith("/kniffel") || p.includes("/game/"),
        },
        {
            label: language === "de" ? "Saison" : language === "pl" ? "Sezon" : "Season",
            href: "/stats",
            icon: Trophy,
            match: (p: string) => p.startsWith("/stats") || p.startsWith("/statistiken") || p.startsWith("/hall-of-fame"),
        },
        {
            label: language === "de" ? "Kasse" : language === "pl" ? "Kasa" : "Cash",
            href: "/cash",
            icon: Wallet,
            match: (p: string) => p.startsWith("/cash"),
        },
        {
            label: language === "de" ? "Termine" : language === "pl" ? "Terminy" : "Events",
            href: "/events",
            icon: Calendar,
            match: (p: string) => p.startsWith("/events"),
        },
        {
            label: "Club",
            href: "/options",
            icon: LayoutGrid,
            match: (p: string) => p.startsWith("/options") || p.startsWith("/members") || p.startsWith("/gallery") || p.startsWith("/profile") || p.startsWith("/feedback"),
        },
    ];

    return (
        <nav
            aria-label="Mobile Navigation"
            className="fixed bottom-0 left-0 right-0 z-40 xl:hidden border-t border-white/10 bg-background/85 backdrop-blur-xl pb-[env(safe-area-inset-bottom)] md:bottom-4 md:left-1/2 md:right-auto md:-translate-x-1/2 md:w-[calc(100%-2rem)] md:max-w-xl md:rounded-2xl md:border md:border-white/15 md:bg-card/85 md:shadow-2xl md:shadow-black/50 md:pb-0 transition-all"
        >
            <div className="grid grid-cols-6 h-16 max-w-2xl mx-auto px-1 md:px-2">
                {tabs.map((tab) => {
                    const isRouteActive = tab.match(pathname);
                    const isPending = pendingHref === tab.href;
                    const isActive = pendingHref ? isPending : isRouteActive;
                    const Icon = tab.icon;
                    return (
                        <Link
                            key={tab.href}
                            href={tab.href}
                            prefetch={true}
                            onClick={() => {
                                triggerHaptic("tap");
                                if (!isRouteActive) {
                                    setPendingHref(tab.href);
                                }
                            }}
                            className={cn(
                                "flex flex-col items-center justify-center gap-1 rounded-xl transition-all duration-150 relative md:my-1 active:scale-95",
                                isActive
                                    ? "text-primary font-bold md:bg-primary/12"
                                    : "text-muted-foreground hover:text-foreground md:hover:bg-white/[0.04]"
                            )}
                        >
                            {isActive && (
                                <span
                                    className={cn(
                                        "absolute top-0 md:hidden w-8 h-0.5 rounded-full bg-primary",
                                        isPending && "animate-pulse"
                                    )}
                                />
                            )}
                            <Icon
                                className={cn(
                                    "h-5 w-5 transition-transform duration-150",
                                    isActive && "scale-110",
                                    isPending && "opacity-75"
                                )}
                            />
                            <span className="text-[10px] tracking-tight leading-none truncate max-w-full px-0.5">
                                {tab.label}
                            </span>
                        </Link>
                    );
                })}
            </div>
        </nav>
    );
}
