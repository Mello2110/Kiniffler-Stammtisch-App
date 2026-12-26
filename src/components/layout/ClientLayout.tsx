"use client";

import { usePathname } from "next/navigation";
import { useEffect, useSyncExternalStore } from "react";
import { Sidebar } from "@/components/layout/Sidebar";
import { Navbar } from "@/components/layout/Navbar";
import { Footer } from "@/components/layout/Footer";
import { MobileBottomNav } from "@/components/layout/MobileBottomNav";
import { AuthGuard } from "@/components/auth/AuthGuard";
import { TitleProvider } from "@/contexts/TitleContext";
import { useClub } from "@/contexts/ClubContext";
import { generateClubThemeTokens } from "@/lib/oklchTheme";
import { DEFAULT_PRIMARY_HEX, DEFAULT_ACCENT_HEX } from "@/lib/defaultRuleset";
import { cn } from "@/lib/utils";

const SIDEBAR_STORAGE_KEY = "stammtisch_sidebar_collapsed";
const SIDEBAR_EVENT = "stammtisch-sidebar-change";

function subscribeSidebar(callback: () => void) {
    window.addEventListener("storage", callback);
    window.addEventListener(SIDEBAR_EVENT, callback);
    return () => {
        window.removeEventListener("storage", callback);
        window.removeEventListener(SIDEBAR_EVENT, callback);
    };
}

function getSidebarSnapshot(): boolean {
    const saved = window.localStorage.getItem(SIDEBAR_STORAGE_KEY);
    if (saved !== null) return saved === "true";
    return window.innerWidth < 1280;
}

function getSidebarServerSnapshot(): boolean {
    return false;
}

export function ClientLayout({ children }: { children: React.ReactNode }) {
    const pathname = usePathname();
    const { club } = useClub();
    const sidebarCollapsed = useSyncExternalStore(
        subscribeSidebar,
        getSidebarSnapshot,
        getSidebarServerSnapshot
    );

    const handleToggleSidebar = () => {
        if (typeof window === "undefined") return;
        const next = !getSidebarSnapshot();
        window.localStorage.setItem(SIDEBAR_STORAGE_KEY, String(next));
        window.dispatchEvent(new Event(SIDEBAR_EVENT));
    };

    // Phase 6 V2: Apply 2-color OKLCH theme variables in real-time
    useEffect(() => {
        if (typeof document === "undefined") return;
        const primaryHex = club?.theme?.primaryColor || DEFAULT_PRIMARY_HEX;
        const accentHex = club?.theme?.accentColor || DEFAULT_ACCENT_HEX;
        const { cssVariables } = generateClubThemeTokens(primaryHex, accentHex);
        const root = document.documentElement;
        for (const [prop, val] of Object.entries(cssVariables)) {
            root.style.setProperty(prop, val);
        }
        // Keep iOS/Android status-bar theme-color synced with the solid dark header background
        const bgHsl = cssVariables["--background"];
        if (bgHsl) {
            let meta = document.querySelector('meta[name="theme-color"]') as HTMLMetaElement | null;
            if (!meta) {
                meta = document.createElement("meta");
                meta.name = "theme-color";
                document.head.appendChild(meta);
            }
            meta.content = `hsl(${bgHsl})`;
        }
    }, [club?.theme?.primaryColor, club?.theme?.accentColor]);

    useEffect(() => {
        if (typeof window !== "undefined" && "serviceWorker" in navigator) {
            navigator.serviceWorker
                .register("/sw.js")
                .catch((err) => console.log("SW registration failed: ", err));
        }
    }, []);

    const isLoginPage = pathname === "/login";
    const isLandingPage = pathname === "/";
    const isJoinPage = pathname.startsWith("/join");
    const isOnboardingPage = pathname.startsWith("/onboarding");
    const showSimpleLayout = isLoginPage || isLandingPage || isJoinPage || isOnboardingPage;

    return (
        <AuthGuard>
            <TitleProvider>
                {/* --- GLOBAL DYNAMIC BACKGROUND DECOR (Zero GPU Blur Overhead) --- */}
                <div
                    className="fixed inset-0 z-[-1] pointer-events-none overflow-hidden bg-background"
                    style={{
                        backgroundImage: `
                            radial-gradient(ellipse 65% 45% at 22% 0%, color-mix(in oklab, hsl(var(--primary)) 18%, transparent) 0%, transparent 70%),
                            radial-gradient(ellipse 55% 40% at 85% 92%, color-mix(in oklab, hsl(var(--primary)) 10%, transparent) 0%, transparent 70%)
                        `
                    }}
                >
                    <div className="absolute inset-0 bg-[linear-gradient(to_right,#ffffff05_1px,transparent_1px),linear-gradient(to_bottom,#ffffff05_1px,transparent_1px)] bg-[size:28px_28px] [mask-image:radial-gradient(ellipse_70%_55%_at_50%_0%,#000_70%,transparent_100%)] opacity-60" />
                </div>

                {showSimpleLayout ? (
                    <main className="min-h-[100dvh] w-full max-w-full overflow-x-clip bg-transparent pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
                        {children}
                    </main>
                ) : (
                    <div className="flex min-h-[100dvh] w-full max-w-full overflow-x-clip">
                        <Sidebar
                            className="hidden xl:flex fixed inset-y-0 z-50"
                            collapsed={sidebarCollapsed}
                            onToggleCollapse={handleToggleSidebar}
                        />
                        <div
                            className={cn(
                                "flex flex-1 flex-col min-w-0 max-w-full transition-all duration-300",
                                sidebarCollapsed ? "xl:pl-[76px]" : "xl:pl-64"
                            )}
                        >
                            <Navbar />
                            <main className="flex-1 w-full max-w-7xl mx-auto px-3 sm:px-5 lg:px-6 xl:px-8 kanpai-main-shell min-w-0 overflow-x-clip">
                                {children}
                            </main>
                            <div className="hidden xl:block">
                                <Footer />
                            </div>
                            <MobileBottomNav />
                        </div>
                    </div>
                )}
            </TitleProvider>
        </AuthGuard>
    );
}
