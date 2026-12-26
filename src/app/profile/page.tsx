"use client";

import { useState, useEffect, useMemo } from "react";
import { Loader2, User, Save, KeyRound, ChevronDown, ChevronUp, ArrowLeft, Trash2, LogOut } from "lucide-react";
import { doc, getDoc, updateDoc, query } from "firebase/firestore";
import { reauthenticateWithCredential, EmailAuthProvider, updatePassword, signOut } from "firebase/auth";
import { httpsCallable } from "firebase/functions";
import { db, auth, functions } from "@/lib/firebase";
import { useAuth } from "@/contexts/AuthContext";
import { useClub } from "@/contexts/ClubContext";
import { useFirestoreQuery } from "@/hooks/useFirestoreQuery";
import { getMemberColorKey } from "@/lib/avatarColors";
import { useRouter } from "next/navigation";
import type { Member } from "@/types";
import { MemberAvatar } from "@/components/common/MemberAvatar";
import { AvatarPicker } from "@/components/profile/AvatarPicker";
import { AuthGuard } from "@/components/auth/AuthGuard";
import { DeleteConfirmationModal } from "@/components/common/DeleteConfirmationModal";

// ============================================
// COMPONENT
// ============================================

function ProfilePageContent() {
    const { user, logout } = useAuth();
    const { clubId, clubDoc, clubCollection } = useClub();
    const router = useRouter();

    const qClubMembers = useMemo(
        () => (clubId ? query(clubCollection("members")) : null),
        [clubId, clubCollection]
    );
    const { data: clubMembers } = useFirestoreQuery<Member>(qClubMembers);

    const usedColors = useMemo(() => {
        const map: Record<string, string[]> = {};
        clubMembers.forEach((m) => {
            if (m.id === user?.uid) return;
            const key = getMemberColorKey(m);
            if (!map[key]) map[key] = [];
            map[key].push(m.name);
        });
        return map;
    }, [clubMembers, user?.uid]);

    // --- State ---
    const [isLoading, setIsLoading] = useState(true);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [member, setMember] = useState<Member | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [successMessage, setSuccessMessage] = useState<string | null>(null);

    // --- Form State ---
    const [name, setName] = useState("");
    const [paypalName, setPaypalName] = useState("");
    const [paypalEmail, setPaypalEmail] = useState("");
    const [avatarIcon, setAvatarIcon] = useState("");
    const [avatarColor, setAvatarColor] = useState("indigo"); // color key, e.g. "lachs"
    const [showAvatarPicker, setShowAvatarPicker] = useState(false);

    // --- Password State ---
    const [showPasswordSection, setShowPasswordSection] = useState(false);
    const [currentPassword, setCurrentPassword] = useState("");
    const [newPassword, setNewPassword] = useState("");
    const [confirmPassword, setConfirmPassword] = useState("");
    const [passwordError, setPasswordError] = useState<string | null>(null);
    const [showDeleteAccountModal, setShowDeleteAccountModal] = useState(false);
    const [isDeletingAccount, setIsDeletingAccount] = useState(false);
    const [deleteAccountError, setDeleteAccountError] = useState<string | null>(null);

    // --- Fetch member data on mount ---
    useEffect(() => {
        const fetchMemberData = async () => {
            if (!user?.uid) {
                setError("Nicht eingeloggt");
                setIsLoading(false);
                return;
            }

            try {
                const docRef = clubDoc("members", user.uid);
                const docSnap = await getDoc(docRef);

                if (docSnap.exists()) {
                    const data = docSnap.data() as Member;
                    setMember({ ...data, id: docSnap.id });
                    setName(data.name || "");
                    setPaypalName(data.paypalName || "");
                    setPaypalEmail(data.paypalEmail || "");
                    setAvatarIcon(data.avatar?.icon || "");
                    setAvatarColor(getMemberColorKey({ id: docSnap.id, avatar: data.avatar }));
                } else {
                    setError("Profil nicht gefunden");
                }
            } catch (err) {
                console.error("Error fetching member data:", err);
                setError("Fehler beim Laden des Profils");
            } finally {
                setIsLoading(false);
            }
        };

        fetchMemberData();
    }, [user, clubId, clubDoc]);

    // --- Handlers ---
    const handleAvatarSelect = async (icon: string, bgColor: string) => {
        setAvatarIcon(icon);
        setAvatarColor(bgColor);

        if (!user?.uid) return;
        try {
            await updateDoc(clubDoc("members", user.uid), {
                avatar: { icon, bgColor },
            });
            if (clubId === "club_original") {
                await updateDoc(doc(db, "members", user.uid), { avatar: { icon, bgColor } }).catch(() => {});
            }
        } catch (err) {
            console.error("Error saving avatar color:", err);
        }
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();

        if (!user?.uid || !member) return;

        // Validation
        if (name.trim().length < 2) {
            setError("Name muss mindestens 2 Zeichen haben");
            return;
        }

        // Password validation if user wants to change password
        if (showPasswordSection && (currentPassword || newPassword || confirmPassword)) {
            if (!currentPassword) {
                setPasswordError("Aktuelles Passwort erforderlich");
                return;
            }
            if (newPassword.length < 6) {
                setPasswordError("Neues Passwort muss mindestens 6 Zeichen haben");
                return;
            }
            if (newPassword !== confirmPassword) {
                setPasswordError("Passwörter stimmen nicht überein");
                return;
            }
        }

        setIsSubmitting(true);
        setError(null);
        setPasswordError(null);

        try {
            const updatePayload = {
                name: name.trim(),
                paypalName: paypalName.trim(),
                paypalEmail: paypalEmail.trim().toLowerCase(),
                avatar: {
                    icon: avatarIcon,
                    bgColor: avatarColor,
                },
            };
            await updateDoc(clubDoc("members", user.uid), updatePayload);
            if (clubId === "club_original") {
                await updateDoc(doc(db, "members", user.uid), updatePayload).catch(() => {});
            }

            // Handle password change if requested
            if (showPasswordSection && currentPassword && newPassword) {
                const currentUser = auth.currentUser;
                if (currentUser && currentUser.email) {
                    const credential = EmailAuthProvider.credential(currentUser.email, currentPassword);
                    await reauthenticateWithCredential(currentUser, credential);
                    await updatePassword(currentUser, newPassword);
                }
                // Clear password fields on success
                setCurrentPassword("");
                setNewPassword("");
                setConfirmPassword("");
                setShowPasswordSection(false);
            }

            setSuccessMessage("Profil erfolgreich aktualisiert");
            setTimeout(() => setSuccessMessage(null), 3000);
        } catch (err: unknown) {
            console.error("Error updating profile:", err);

            if (err instanceof Error) {
                if (err.message.includes("wrong-password") || err.message.includes("invalid-credential")) {
                    setPasswordError("Aktuelles Passwort ist falsch");
                } else if (err.message.includes("requires-recent-login")) {
                    setPasswordError("Bitte melde dich erneut an und versuche es noch einmal");
                } else {
                    setError("Fehler beim Speichern: " + err.message);
                }
            } else {
                setError("Fehler beim Speichern");
            }
        } finally {
            setIsSubmitting(false);
        }
    };

    // --- Render ---
    if (isLoading) {
        return (
            <div className="flex flex-col items-center justify-center py-20 text-muted-foreground">
                <Loader2 className="h-10 w-10 animate-spin mb-2" />
                <p>Profil laden...</p>
            </div>
        );
    }

    if (error && !member) {
        return (
            <div className="flex flex-col items-center justify-center py-20">
                <div className="p-6 rounded-2xl bg-red-500/10 text-red-500 text-center">
                    <p className="font-bold mb-2">Fehler</p>
                    <p>{error}</p>
                </div>
            </div>
        );
    }

    return (
        <div className="space-y-6 animate-in fade-in slide-in-from-bottom-5 duration-700">
            {/* Header */}
            <div className="flex items-center justify-between gap-4">
                <div className="flex items-center gap-4 min-w-0">
                    <button
                        onClick={() => router.back()}
                        className="hidden xl:flex p-2 hover:bg-muted rounded-xl transition-colors"
                    >
                        <ArrowLeft className="h-5 w-5" />
                    </button>
                    <div className="min-w-0">
                        <h1 className="text-2xl font-bold flex items-center gap-2">
                            <User className="h-6 w-6 text-primary shrink-0" />
                            <span className="truncate">Mein Profil</span>
                        </h1>
                        <p className="text-sm text-muted-foreground">Bearbeite deine persönlichen Daten</p>
                    </div>
                </div>
                <button
                    type="button"
                    onClick={() => logout()}
                    className="inline-flex items-center gap-2 rounded-xl border border-red-500/25 bg-red-500/10 px-3.5 py-2 text-red-400 hover:bg-red-500/20 transition-colors shrink-0 cursor-pointer"
                >
                    <LogOut className="h-4 w-4 shrink-0" />
                    <span className="text-sm font-semibold">Abmelden</span>
                </button>
            </div>

            {/* Main Content Card */}
            <div className="bg-card border rounded-2xl shadow-sm overflow-hidden">
                <form onSubmit={handleSubmit}>
                    {/* Avatar Section */}
                    <div className="p-8 border-b bg-gradient-to-br from-primary/5 to-transparent">
                        <div className="flex flex-col sm:flex-row items-center gap-6">
                            <MemberAvatar
                                member={{ id: user?.uid, avatar: { icon: avatarIcon, bgColor: avatarColor }, name }}
                                size="lg"
                                className="h-24 w-24 text-4xl"
                            />
                            <div className="text-center sm:text-left">
                                <h2 className="text-xl font-bold">{name || "Dein Name"}</h2>
                                <p className="text-sm text-muted-foreground mb-3">{user?.email}</p>
                                <button
                                    type="button"
                                    onClick={() => setShowAvatarPicker(true)}
                                    className="px-4 py-2 rounded-xl bg-primary/10 text-primary hover:bg-primary/20 font-medium text-sm transition-colors"
                                >
                                    Avatar ändern
                                </button>
                            </div>
                        </div>
                    </div>

                    {/* Form Fields */}
                    <div className="p-6 sm:p-8 space-y-6">
                        {/* Name Field */}
                        <div className="space-y-2">
                            <label className="text-sm font-bold text-muted-foreground uppercase tracking-wider">
                                Name
                            </label>
                            <input
                                type="text"
                                value={name}
                                onChange={(e) => setName(e.target.value)}
                                className="w-full p-4 rounded-xl border bg-background text-base focus:ring-2 focus:ring-primary/20 outline-none transition-all font-semibold"
                                placeholder="Dein Name"
                                required
                                minLength={2}
                            />
                        </div>

                        {/* Email Display (read-only) */}
                        <div className="space-y-2">
                            <label className="text-sm font-bold text-muted-foreground uppercase tracking-wider">
                                E-Mail
                            </label>
                            <div className="w-full p-4 rounded-xl border bg-muted/50 text-base text-muted-foreground">
                                {user?.email || "—"}
                            </div>
                            <p className="text-xs text-muted-foreground">
                                Die E-Mail-Adresse ist mit deinem Login verknüpft und kann hier nicht geändert werden.
                            </p>
                        </div>

                        {/* PayPal Data (Self-Service for automatic treasury matching) */}
                        <div className="grid sm:grid-cols-2 gap-4 pt-2 border-t border-border/50">
                            <div className="space-y-2">
                                <label className="text-sm font-bold text-primary uppercase tracking-wider">
                                    PayPal-Name (Anzeigename)
                                </label>
                                <input
                                    type="text"
                                    value={paypalName}
                                    onChange={(e) => setPaypalName(e.target.value)}
                                    className="w-full p-4 rounded-xl border bg-background text-base focus:ring-2 focus:ring-primary/20 outline-none transition-all font-medium"
                                    placeholder="z.B. Max Mustermann"
                                />
                                <p className="text-xs text-muted-foreground">
                                    Exakter Vor- und Nachname wie bei PayPal — wichtig für automatische Ein- &amp; Auszahlungen.
                                </p>
                            </div>
                            <div className="space-y-2">
                                <label className="text-sm font-bold text-muted-foreground uppercase tracking-wider">
                                    PayPal-E-Mail (optional)
                                </label>
                                <input
                                    type="email"
                                    value={paypalEmail}
                                    onChange={(e) => setPaypalEmail(e.target.value)}
                                    className="w-full p-4 rounded-xl border bg-background text-base focus:ring-2 focus:ring-primary/20 outline-none transition-all"
                                    placeholder="Falls abweichend von Login-E-Mail"
                                />
                                <p className="text-xs text-muted-foreground">
                                    Zusätzlicher Fallback für den automatischen PayPal-Abgleich.
                                </p>
                            </div>
                        </div>

                        {/* Password Change Section */}
                        <div className="space-y-4">
                            <button
                                type="button"
                                onClick={() => setShowPasswordSection(!showPasswordSection)}
                                className="flex items-center gap-2 text-sm font-bold text-muted-foreground hover:text-foreground transition-colors"
                            >
                                <KeyRound className="h-4 w-4" />
                                Passwort ändern
                                {showPasswordSection ? (
                                    <ChevronUp className="h-4 w-4" />
                                ) : (
                                    <ChevronDown className="h-4 w-4" />
                                )}
                            </button>

                            {showPasswordSection && (
                                <div className="space-y-4 p-6 rounded-xl bg-muted/30 border">
                                    <div className="space-y-2">
                                        <label className="text-sm font-bold text-muted-foreground uppercase tracking-wider">
                                            Aktuelles Passwort
                                        </label>
                                        <input
                                            type="password"
                                            value={currentPassword}
                                            onChange={(e) => setCurrentPassword(e.target.value)}
                                            className="w-full p-4 rounded-xl border bg-background text-base focus:ring-2 focus:ring-primary/20 outline-none transition-all"
                                            placeholder="••••••••"
                                        />
                                    </div>
                                    <div className="grid sm:grid-cols-2 gap-4">
                                        <div className="space-y-2">
                                            <label className="text-sm font-bold text-muted-foreground uppercase tracking-wider">
                                                Neues Passwort
                                            </label>
                                            <input
                                                type="password"
                                                value={newPassword}
                                                onChange={(e) => setNewPassword(e.target.value)}
                                                className="w-full p-4 rounded-xl border bg-background text-base focus:ring-2 focus:ring-primary/20 outline-none transition-all"
                                                placeholder="Min. 6 Zeichen"
                                            />
                                        </div>
                                        <div className="space-y-2">
                                            <label className="text-sm font-bold text-muted-foreground uppercase tracking-wider">
                                                Passwort bestätigen
                                            </label>
                                            <input
                                                type="password"
                                                value={confirmPassword}
                                                onChange={(e) => setConfirmPassword(e.target.value)}
                                                className="w-full p-4 rounded-xl border bg-background text-base focus:ring-2 focus:ring-primary/20 outline-none transition-all"
                                                placeholder="Wiederholen"
                                            />
                                        </div>
                                    </div>
                                    {passwordError && (
                                        <div className="p-3 rounded-xl bg-red-500/10 text-red-500 text-sm">
                                            {passwordError}
                                        </div>
                                    )}
                                </div>
                            )}
                        </div>

                        {/* Error/Success Display */}
                        {error && (
                            <div className="p-4 rounded-xl bg-red-500/10 text-red-500">
                                {error}
                            </div>
                        )}
                        {successMessage && (
                            <div className="p-4 rounded-xl bg-green-500/10 text-green-500 font-medium">
                                ✓ {successMessage}
                            </div>
                        )}
                    </div>

                    {/* Action Buttons */}
                    <div className="p-6 sm:p-8 border-t bg-muted/20 flex flex-col sm:flex-row gap-3">
                        <button
                            type="button"
                            onClick={() => router.back()}
                            disabled={isSubmitting}
                            className="flex-1 px-6 py-4 rounded-xl border bg-background hover:bg-muted font-bold transition-all disabled:opacity-50"
                        >
                            Abbrechen
                        </button>
                        <button
                            type="submit"
                            disabled={isSubmitting || !name.trim()}
                            className="flex-1 px-6 py-4 rounded-xl bg-primary text-primary-foreground hover:bg-primary/90 font-bold flex items-center justify-center gap-2 transition-all disabled:opacity-50"
                        >
                            {isSubmitting ? (
                                <>
                                    <Loader2 className="h-5 w-5 animate-spin" />
                                    Speichern...
                                </>
                            ) : (
                                <>
                                    <Save className="h-5 w-5" />
                                    Änderungen speichern
                                </>
                            )}
                        </button>
                    </div>
                </form>
            </div>

            {/* Avatar Picker Modal */}
            {showAvatarPicker && (
                <AvatarPicker
                    currentIcon={avatarIcon}
                    currentColor={avatarColor}
                    memberName={name}
                    usedColors={usedColors}
                    onSelect={handleAvatarSelect}
                    onClose={() => setShowAvatarPicker(false)}
                />
            )}

            {/* Danger Zone: Delete Own Account */}
            <div className="mt-8 bg-card border border-red-500/20 rounded-3xl p-6 sm:p-8 space-y-4">
                <div className="space-y-1">
                    <h2 className="text-lg font-bold text-red-400">Eigenen Account löschen</h2>
                    <p className="text-xs sm:text-sm text-muted-foreground">
                        Entfernt dein persönliches KANPAI-Konto sowie deine Mitgliedschaften aus allen Vereinen dauerhaft. Andere Nutzer oder Admins können deinen Account nicht löschen.
                    </p>
                </div>

                {deleteAccountError && (
                    <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-400">
                        {deleteAccountError}
                    </div>
                )}

                <button
                    type="button"
                    disabled={isDeletingAccount}
                    onClick={() => {
                        setDeleteAccountError(null);
                        setShowDeleteAccountModal(true);
                    }}
                    className="px-5 py-3 rounded-xl bg-red-500/15 hover:bg-red-500/25 border border-red-500/30 text-red-300 text-sm font-bold inline-flex items-center gap-2 transition-colors disabled:opacity-50 cursor-pointer"
                >
                    {isDeletingAccount ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                    {isDeletingAccount ? "Konto wird gelöscht..." : "Mein Konto dauerhaft löschen"}
                </button>
            </div>

            <DeleteConfirmationModal
                isOpen={showDeleteAccountModal}
                onClose={() => setShowDeleteAccountModal(false)}
                onConfirm={async () => {
                    setIsDeletingAccount(true);
                    setDeleteAccountError(null);
                    try {
                        const fn = httpsCallable<undefined, { success: boolean }>(functions, "deleteOwnAccount");
                        await fn();
                        await signOut(auth).catch(() => {});
                        router.push("/");
                    } catch (err: any) {
                        setDeleteAccountError(err?.message || "Account konnte nicht gelöscht werden.");
                        setShowDeleteAccountModal(false);
                    } finally {
                        setIsDeletingAccount(false);
                    }
                }}
                title="Eigenen Account unwiderruflich löschen?"
                description="Dein KANPAI-Login und alle deine Vereins-Mitgliedschaften werden dauerhaft gelöscht. Dieser Schritt kann nicht rückgängig gemacht werden."
            />
        </div>
    );
}

export default function ProfilePage() {
    return (
        <AuthGuard>
            <ProfilePageContent />
        </AuthGuard>
    );
}
