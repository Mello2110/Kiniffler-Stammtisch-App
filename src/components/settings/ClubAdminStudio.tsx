"use client";

import React, { useState, useEffect, useMemo } from "react";
import { getDoc, getDocs, collection, where, updateDoc, query, orderBy } from "firebase/firestore";
import { db, deleteCloudinaryImage } from "@/lib/firebase";
import { useAuth } from "@/contexts/AuthContext";
import { useClub } from "@/contexts/ClubContext";
import { useLanguage } from "@/contexts/LanguageContext";
import { useFirestoreQuery } from "@/hooks/useFirestoreQuery";
import { ALL_GAME_PLUGINS } from "@/games/registry";
import { generateClubThemeTokens } from "@/lib/oklchTheme";
import { DEFAULT_PRIMARY_HEX, DEFAULT_ACCENT_HEX, DEFAULT_HALL_OF_FAME_CATEGORIES } from "@/lib/defaultRuleset";
import { normalizePaypalMeHandle } from "@/lib/paymentUtils";
import { ClubRulesetEditor } from "./ClubRulesetEditor";
import { ClubInviteManager } from "./ClubInviteManager";
import { ClubLogo } from "@/components/common/ClubLogo";
import { triggerHaptic } from "@/lib/haptics";
import type { GameDisciplineId, HallOfFameCategoryId, Member } from "@/types";
import {
    Palette,
    Gamepad2,
    Wallet,
    Building2,
    Check,
    Sparkles,
    Plus,
    Link2,
    BookOpen,
    Trophy,
    Upload,
    Trash2,
    Calendar,
    Loader2,
    Image as ImageIcon,
    AlertTriangle,
    Save,
    ExternalLink
} from "lucide-react";
import { cn } from "@/lib/utils";

const CLOUDINARY_CLOUD_NAME = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME || "doasrf18u";
const CLOUDINARY_UPLOAD_PRESET = process.env.NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET || "stammtisch_gallery";

async function normalizeLogoForUpload(file: File): Promise<Blob> {
    if (file.type === "image/svg+xml" || file.name.toLowerCase().endsWith(".svg")) {
        return file;
    }

    return new Promise((resolve) => {
        const img = new window.Image();
        const objectUrl = URL.createObjectURL(file);
        img.onload = () => {
            try {
                const maxDim = 512;
                let width = img.naturalWidth || maxDim;
                let height = img.naturalHeight || maxDim;
                if (width > maxDim || height > maxDim) {
                    const ratio = Math.min(maxDim / width, maxDim / height);
                    width = Math.max(1, Math.round(width * ratio));
                    height = Math.max(1, Math.round(height * ratio));
                }
                const canvas = document.createElement("canvas");
                canvas.width = width;
                canvas.height = height;
                const ctx = canvas.getContext("2d");
                if (!ctx) {
                    URL.revokeObjectURL(objectUrl);
                    resolve(file);
                    return;
                }
                ctx.clearRect(0, 0, width, height);
                ctx.drawImage(img, 0, 0, width, height);
                canvas.toBlob(
                    (blob) => {
                        URL.revokeObjectURL(objectUrl);
                        resolve(blob || file);
                    },
                    "image/png",
                    0.95
                );
            } catch {
                URL.revokeObjectURL(objectUrl);
                resolve(file);
            }
        };
        img.onerror = () => {
            URL.revokeObjectURL(objectUrl);
            resolve(file);
        };
        img.src = objectUrl;
    });
}

const THEME_PRESETS = [
    { name: "KANPAI Rosewood & Sage", primary: DEFAULT_PRIMARY_HEX, accent: DEFAULT_ACCENT_HEX },
    { name: "Terracotta & Petrol", primary: "#9E5348", accent: "#3E7B82" },
    { name: "Smaragd & Bernstein", primary: "#2E7D6B", accent: "#C98A4B" },
    { name: "Mitternacht & Kupfer", primary: "#3E5F8A", accent: "#C87A55" },
    { name: "Burgund & Goldolive", primary: "#7D3C4A", accent: "#998B4C" },
];

type StudioTab = "design" | "games" | "cash" | "invites" | "rules";

function formatSaveError(err: unknown, language: string): string {
    const code = (err as { code?: string } | null)?.code;
    if (code === "permission-denied") {
        return language === "en"
            ? "Permission denied: only club admins can update these settings."
            : "Keine Berechtigung: Nur Club-Admins können diese Einstellungen ändern.";
    }
    if (code === "not-found") {
        return language === "en"
            ? "Club document was not found in the database."
            : "Vereinsdokument wurde in der Datenbank nicht gefunden.";
    }
    if (err instanceof Error && err.message) {
        return err.message;
    }
    return language === "en" ? "Saving failed. Please try again." : "Speichern fehlgeschlagen. Bitte erneut versuchen.";
}

function SaveActionButton({
    type = "button",
    onClick,
    saving,
    saved,
    dirty,
    disabled,
    idleLabel,
    savingLabel = "Speichere...",
    savedLabel = "Gespeichert!",
    variant = "primary",
    icon,
    className,
}: {
    type?: "button" | "submit";
    onClick?: () => void;
    saving?: boolean;
    saved?: boolean;
    dirty?: boolean;
    disabled?: boolean;
    idleLabel: string;
    savingLabel?: string;
    savedLabel?: string;
    variant?: "primary" | "subtle";
    icon?: React.ReactNode;
    className?: string;
}) {
    return (
        <button
            type={type}
            onClick={onClick}
            disabled={disabled || saving}
            className={cn(
                "min-h-[40px] px-4 py-2 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer shrink-0 disabled:opacity-60 disabled:cursor-not-allowed",
                saved
                    ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                    : variant === "primary"
                        ? "bg-primary hover:bg-primary/90 text-primary-foreground shadow-sm"
                        : "bg-primary/20 hover:bg-primary/30 text-primary border border-primary/30",
                dirty && !saving && !saved && "ring-2 ring-primary/40 ring-offset-1 ring-offset-background",
                className
            )}
        >
            {saving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : saved ? (
                <Check className="h-3.5 w-3.5" />
            ) : (
                icon ?? <Save className="h-3.5 w-3.5" />
            )}
            <span>{saving ? savingLabel : saved ? savedLabel : idleLabel}</span>
            {dirty && !saving && !saved && (
                <span className="h-1.5 w-1.5 rounded-full bg-amber-300 ml-0.5" aria-hidden="true" />
            )}
        </button>
    );
}

export function ClubAdminStudio() {
    const { user } = useAuth();
    const { language } = useLanguage();
    const {
        clubId,
        club,
        clubCollection,
        clubDoc,
        createNewClub,
        updateClubTheme,
        updateClubProfile,
        updateClubGames,
        updateClubPaymentConfig,
        updateClubHallOfFameCategories,
    } = useClub();

    const qClubMembers = useMemo(
        () => (clubId ? query(clubCollection("members"), orderBy("name", "asc")) : null),
        [clubId, clubCollection]
    );
    const { data: clubMembers } = useFirestoreQuery<Member>(qClubMembers);

    const membersMissingPaypalName = useMemo(() => {
        return (clubMembers || []).filter(
            (m) => !(m.paypalName && m.paypalName.trim().length >= 2)
        );
    }, [clubMembers]);

    const [activeTab, setActiveTab] = useState<StudioTab>("design");
    const [isAdmin, setIsAdmin] = useState<boolean>(true);

    // 1. Theme & Club Profile State
    const [primaryColor, setPrimaryColor] = useState(club?.theme?.primaryColor || DEFAULT_PRIMARY_HEX);
    const [accentColor, setAccentColor] = useState(club?.theme?.accentColor || DEFAULT_ACCENT_HEX);
    const [isSavingTheme, setIsSavingTheme] = useState(false);
    const [themeSaved, setThemeSaved] = useState(false);
    const [themeError, setThemeError] = useState<string | null>(null);

    const [foundingYear, setFoundingYear] = useState<string>(
        String(club?.foundingYear || new Date().getFullYear())
    );
    const [isSavingProfile, setIsSavingProfile] = useState(false);
    const [profileSaved, setProfileSaved] = useState(false);
    const [profileError, setProfileError] = useState<string | null>(null);

    const [logoBackground, setLogoBackground] = useState<"transparent" | "light" | "dark">(
        club?.logoBackground || "transparent"
    );
    const [isUploadingLogo, setIsUploadingLogo] = useState(false);
    const [isUpdatingLogoMeta, setIsUpdatingLogoMeta] = useState(false);
    const [logoSaved, setLogoSaved] = useState(false);
    const [logoError, setLogoError] = useState<string | null>(null);

    // 2. Games State
    const [enabledGames, setEnabledGames] = useState<GameDisciplineId[]>(
        club?.enabledGames || ["kniffel", "schocken", "kegeln"]
    );
    const [defaultGame, setDefaultGame] = useState<GameDisciplineId>(club?.defaultGame || "kniffel");
    const [isSavingGames, setIsSavingGames] = useState(false);
    const [gamesSaved, setGamesSaved] = useState(false);
    const [gamesError, setGamesError] = useState<string | null>(null);

    // 2b. Hall of Fame Categories State
    const [hofCategories, setHofCategories] = useState<HallOfFameCategoryId[]>(
        club?.hallOfFameCategories || DEFAULT_HALL_OF_FAME_CATEGORIES
    );
    const [isSavingHof, setIsSavingHof] = useState(false);
    const [hofSaved, setHofSaved] = useState(false);
    const [hofError, setHofError] = useState<string | null>(null);

    // 3. Payment Self-Service State
    const [paypalHandle, setPaypalHandle] = useState(club?.paymentConfig?.paypalMeHandle || "");
    const [treasuryEmail, setTreasuryEmail] = useState(club?.paymentConfig?.treasuryEmail || "");
    const [monthlyContrib, setMonthlyContrib] = useState(String(club?.paymentConfig?.monthlyContributionEur ?? 15));
    const [monthlyContribDay, setMonthlyContribDay] = useState(club?.paymentConfig?.monthlyContributionDay ?? 1);
    const [autoBookContribs, setAutoBookContribs] = useState(club?.paymentConfig?.autoBookContributions ?? true);
    const [paymentSyncMode, setPaymentSyncMode] = useState<"manual_confirm" | "auto_webhook" | "imap_legacy">(
        club?.paymentConfig?.paymentSyncMode || (clubId === "club_original" ? "imap_legacy" : "manual_confirm")
    );
    const [webhookSecret, setWebhookSecret] = useState(club?.paymentConfig?.webhookSecret || "");
    const [isSavingPayment, setIsSavingPayment] = useState(false);
    const [paymentSaved, setPaymentSaved] = useState(false);
    const [paymentError, setPaymentError] = useState<string | null>(null);

    // 4. Create New Club Form State
    const [newClubName, setNewClubName] = useState("");
    const [isCreatingClub, setIsCreatingClub] = useState(false);
    const [createClubError, setCreateClubError] = useState<string | null>(null);

    useEffect(() => {
        if (!user || !clubId) {
            setIsAdmin(false);
            return;
        }
        let cancelled = false;
        getDoc(clubDoc("members", user.uid))
            .then((snap) => {
                if (!cancelled) {
                    setIsAdmin(Boolean(snap.exists() && snap.data()?.isAdmin === true));
                }
            })
            .catch(() => {
                if (!cancelled) setIsAdmin(false);
            });
        return () => {
            cancelled = true;
        };
    }, [user, clubId, clubDoc]);

    // Section-scoped sync from Firestore so saving one section never wipes unsaved edits in another
    useEffect(() => {
        if (!club) return;
        setPrimaryColor(club.theme?.primaryColor || DEFAULT_PRIMARY_HEX);
        setAccentColor(club.theme?.accentColor || DEFAULT_ACCENT_HEX);
    }, [club?.id, club?.theme?.primaryColor, club?.theme?.accentColor]);

    useEffect(() => {
        if (!club) return;
        setFoundingYear(String(club.foundingYear || new Date().getFullYear()));
    }, [club?.id, club?.foundingYear]);

    useEffect(() => {
        if (!club) return;
        setLogoBackground(club.logoBackground || "transparent");
    }, [club?.id, club?.logoBackground]);

    useEffect(() => {
        if (!club) return;
        setEnabledGames(club.enabledGames || ["kniffel", "schocken", "kegeln"]);
        setDefaultGame(club.defaultGame || "kniffel");
    }, [club?.id, club?.enabledGames, club?.defaultGame]);

    useEffect(() => {
        if (!club) return;
        setHofCategories(club.hallOfFameCategories || DEFAULT_HALL_OF_FAME_CATEGORIES);
    }, [club?.id, club?.hallOfFameCategories]);

    useEffect(() => {
        if (!club) return;
        setPaypalHandle(club.paymentConfig?.paypalMeHandle || "");
        setTreasuryEmail(club.paymentConfig?.treasuryEmail || "");
        setMonthlyContrib(String(club.paymentConfig?.monthlyContributionEur ?? 15));
        setMonthlyContribDay(club.paymentConfig?.monthlyContributionDay ?? 1);
        setAutoBookContribs(club.paymentConfig?.autoBookContributions ?? true);
        setPaymentSyncMode(
            club.paymentConfig?.paymentSyncMode || (club.id === "club_original" ? "imap_legacy" : "manual_confirm")
        );
        setWebhookSecret(club.paymentConfig?.webhookSecret || "");
    }, [club?.id, club?.paymentConfig]);

    const normalizedPaypalPreview = useMemo(
        () => normalizePaypalMeHandle(paypalHandle),
        [paypalHandle]
    );

    const isThemeDirty = useMemo(() => {
        const savedP = (club?.theme?.primaryColor || DEFAULT_PRIMARY_HEX).toLowerCase();
        const savedA = (club?.theme?.accentColor || DEFAULT_ACCENT_HEX).toLowerCase();
        return primaryColor.trim().toLowerCase() !== savedP || accentColor.trim().toLowerCase() !== savedA;
    }, [club?.theme?.primaryColor, club?.theme?.accentColor, primaryColor, accentColor]);

    const isFoundingYearDirty = useMemo(() => {
        return foundingYear.trim() !== String(club?.foundingYear || new Date().getFullYear());
    }, [club?.foundingYear, foundingYear]);

    const isGamesDirty = useMemo(() => {
        const savedGames = club?.enabledGames || ["kniffel", "schocken", "kegeln"];
        const savedDefault = club?.defaultGame || "kniffel";
        return (
            defaultGame !== savedDefault ||
            enabledGames.length !== savedGames.length ||
            enabledGames.some((g, idx) => savedGames[idx] !== g)
        );
    }, [club?.enabledGames, club?.defaultGame, enabledGames, defaultGame]);

    const isHofDirty = useMemo(() => {
        const savedHof = club?.hallOfFameCategories || DEFAULT_HALL_OF_FAME_CATEGORIES;
        return (
            hofCategories.length !== savedHof.length ||
            hofCategories.some((c, idx) => savedHof[idx] !== c)
        );
    }, [club?.hallOfFameCategories, hofCategories]);

    const isPaymentDirty = useMemo(() => {
        const savedCfg = club?.paymentConfig;
        const savedHandle = normalizePaypalMeHandle(savedCfg?.paypalMeHandle || "");
        const savedEmail = (savedCfg?.treasuryEmail || "").trim();
        const savedContrib = savedCfg?.monthlyContributionEur ?? 15;
        const savedDay = savedCfg?.monthlyContributionDay ?? 1;
        const savedAutoBook = savedCfg?.autoBookContributions ?? true;
        const savedSync = savedCfg?.paymentSyncMode || (clubId === "club_original" ? "imap_legacy" : "manual_confirm");
        const savedSecret = (savedCfg?.webhookSecret || "").trim();
        const parsedContrib = Number(monthlyContrib.replace(",", "."));
        return (
            normalizedPaypalPreview !== savedHandle ||
            treasuryEmail.trim() !== savedEmail ||
            (!Number.isNaN(parsedContrib) && parsedContrib !== savedContrib) ||
            monthlyContribDay !== savedDay ||
            autoBookContribs !== savedAutoBook ||
            paymentSyncMode !== savedSync ||
            webhookSecret.trim() !== savedSecret
        );
    }, [
        club?.paymentConfig,
        clubId,
        normalizedPaypalPreview,
        treasuryEmail,
        monthlyContrib,
        monthlyContribDay,
        autoBookContribs,
        paymentSyncMode,
        webhookSecret,
    ]);

    const previewTokens = useMemo(
        () => generateClubThemeTokens(primaryColor, accentColor),
        [primaryColor, accentColor]
    );

    const applyLivePreview = (pHex: string, aHex: string) => {
        setPrimaryColor(pHex);
        setAccentColor(aHex);
        setThemeError(null);
        if (typeof document !== "undefined") {
            const { cssVariables } = generateClubThemeTokens(pHex, aHex);
            for (const [k, v] of Object.entries(cssVariables)) {
                document.documentElement.style.setProperty(k, v);
            }
        }
    };

    const handleSaveTheme = async (e?: React.FormEvent) => {
        e?.preventDefault();
        const hexRegex = /^#[0-9a-fA-F]{6}$/;
        if (!hexRegex.test(primaryColor.trim()) || !hexRegex.test(accentColor.trim())) {
            setThemeError("Bitte gültige 6-stellige Hex-Farbcodes eingeben (z. B. #854d59).");
            return;
        }
        setThemeError(null);
        setIsSavingTheme(true);
        try {
            await updateClubTheme({ primaryColor: primaryColor.trim(), accentColor: accentColor.trim() });
            triggerHaptic("success");
            setThemeSaved(true);
            setTimeout(() => setThemeSaved(false), 2500);
        } catch (err) {
            console.error("Failed to save theme:", err);
            setThemeError(formatSaveError(err, language));
        } finally {
            setIsSavingTheme(false);
        }
    };

    const handleSaveFoundingYear = async (e?: React.FormEvent) => {
        e?.preventDefault();
        const parsed = parseInt(foundingYear, 10);
        const maxY = new Date().getFullYear() + 1;
        if (!Number.isInteger(parsed) || parsed < 1900 || parsed > maxY) {
            setProfileError(`Bitte ein gültiges Gründungsjahr zwischen 1900 und ${maxY} eingeben.`);
            return;
        }
        setProfileError(null);
        setIsSavingProfile(true);
        try {
            await updateClubProfile({ foundingYear: parsed });
            triggerHaptic("success");
            setProfileSaved(true);
            setTimeout(() => setProfileSaved(false), 2500);
        } catch (err) {
            console.error("Failed to save founding year:", err);
            setProfileError(formatSaveError(err, language));
        } finally {
            setIsSavingProfile(false);
        }
    };

    const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        e.target.value = "";
        if (!file) return;

        setLogoError(null);
        setIsUploadingLogo(true);
        try {
            const normalizedBlob = await normalizeLogoForUpload(file);
            const formData = new FormData();
            formData.append("file", normalizedBlob, file.name.replace(/\.[^.]+$/, ".png"));
            formData.append("upload_preset", CLOUDINARY_UPLOAD_PRESET);
            formData.append("folder", `club_logos/${clubId}`);

            const res = await fetch(`https://api.cloudinary.com/v1_1/${CLOUDINARY_CLOUD_NAME}/image/upload`, {
                method: "POST",
                body: formData,
            });
            if (!res.ok) {
                throw new Error(`Upload fehlgeschlagen (${res.status})`);
            }
            const result = await res.json();
            const previousPublicId = club?.logoPublicId;

            await updateClubProfile({
                logoUrl: result.secure_url,
                logoPublicId: result.public_id,
                logoBackground,
            });

            if (previousPublicId && previousPublicId !== result.public_id) {
                deleteCloudinaryImage({ publicId: previousPublicId }).catch(() => {});
            }
            triggerHaptic("success");
            setLogoSaved(true);
            setTimeout(() => setLogoSaved(false), 2500);
        } catch (err: unknown) {
            console.error("Error uploading club logo:", err);
            setLogoError(formatSaveError(err, language));
        } finally {
            setIsUploadingLogo(false);
        }
    };

    const handleChangeLogoBackground = async (bg: "transparent" | "light" | "dark") => {
        const prevBg = logoBackground;
        setLogoBackground(bg);
        setLogoError(null);
        setIsUpdatingLogoMeta(true);
        triggerHaptic("tap");
        try {
            await updateClubProfile({ logoBackground: bg });
            setLogoSaved(true);
            setTimeout(() => setLogoSaved(false), 2000);
        } catch (err) {
            console.error("Failed to update logo background:", err);
            setLogoBackground(prevBg);
            setLogoError(formatSaveError(err, language));
        } finally {
            setIsUpdatingLogoMeta(false);
        }
    };

    const handleRemoveLogo = async () => {
        const previousPublicId = club?.logoPublicId;
        setLogoError(null);
        setIsUpdatingLogoMeta(true);
        try {
            await updateClubProfile({ logoUrl: "", logoPublicId: "" });
            if (previousPublicId) {
                deleteCloudinaryImage({ publicId: previousPublicId }).catch(() => {});
            }
            triggerHaptic("tap");
            setLogoSaved(true);
            setTimeout(() => setLogoSaved(false), 2000);
        } catch (err) {
            console.error("Failed to remove logo:", err);
            setLogoError(formatSaveError(err, language));
        } finally {
            setIsUpdatingLogoMeta(false);
        }
    };

    const toggleGame = (id: GameDisciplineId) => {
        triggerHaptic("tap");
        setGamesError(null);
        setEnabledGames((prev) => {
            if (prev.includes(id)) {
                if (prev.length === 1) return prev;
                const next = prev.filter((g) => g !== id);
                if (defaultGame === id) setDefaultGame(next[0]);
                return next;
            }
            return [...prev, id];
        });
    };

    const handleSaveGames = async () => {
        setGamesError(null);
        setIsSavingGames(true);
        try {
            await updateClubGames(enabledGames, defaultGame);
            triggerHaptic("success");
            setGamesSaved(true);
            setTimeout(() => setGamesSaved(false), 2500);
        } catch (err) {
            console.error("Failed to save games:", err);
            setGamesError(formatSaveError(err, language));
        } finally {
            setIsSavingGames(false);
        }
    };

    const toggleHofCategory = (catId: HallOfFameCategoryId) => {
        triggerHaptic("tap");
        setHofError(null);
        setHofCategories((prev) => {
            if (prev.includes(catId)) {
                if (prev.length === 1) return prev;
                return prev.filter((c) => c !== catId);
            }
            return [...prev, catId];
        });
    };

    const handleSaveHofCategories = async () => {
        setHofError(null);
        setIsSavingHof(true);
        try {
            await updateClubHallOfFameCategories(hofCategories);
            triggerHaptic("success");
            setHofSaved(true);
            setTimeout(() => setHofSaved(false), 2500);
        } catch (err) {
            console.error("Failed to save Hall of Fame categories:", err);
            setHofError(formatSaveError(err, language));
        } finally {
            setIsSavingHof(false);
        }
    };

    const handleSavePayment = async (e?: React.FormEvent) => {
        e?.preventDefault();
        const parsedContrib = Number(monthlyContrib.replace(",", "."));
        if (Number.isNaN(parsedContrib) || parsedContrib < 0) {
            setPaymentError("Bitte einen gültigen Monatsbeitrag (ab 0 €) eingeben.");
            return;
        }
        const cleanSecret = webhookSecret.trim();
        if (paymentSyncMode === "auto_webhook") {
            if (!cleanSecret) {
                setPaymentError("Sicherheitsblockade: Für den automatischen Webhook-Sync muss zuerst ein Webhook-Secret erzeugt werden.");
                return;
            }
            if (membersMissingPaypalName.length > 0) {
                const missingNames = membersMissingPaypalName.map((m) => m.name).join(", ");
                setPaymentError(
                    `Sicherheitsblockade: Automatischer Sync kann erst aktiviert werden, wenn alle Mitglieder ihren PayPal-Namen hinterlegt haben. Fehlt noch bei: ${missingNames}`
                );
                return;
            }
        }
        setPaymentError(null);
        setIsSavingPayment(true);
        try {
            const cleanHandle = normalizePaypalMeHandle(paypalHandle);
            const cleanEmail = treasuryEmail.trim();

            await updateClubPaymentConfig({
                paypalMeHandle: cleanHandle,
                treasuryEmail: cleanEmail,
                monthlyContributionEur: Math.round(parsedContrib * 100) / 100,
                monthlyContributionDay: monthlyContribDay,
                autoBookContributions: autoBookContribs,
                paymentSyncMode,
                webhookSecret: cleanSecret,
            });

            // Synchronisiere requirePaypalName auf bestehenden Einladungslinks dieses Clubs
            const nextRequirePaypal = paymentSyncMode === "auto_webhook" || paymentSyncMode === "imap_legacy";
            try {
                const invSnap = await getDocs(
                    query(collection(db, "club_invites"), where("clubId", "==", clubId))
                );
                await Promise.all(
                    invSnap.docs.map((invDoc) =>
                        updateDoc(invDoc.ref, { requirePaypalName: nextRequirePaypal }).catch(() => {})
                    )
                );
            } catch {
                // Non-critical invite sync
            }

            setPaypalHandle(cleanHandle);
            setTreasuryEmail(cleanEmail);
            setWebhookSecret(cleanSecret);
            triggerHaptic("success");
            setPaymentSaved(true);
            setTimeout(() => setPaymentSaved(false), 2500);
        } catch (err) {
            console.error("Failed to save payment config:", err);
            setPaymentError(formatSaveError(err, language));
        } finally {
            setIsSavingPayment(false);
        }
    };

    const handleCreateClub = async (e?: React.FormEvent) => {
        e?.preventDefault();
        if (!newClubName.trim() || newClubName.trim().length < 2) {
            setCreateClubError("Bitte gib einen gültigen Vereinsnamen (min. 2 Zeichen) ein.");
            return;
        }
        setCreateClubError(null);
        setIsCreatingClub(true);
        try {
            const slug = newClubName.toLowerCase().replace(/[^a-z0-9]/g, "-");
            await createNewClub({
                name: newClubName.trim(),
                slug,
                primaryColor,
                accentColor,
                enabledGames,
                paypalMeHandle: normalizePaypalMeHandle(paypalHandle),
                treasuryEmail: treasuryEmail.trim(),
            });
            setNewClubName("");
            triggerHaptic("success");
        } catch (err) {
            console.error("Failed to create club:", err);
            setCreateClubError(formatSaveError(err, language));
        } finally {
            setIsCreatingClub(false);
        }
    };

    const studioTabs: { id: StudioTab; label: string; icon: React.ReactNode }[] = [
        { id: "design", label: language === "en" ? "Theme" : "Design", icon: <Palette className="h-3.5 w-3.5" /> },
        { id: "games", label: language === "en" ? "Games" : "Spiele", icon: <Gamepad2 className="h-3.5 w-3.5" /> },
        { id: "cash", label: language === "en" ? "Treasury" : "Kasse", icon: <Wallet className="h-3.5 w-3.5" /> },
        { id: "invites", label: language === "en" ? "Invites" : "Einladen", icon: <Link2 className="h-3.5 w-3.5" /> },
        { id: "rules", label: language === "en" ? "Rules" : "Regeln", icon: <BookOpen className="h-3.5 w-3.5" /> },
    ];

    return (
        <div className="space-y-4 w-full max-w-full overflow-x-hidden">
            {/* Compact Mobile-First Studio Tab Bar */}
            <div className="grid grid-cols-5 gap-1 p-1 rounded-2xl bg-card/70 border border-white/10">
                {studioTabs.map((t) => (
                    <button
                        key={t.id}
                        type="button"
                        onClick={() => setActiveTab(t.id)}
                        className={cn(
                            "flex flex-col sm:flex-row items-center justify-center gap-1 py-2 px-1.5 sm:px-3 rounded-xl text-[11px] sm:text-xs font-bold transition-all cursor-pointer min-w-0",
                            activeTab === t.id
                                ? "bg-primary text-primary-foreground shadow-sm"
                                : "text-muted-foreground hover:text-foreground hover:bg-white/5"
                        )}
                    >
                        {t.icon}
                        <span className="truncate max-w-full">{t.label}</span>
                    </button>
                ))}
            </div>

            {/* Admin Notice if non-admin */}
            {!isAdmin && activeTab !== "invites" && (
                <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-200 flex items-center gap-2">
                    <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0" />
                    <span>
                        Du hast in diesem Verein keine Admin-Rechte. Änderungen an den Club-Einstellungen können nur von Admins gespeichert werden.
                    </span>
                </div>
            )}

            {/* 1. Design */}
            {activeTab === "design" && (
                <div className="space-y-6">
                {/* Vereinslogo & Gründungsjahr */}
                <div className="rounded-2xl border border-white/10 bg-card/60 p-4 sm:p-6 space-y-5">
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                        {/* Gründungsjahr */}
                        <form onSubmit={handleSaveFoundingYear} className="space-y-3">
                            <div>
                                <h3 className="text-base font-bold flex items-center gap-2">
                                    <Calendar className="h-4 w-4 text-primary shrink-0" />
                                    Gründungsjahr
                                </h3>
                                <p className="text-xs text-muted-foreground mt-0.5">
                                    Bestimmt automatisch, ab welchem Jahr Ordner in Galerie &amp; Spiele-Arena generiert werden.
                                </p>
                            </div>
                            <div className="flex items-center gap-2">
                                <input
                                    type="number"
                                    min={1900}
                                    max={new Date().getFullYear() + 1}
                                    value={foundingYear}
                                    onChange={(e) => {
                                        setFoundingYear(e.target.value);
                                        setProfileError(null);
                                    }}
                                    className="w-36 h-10 rounded-xl border border-white/10 bg-black/25 px-3 text-sm font-bold"
                                />
                                <SaveActionButton
                                    type="submit"
                                    saving={isSavingProfile}
                                    saved={profileSaved}
                                    dirty={isFoundingYearDirty}
                                    idleLabel="Übernehmen"
                                    icon={<Sparkles className="h-3.5 w-3.5" />}
                                />
                            </div>
                            {profileError && (
                                <p className="text-xs text-red-400 flex items-center gap-1.5" role="alert">
                                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                                    <span>{profileError}</span>
                                </p>
                            )}
                        </form>

                        {/* Vereinslogo */}
                        <div className="space-y-3">
                            <div className="flex items-start justify-between gap-2">
                                <div>
                                    <h3 className="text-base font-bold flex items-center gap-2">
                                        <ImageIcon className="h-4 w-4 text-primary shrink-0" />
                                        Vereinslogo
                                    </h3>
                                    <p className="text-xs text-muted-foreground mt-0.5">
                                        PNG, JPG, WebP oder SVG — Hoch-, Quer- und Rundformate werden automatisch sauber eingepasst.
                                    </p>
                                </div>
                                {logoSaved && (
                                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-[11px] font-bold shrink-0">
                                        <Check className="h-3 w-3" />
                                        Gespeichert
                                    </span>
                                )}
                            </div>

                            <div className="flex flex-wrap items-center gap-4">
                                {club?.logoUrl ? (
                                    <ClubLogo club={{ ...club, logoBackground }} size="lg" />
                                ) : (
                                    <div className="h-16 w-16 rounded-2xl border border-dashed border-white/20 bg-white/[0.03] flex items-center justify-center text-muted-foreground shrink-0">
                                        <ImageIcon className="h-6 w-6 opacity-40" />
                                    </div>
                                )}

                                <div className="flex-1 min-w-[200px] space-y-2">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-primary/15 hover:bg-primary/25 text-primary border border-primary/30 text-xs font-bold cursor-pointer transition-colors">
                                            {isUploadingLogo ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                                            <span>{isUploadingLogo ? "Wird hochgeladen..." : club?.logoUrl ? "Logo ersetzen" : "Logo hochladen"}</span>
                                            <input
                                                type="file"
                                                accept="image/png,image/jpeg,image/webp,image/svg+xml,.png,.jpg,.jpeg,.webp,.svg"
                                                onChange={handleLogoUpload}
                                                disabled={isUploadingLogo || isUpdatingLogoMeta}
                                                className="hidden"
                                            />
                                        </label>

                                        {club?.logoUrl && (
                                            <button
                                                type="button"
                                                onClick={handleRemoveLogo}
                                                disabled={isUpdatingLogoMeta || isUploadingLogo}
                                                className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/20 text-xs font-bold cursor-pointer transition-colors disabled:opacity-50"
                                            >
                                                <Trash2 className="h-3.5 w-3.5" />
                                                Entfernen
                                            </button>
                                        )}
                                    </div>

                                    {/* Badge Background Option */}
                                    <div className="flex flex-wrap items-center gap-1.5">
                                        <span className="text-[11px] text-muted-foreground mr-1">Hintergrund:</span>
                                        {([
                                            { id: "transparent", label: "Transparent" },
                                            { id: "light", label: "Heller Badge" },
                                            { id: "dark", label: "Dunkler Badge" },
                                        ] as const).map((opt) => (
                                            <button
                                                key={opt.id}
                                                type="button"
                                                disabled={isUpdatingLogoMeta}
                                                onClick={() => handleChangeLogoBackground(opt.id)}
                                                className={cn(
                                                    "px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer disabled:opacity-60",
                                                    logoBackground === opt.id
                                                        ? "bg-primary/20 border-primary/40 text-primary"
                                                        : "bg-white/5 border-white/10 text-muted-foreground hover:text-foreground"
                                                )}
                                            >
                                                {opt.label}
                                            </button>
                                        ))}
                                    </div>

                                    {logoError && (
                                        <p className="text-xs text-red-400 flex items-center gap-1.5" role="alert">
                                            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                                            <span>{logoError}</span>
                                        </p>
                                    )}
                                </div>
                            </div>
                        </div>
                    </div>
                </div>

                <form onSubmit={handleSaveTheme} className="rounded-2xl border border-white/10 bg-card/60 p-4 sm:p-6 space-y-5">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="min-w-0">
                            <h3 className="text-lg font-bold flex items-center gap-2">
                                <Palette className="h-4 w-4 text-primary shrink-0" />
                                Vereins-Farbwelt (OKLCH)
                            </h3>
                            <p className="text-xs text-muted-foreground mt-0.5">
                                Haupt- und Akzentfarbe wählen — alle Kontraste und Flächen passen sich automatisch an.
                            </p>
                        </div>
                        <SaveActionButton
                            type="submit"
                            saving={isSavingTheme}
                            saved={themeSaved}
                            dirty={isThemeDirty}
                            idleLabel="Design speichern"
                            icon={<Sparkles className="h-3.5 w-3.5" />}
                        />
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                        {THEME_PRESETS.map((preset) => (
                            <button
                                key={preset.name}
                                type="button"
                                onClick={() => applyLivePreview(preset.primary, preset.accent)}
                                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-white/10 bg-black/25 hover:bg-white/10 text-[11px] font-semibold cursor-pointer"
                            >
                                <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: preset.primary }} />
                                <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: preset.accent }} />
                                <span className="truncate">{preset.name}</span>
                            </button>
                        ))}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div className="p-3.5 rounded-xl border border-white/10 bg-black/20 space-y-3 min-w-0">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="text-xs font-bold">1. Hauptfarbe</div>
                                <div className="flex items-center gap-2">
                                    <input
                                        type="color"
                                        value={/^#[0-9a-fA-F]{6}$/.test(primaryColor) ? primaryColor : DEFAULT_PRIMARY_HEX}
                                        onChange={(e) => applyLivePreview(e.target.value, accentColor)}
                                        className="w-9 h-8 rounded cursor-pointer p-0 border-0 bg-transparent"
                                    />
                                    <input
                                        type="text"
                                        value={primaryColor}
                                        onChange={(e) => applyLivePreview(e.target.value, accentColor)}
                                        className="w-24 font-mono text-xs px-2 py-1.5 rounded-lg bg-secondary border border-white/10"
                                    />
                                </div>
                            </div>
                            <div className="grid grid-cols-11 gap-1 h-4 rounded-lg overflow-hidden">
                                {Object.entries(previewTokens.primaryScale).map(([step, color]) => (
                                    <div key={step} style={{ backgroundColor: color }} title={`primary-${step}`} />
                                ))}
                            </div>
                        </div>

                        <div className="p-3.5 rounded-xl border border-white/10 bg-black/20 space-y-3 min-w-0">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="text-xs font-bold">2. Akzentfarbe</div>
                                <div className="flex items-center gap-2">
                                    <input
                                        type="color"
                                        value={/^#[0-9a-fA-F]{6}$/.test(accentColor) ? accentColor : DEFAULT_ACCENT_HEX}
                                        onChange={(e) => applyLivePreview(primaryColor, e.target.value)}
                                        className="w-9 h-8 rounded cursor-pointer p-0 border-0 bg-transparent"
                                    />
                                    <input
                                        type="text"
                                        value={accentColor}
                                        onChange={(e) => applyLivePreview(primaryColor, e.target.value)}
                                        className="w-24 font-mono text-xs px-2 py-1.5 rounded-lg bg-secondary border border-white/10"
                                    />
                                </div>
                            </div>
                            <div className="grid grid-cols-11 gap-1 h-4 rounded-lg overflow-hidden">
                                {Object.entries(previewTokens.accentScale).map(([step, color]) => (
                                    <div key={step} style={{ backgroundColor: color }} title={`accent-${step}`} />
                                ))}
                            </div>
                        </div>
                    </div>

                    {themeError && (
                        <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-300 flex items-center gap-2" role="alert">
                            <AlertTriangle className="h-4 w-4 text-red-400 shrink-0" />
                            <span>{themeError}</span>
                        </div>
                    )}

                    <div className="pt-2 border-t border-white/10 flex flex-wrap items-center justify-between gap-3">
                        <span className="text-[11px] text-muted-foreground">
                            {isThemeDirty
                                ? "Ungespeicherte Farbänderungen — rechts bestätigen."
                                : "Aktuelle Farbwelt ist synchronisiert."}
                        </span>
                        <SaveActionButton
                            type="submit"
                            saving={isSavingTheme}
                            saved={themeSaved}
                            dirty={isThemeDirty}
                            idleLabel="Design übernehmen"
                            icon={<Sparkles className="h-3.5 w-3.5" />}
                        />
                    </div>
                </form>
                </div>
            )}

            {/* 2. Games */}
            {activeTab === "games" && (
                <div className="rounded-2xl border border-white/10 bg-card/60 p-4 sm:p-6 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-2 text-base sm:text-lg font-bold">
                            <Gamepad2 className="h-4 w-4 text-primary shrink-0" />
                            Aktive Spiel-Disziplinen
                        </div>
                        <SaveActionButton
                            onClick={handleSaveGames}
                            saving={isSavingGames}
                            saved={gamesSaved}
                            dirty={isGamesDirty}
                            idleLabel="Disziplinen speichern"
                        />
                    </div>

                    <div className="space-y-2.5">
                        {ALL_GAME_PLUGINS.map((plugin) => {
                            const active = enabledGames.includes(plugin.id);
                            const isDefault = defaultGame === plugin.id;
                            return (
                                <div
                                    key={plugin.id}
                                    onClick={() => toggleGame(plugin.id)}
                                    className={cn(
                                        "p-3.5 rounded-xl border transition-all cursor-pointer flex items-center justify-between gap-3",
                                        active
                                            ? "border-primary/40 bg-primary/10"
                                            : "border-white/10 bg-black/20 opacity-75"
                                    )}
                                >
                                    <div className="min-w-0">
                                        <div className="flex flex-wrap items-center gap-1.5">
                                            <span className="font-bold text-sm">{plugin.title}</span>
                                            {isDefault && active && (
                                                <span className="text-[10px] px-2 py-0.5 rounded-full bg-primary/20 text-primary font-bold">
                                                    Standard
                                                </span>
                                            )}
                                        </div>
                                        <p className="text-xs text-muted-foreground mt-0.5 line-clamp-2">{plugin.subtitle}</p>
                                    </div>

                                    <div className="flex items-center gap-2 shrink-0">
                                        {active && !isDefault && (
                                            <button
                                                type="button"
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    setDefaultGame(plugin.id);
                                                }}
                                                className="text-[10px] px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 font-semibold"
                                            >
                                                Standard
                                            </button>
                                        )}
                                        <div className={cn("w-10 min-w-[40px] h-5 shrink-0 rounded-full p-0.5 transition-colors", active ? "bg-primary" : "bg-white/20")}>
                                            <div className={cn("w-4 h-4 rounded-full bg-white transition-transform", active ? "translate-x-5" : "translate-x-0")} />
                                        </div>
                                    </div>
                                </div>
                            );
                        })}
                    </div>

                    {gamesError && (
                        <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-300 flex items-center gap-2" role="alert">
                            <AlertTriangle className="h-4 w-4 text-red-400 shrink-0" />
                            <span>{gamesError}</span>
                        </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                        <span className="text-[11px] text-muted-foreground">
                            {isGamesDirty
                                ? "Ungespeicherte Spiel-Änderungen — rechts übernehmen."
                                : "Disziplinen sind mit dem Verein abgeglichen."}
                        </span>
                        <SaveActionButton
                            onClick={handleSaveGames}
                            saving={isSavingGames}
                            saved={gamesSaved}
                            dirty={isGamesDirty}
                            idleLabel="Disziplinen übernehmen"
                        />
                    </div>

                    {/* Hall of Fame Kategorien */}
                    <div className="pt-4 mt-2 border-t border-white/10 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <div>
                                <div className="flex items-center gap-2 text-sm sm:text-base font-bold">
                                    <Trophy className="h-4 w-4 text-primary shrink-0" />
                                    Hall of Fame Kategorien
                                </div>
                                <p className="text-[11px] text-muted-foreground mt-0.5">
                                    Wähle, welche Ranglisten in der Hall of Fame eures Vereins angezeigt werden.
                                </p>
                            </div>
                            <SaveActionButton
                                onClick={handleSaveHofCategories}
                                saving={isSavingHof}
                                saved={hofSaved}
                                dirty={isHofDirty}
                                variant="subtle"
                                idleLabel="Kategorien speichern"
                            />
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {(
                                [
                                    { id: "dayWinners", label: "Tagessieger (Saison-Siege)", desc: "Siege aus gewerteten Matrix-Spielen" },
                                    { id: "topDonors", label: "Top Spender", desc: "Meiste Spenden (€)" },
                                    { id: "topPenaltyPayers", label: "Strafen-Könige", desc: "Bezahlte Strafen (€)" },
                                    { id: "topHosts", label: "Top Gastgeber", desc: "Meiste ausgerichtete Abende" },
                                    { id: "topParticipations", label: "Meiste Teilnahmen", desc: "Gewertete Spielabende" },
                                    { id: "topScores", label: "Highscore", desc: "Höchste Einzel-Punktzahl" },
                                    { id: "topKniffels", label: "Kniffel-Könige", desc: "Meiste gewürfelte Kniffel" },
                                ] as { id: HallOfFameCategoryId; label: string; desc: string }[]
                            ).map((cat) => {
                                const enabled = hofCategories.includes(cat.id);
                                return (
                                    <button
                                        key={cat.id}
                                        type="button"
                                        onClick={() => toggleHofCategory(cat.id)}
                                        className={cn(
                                            "flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border text-left transition-all cursor-pointer",
                                            enabled
                                                ? "border-primary/40 bg-primary/10 text-foreground"
                                                : "border-white/10 bg-black/20 text-muted-foreground opacity-65"
                                        )}
                                    >
                                        <div className="min-w-0">
                                            <div className="text-xs font-bold truncate">{cat.label}</div>
                                            <div className="text-[10px] text-muted-foreground truncate">{cat.desc}</div>
                                        </div>
                                        <div className={cn("w-8 min-w-[32px] h-4 shrink-0 rounded-full p-0.5 shrink-0 transition-colors", enabled ? "bg-primary" : "bg-white/20")}>
                                            <div className={cn("w-3 h-3 rounded-full bg-white transition-transform", enabled ? "translate-x-4" : "translate-x-0")} />
                                        </div>
                                    </button>
                                );
                            })}
                        </div>

                        {hofError && (
                            <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-300 flex items-center gap-2" role="alert">
                                <AlertTriangle className="h-4 w-4 text-red-400 shrink-0" />
                                <span>{hofError}</span>
                            </div>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                            <span className="text-[11px] text-muted-foreground">
                                {isHofDirty
                                    ? "Ungespeicherte Kategorie-Auswahl — rechts übernehmen."
                                    : "Hall-of-Fame-Kategorien sind aktuell."}
                            </span>
                            <SaveActionButton
                                onClick={handleSaveHofCategories}
                                saving={isSavingHof}
                                saved={hofSaved}
                                dirty={isHofDirty}
                                idleLabel="Kategorien übernehmen"
                            />
                        </div>
                    </div>
                </div>
            )}

            {/* 3. Kasse & Multi-Tenant Club-Neuanlage */}
            {activeTab === "cash" && (
                <div className="rounded-2xl border border-white/10 bg-card/60 p-4 sm:p-6 space-y-5">
                    <form onSubmit={handleSavePayment} className="space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <div>
                                <div className="flex items-center gap-2 text-base sm:text-lg font-bold">
                                    <Wallet className="h-4 w-4 text-primary shrink-0" />
                                    Kassen- &amp; PayPal-Setup
                                </div>
                                <p className="text-xs text-muted-foreground mt-0.5">
                                    Änderungen werden beim Klick auf „Übernehmen“ bzw. „Finanz-Setup speichern“ direkt mit dem Verein abgeglichen.
                                </p>
                            </div>
                            <SaveActionButton
                                type="submit"
                                saving={isSavingPayment}
                                saved={paymentSaved}
                                dirty={isPaymentDirty}
                                idleLabel="Finanz-Setup speichern"
                            />
                        </div>

                        {/* PayPal.me Handle mit direktem Submit-Button rechts */}
                        <div className="rounded-xl border border-white/10 bg-black/20 p-3.5 space-y-2">
                            <label htmlFor="club-paypal-handle" className="text-xs font-bold uppercase tracking-wider text-muted-foreground block">
                                PayPal.me Handle
                            </label>
                            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                                <input
                                    id="club-paypal-handle"
                                    type="text"
                                    placeholder="z.B. TheKiniffler (ohne @)"
                                    value={paypalHandle}
                                    onChange={(e) => {
                                        setPaypalHandle(e.target.value);
                                        setPaymentError(null);
                                    }}
                                    className="flex-1 min-w-0 text-xs"
                                />
                                <SaveActionButton
                                    type="submit"
                                    saving={isSavingPayment}
                                    saved={paymentSaved}
                                    dirty={isPaymentDirty}
                                    idleLabel="Übernehmen"
                                    icon={<Sparkles className="h-3.5 w-3.5" />}
                                />
                            </div>
                            {normalizedPaypalPreview ? (
                                <div className="text-[11px] text-emerald-300/90 flex flex-wrap items-center gap-1.5">
                                    <span>Aktiver Zahlungs-Link:</span>
                                    <a
                                        href={`https://www.paypal.com/paypalme/${encodeURIComponent(normalizedPaypalPreview)}`}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="font-mono underline hover:text-emerald-200 inline-flex items-center gap-1"
                                    >
                                        {`https://www.paypal.com/paypalme/${normalizedPaypalPreview}`}
                                        <ExternalLink className="h-3 w-3" />
                                    </a>
                                </div>
                            ) : (
                                <p className="text-[11px] text-amber-300/80">
                                    Kein Handle hinterlegt — QR-Code und PayPal-Link öffnen ohne Vorausfüllung von Empfänger &amp; Betrag.
                                </p>
                            )}
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                                <label htmlFor="club-treasury-email" className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                                    Kassen-E-Mail
                                </label>
                                <input
                                    id="club-treasury-email"
                                    type="email"
                                    placeholder="kasse@verein.de"
                                    value={treasuryEmail}
                                    onChange={(e) => {
                                        setTreasuryEmail(e.target.value);
                                        setPaymentError(null);
                                    }}
                                    className="w-full mt-1 text-xs"
                                />
                            </div>
                            <div className="grid grid-cols-2 gap-2.5">
                                <div>
                                    <label htmlFor="club-monthly-contrib" className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                                        Monatsbeitrag (€)
                                    </label>
                                    <input
                                        id="club-monthly-contrib"
                                        type="number"
                                        min={0}
                                        step="0.5"
                                        value={monthlyContrib}
                                        onChange={(e) => {
                                            setMonthlyContrib(e.target.value);
                                            setPaymentError(null);
                                        }}
                                        className="w-full mt-1 text-xs"
                                    />
                                </div>
                                <div>
                                    <label htmlFor="club-contrib-day" className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                                        Buchungstag
                                    </label>
                                    <select
                                        id="club-contrib-day"
                                        value={monthlyContribDay}
                                        onChange={(e) => setMonthlyContribDay(Number(e.target.value))}
                                        className="w-full mt-1 text-xs"
                                    >
                                        <option value={1}>1. des Monats</option>
                                        <option value={15}>15. des Monats</option>
                                        <option value={0}>Monatsletzter</option>
                                    </select>
                                </div>
                            </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                                <label htmlFor="club-sync-mode" className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                                    Zahlungs-Abgleich Modus
                                </label>
                                <select
                                    id="club-sync-mode"
                                    value={paymentSyncMode}
                                    onChange={(e) =>
                                        setPaymentSyncMode(e.target.value as "manual_confirm" | "auto_webhook" | "imap_legacy")
                                    }
                                    className="w-full mt-1 text-xs"
                                >
                                    <option value="manual_confirm">1-Klick-Bestätigung (Standard)</option>
                                    <option value="auto_webhook">Automatischer Sync (Webhook)</option>
                                    {clubId === "club_original" && (
                                        <option value="imap_legacy">Stammtisch iCloud-IMAP (Bestand)</option>
                                    )}
                                </select>
                            </div>
                            <label className="flex items-center justify-between rounded-xl border border-white/10 bg-black/20 px-3 py-2.5 cursor-pointer self-end">
                                <div>
                                    <div className="text-xs font-bold">Automatisch buchen</div>
                                    <div className="text-[10px] text-muted-foreground">Zum Stichtag ins Ledger</div>
                                </div>
                                <input
                                    type="checkbox"
                                    checked={autoBookContribs}
                                    onChange={(e) => setAutoBookContribs(e.target.checked)}
                                    className="h-4 w-4 accent-primary cursor-pointer"
                                />
                            </label>
                        </div>

                        {paymentSyncMode === "auto_webhook" && (
                            <div className="space-y-2 rounded-xl border border-white/10 bg-black/20 p-3">
                                <div className="flex flex-wrap gap-2">
                                    <input
                                        type="text"
                                        readOnly
                                        placeholder="Webhook Secret..."
                                        value={webhookSecret}
                                        className="flex-1 min-w-0 text-xs font-mono"
                                    />
                                    <button
                                        type="button"
                                        onClick={() =>
                                            setWebhookSecret(
                                                `kp_wh_${Math.random().toString(36).slice(2, 12)}${Math.random().toString(36).slice(2, 8)}`
                                            )
                                        }
                                        className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold shrink-0 cursor-pointer"
                                    >
                                        Secret erzeugen
                                    </button>
                                </div>
                                <div className="text-[11px] text-muted-foreground break-all">
                                    URL: <code>{`https://us-central1-webapp-stammtisch.cloudfunctions.net/inboundPaymentWebhook?clubId=${clubId}&secret=${webhookSecret || "DEIN_SECRET"}`}</code>
                                </div>
                            </div>
                        )}

                        {/* Readiness-Check & Sicherheits-Status pro Kassenmodus */}
                        <div
                            className={cn(
                                "rounded-xl border p-3.5 space-y-2 text-xs break-words",
                                (paymentSyncMode === "auto_webhook" || paymentSyncMode === "imap_legacy") &&
                                    membersMissingPaypalName.length > 0
                                    ? "border-amber-500/40 bg-amber-500/10 text-amber-200"
                                    : "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
                            )}
                        >
                            <div className="flex flex-wrap items-center justify-between gap-2 font-bold">
                                <span>
                                    {paymentSyncMode === "imap_legacy"
                                        ? "Stammtisch iCloud-IMAP Status"
                                        : paymentSyncMode === "auto_webhook"
                                        ? "Webhook-Sync Voraussetzungen"
                                        : "1-Klick-Bestätigung (Manuelle Kasse)"}
                                </span>
                                {(paymentSyncMode === "imap_legacy" || paymentSyncMode === "auto_webhook") && (
                                    <span className="font-mono text-[11px]">
                                        {(clubMembers?.length || 0) - membersMissingPaypalName.length}/
                                        {clubMembers?.length || 0} PayPal-Namen gepflegt
                                    </span>
                                )}
                            </div>

                            {(paymentSyncMode === "imap_legacy" || paymentSyncMode === "auto_webhook") &&
                                membersMissingPaypalName.length > 0 && (
                                    <div className="text-[11px] leading-relaxed">
                                        <strong>Fehlende PayPal-Namen:</strong>{" "}
                                        {membersMissingPaypalName.map((m) => m.name).join(", ")}.{" "}
                                        Mitglieder können ihren PayPal-Namen selbst unter <em>Profil</em> oder direkt auf der{" "}
                                        <em>Kassen-Seite</em> hinterlegen (oder Admins unter <em>Mitglieder</em>).
                                    </div>
                                )}

                            {paymentSyncMode === "imap_legacy" && (
                                <p className="text-[11px] text-muted-foreground leading-relaxed">
                                    Ein- &amp; Auszahlungen werden über den persönlichen <code className="text-foreground">KP-...</code>-Code
                                    oder PayPal-Namen dem Mitglied zugeordnet. Für <strong>accountunabhängige Kassenbuchungen</strong> (z. B.
                                    externe Einzahlungen) nutze das Tag <code className="text-foreground font-bold">#KASSE</code>. Unbekannte
                                    Absender landen automatisch im Quarantäne-Banner zur 1-Klick-Prüfung.
                                </p>
                            )}

                            {paymentSyncMode === "auto_webhook" && (
                                <p className="text-[11px] text-muted-foreground leading-relaxed">
                                    Erfordert ein generiertes <strong>Webhook-Secret</strong> und vollständige <strong>PayPal-Namen</strong> aller
                                    Mitglieder. Unterstützt Einzahlungen, Auszahlungen, <code className="text-foreground">#KASSE</code> und
                                    Quarantäne für externe Zahlungen.
                                </p>
                            )}

                            {paymentSyncMode === "manual_confirm" && (
                                <p className="text-[11px] text-muted-foreground leading-relaxed">
                                    Mitglieder melden Einzahlungen per 1-Klick, der Kassenwart bestätigt sie auf der Kassen-Seite.
                                    Auszahlungen an Mitglieder und accountunabhängige Kassenbewegungen buchst du dort über{" "}
                                    <strong>„Buchung erfassen“</strong>.
                                </p>
                            )}
                        </div>

                        {paymentError && (
                            <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-300 flex items-center gap-2" role="alert">
                                <AlertTriangle className="h-4 w-4 text-red-400 shrink-0" />
                                <span>{paymentError}</span>
                            </div>
                        )}

                        <div className="pt-2 border-t border-white/10 flex flex-wrap items-center justify-between gap-3">
                            <span className="text-[11px] text-muted-foreground">
                                {isPaymentDirty
                                    ? "Ungespeicherte Änderungen — rechts klicken zum Übermitteln."
                                    : paymentSaved
                                        ? "Alle Finanz-Daten wurden erfolgreich aktualisiert."
                                        : "Alle Finanz-Daten sind mit der Datenbank synchronisiert."}
                            </span>
                            <SaveActionButton
                                type="submit"
                                saving={isSavingPayment}
                                saved={paymentSaved}
                                dirty={isPaymentDirty}
                                idleLabel="Finanz-Setup speichern"
                            />
                        </div>
                    </form>

                    {/* Neuen Verein gründen */}
                    <form onSubmit={handleCreateClub} className="pt-4 border-t border-white/10 space-y-2.5">
                        <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                            <Building2 className="h-3.5 w-3.5 text-primary" />
                            Aktiver Verein: <strong className="text-foreground">{club?.name}</strong>
                        </span>
                        <div className="flex flex-col sm:flex-row gap-2">
                            <input
                                type="text"
                                placeholder="Neuen Verein / Club gründen (Name)..."
                                value={newClubName}
                                onChange={(e) => {
                                    setNewClubName(e.target.value);
                                    setCreateClubError(null);
                                }}
                                className="flex-1 text-xs py-2"
                            />
                            <button
                                type="submit"
                                disabled={isCreatingClub || !newClubName.trim()}
                                className="min-h-[40px] px-4 py-2 rounded-xl bg-secondary hover:bg-white/15 border border-white/10 text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-40 cursor-pointer shrink-0"
                            >
                                {isCreatingClub ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                                {isCreatingClub ? "Erstelle..." : "Neuen Club anlegen"}
                            </button>
                        </div>
                        {createClubError && (
                            <p className="text-xs text-red-400 flex items-center gap-1.5" role="alert">
                                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                                <span>{createClubError}</span>
                            </p>
                        )}
                    </form>
                </div>
            )}

            {/* 4. Einladungslinks */}
            {activeTab === "invites" && <ClubInviteManager />}

            {/* 5. Hausregeln & Strafenkatalog */}
            {activeTab === "rules" && <ClubRulesetEditor />}
        </div>
    );
}
