"use client";

import React, { useState } from "react";
import { addDoc, collection, serverTimestamp } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useClub } from "@/contexts/ClubContext";
import { useAuth } from "@/contexts/AuthContext";
import { reconcileMemberBalance } from "@/lib/reconciliation";
import { triggerHaptic } from "@/lib/haptics";
import type { Member } from "@/types";
import {
    X,
    ArrowDownLeft,
    ArrowUpRight,
    Building2,
    AlertTriangle,
    Loader2,
    Check
} from "lucide-react";

interface ManualTransactionModalProps {
    members: Member[];
    onClose: () => void;
}

type BookingMode =
    | "member_deposit"
    | "member_withdrawal"
    | "system_deposit"
    | "system_withdrawal";

export function ManualTransactionModal({ members, onClose }: ManualTransactionModalProps) {
    const { user } = useAuth();
    const { clubId, club, clubCollection } = useClub();

    const syncMode =
        club?.paymentConfig?.paymentSyncMode ||
        (clubId === "club_original" ? "imap_legacy" : "manual_confirm");
    const isAutoSync = syncMode === "imap_legacy" || syncMode === "auto_webhook";

    const [mode, setMode] = useState<BookingMode>("member_withdrawal");
    const [memberId, setMemberId] = useState<string>("");
    const [amountInput, setAmountInput] = useState<string>("");
    const [description, setDescription] = useState<string>("");
    const [date, setDate] = useState<string>(new Date().toISOString().split("T")[0]);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const isMemberMode = mode === "member_deposit" || mode === "member_withdrawal";
    const isDeposit = mode === "member_deposit" || mode === "system_deposit";

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setError(null);

        const parsed = parseFloat(amountInput.replace(",", "."));
        if (isNaN(parsed) || parsed <= 0) {
            setError("Bitte gib einen gültigen Betrag größer 0 € ein.");
            return;
        }
        if (isMemberMode && !memberId) {
            setError("Bitte wähle ein Mitglied aus.");
            return;
        }
        if (!description.trim()) {
            setError("Bitte gib einen Verwendungszweck / eine Beschreibung an.");
            return;
        }

        setIsSubmitting(true);
        try {
            const rounded = Math.round(parsed * 100) / 100;
            const signedAmount = isDeposit ? rounded : -rounded;
            const targetUserId = isMemberMode ? memberId : "system";
            const ledgerType = isDeposit ? "paypal_deposit" : "paypal_withdrawal";
            const effectiveDateIso = new Date(`${date}T12:00:00.000Z`).toISOString();

            const payload = {
                userId: targetUserId,
                amount: signedAmount,
                type: ledgerType,
                description: description.trim(),
                date: effectiveDateIso,
                createdAt: serverTimestamp(),
                assignmentStatus: isMemberMode ? ("matched" as const) : ("system_intentional" as const),
                needsReview: false,
                source: "manual_treasurer" as const,
                reassignedBy: user?.uid || "admin",
            };

            await addDoc(clubCollection("ledger_entries"), payload);
            if (clubId === "club_original") {
                await addDoc(collection(db, "ledger_entries"), payload).catch(() => {});
            }

            if (isMemberMode) {
                reconcileMemberBalance(memberId, clubId).catch(console.error);
            }

            triggerHaptic("success");
            onClose();
        } catch (err) {
            console.error("Error creating manual transaction:", err);
            setError("Buchung konnte nicht gespeichert werden.");
        } finally {
            setIsSubmitting(false);
        }
    };

    const modeOptions: { id: BookingMode; label: string; sub: string; icon: React.ReactNode }[] = [
        {
            id: "member_withdrawal",
            label: "Auszahlung an Mitglied",
            sub: "Guthaben − / Kasse −",
            icon: <ArrowUpRight className="h-4 w-4 text-red-400" />,
        },
        {
            id: "member_deposit",
            label: "Einzahlung von Mitglied",
            sub: "Guthaben + / Kasse +",
            icon: <ArrowDownLeft className="h-4 w-4 text-emerald-400" />,
        },
        {
            id: "system_deposit",
            label: "Kassen-Einzahlung (Extern)",
            sub: "Accountunabhängig +",
            icon: <Building2 className="h-4 w-4 text-emerald-400" />,
        },
        {
            id: "system_withdrawal",
            label: "Kassen-Auszahlung (Extern)",
            sub: "Accountunabhängig −",
            icon: <Building2 className="h-4 w-4 text-red-400" />,
        },
    ];

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in duration-200">
            <div className="relative w-full max-w-lg rounded-2xl border border-border bg-card p-6 shadow-2xl max-h-[90dvh] overflow-y-auto">
                <button
                    type="button"
                    onClick={onClose}
                    disabled={isSubmitting}
                    className="absolute right-4 top-4 rounded-full p-1.5 text-muted-foreground hover:bg-muted cursor-pointer"
                    aria-label="Schließen"
                >
                    <X className="h-4 w-4" />
                </button>

                <div className="mb-5">
                    <h2 className="text-xl font-bold">Manuelle Kassenbuchung</h2>
                    <p className="text-xs text-muted-foreground mt-1">
                        Einzahlungen, Auszahlungen an Mitglieder oder accountunabhängige Kassenbewegungen erfassen.
                    </p>
                </div>

                {isAutoSync && (
                    <div className="mb-4 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-200 flex items-start gap-2">
                        <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
                        <span>
                            <strong>Doppelbuchungs-Schutz:</strong> In diesem Verein werden PayPal-Transaktionen automatisch
                            synchronisiert. Nutze manuelle Buchungen hier nur für <strong>Barzahlungen</strong> oder
                            nachweislich nicht synchronisierte Buchungen.
                        </span>
                    </div>
                )}

                <form onSubmit={handleSubmit} className="space-y-4">
                    {/* Booking Type Grid */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {modeOptions.map((opt) => {
                            const active = mode === opt.id;
                            return (
                                <button
                                    key={opt.id}
                                    type="button"
                                    onClick={() => {
                                        setMode(opt.id);
                                        setError(null);
                                    }}
                                    className={`p-3 rounded-xl border text-left transition-all cursor-pointer flex items-start gap-2.5 ${
                                        active
                                            ? "border-primary bg-primary/15"
                                            : "border-white/10 bg-black/20 hover:bg-white/5"
                                    }`}
                                >
                                    <span className="mt-0.5 shrink-0">{opt.icon}</span>
                                    <div className="min-w-0">
                                        <div className="text-xs font-bold truncate">{opt.label}</div>
                                        <div className="text-[10px] text-muted-foreground">{opt.sub}</div>
                                    </div>
                                </button>
                            );
                        })}
                    </div>

                    {isMemberMode && (
                        <div className="space-y-1.5">
                            <label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                                Mitglied *
                            </label>
                            <select
                                value={memberId}
                                onChange={(e) => setMemberId(e.target.value)}
                                required
                                className="w-full rounded-xl border border-input bg-background px-3 py-2.5 text-sm"
                            >
                                <option value="" disabled>
                                    Mitglied auswählen...
                                </option>
                                {members.map((m) => (
                                    <option key={m.id} value={m.id}>
                                        {m.name}
                                    </option>
                                ))}
                            </select>
                        </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="space-y-1.5">
                            <label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                                Betrag (€) *
                            </label>
                            <input
                                type="text"
                                inputMode="decimal"
                                value={amountInput}
                                onChange={(e) => setAmountInput(e.target.value.replace(/[^0-9.,]/g, ""))}
                                placeholder="50.00"
                                required
                                className="w-full rounded-xl border border-input bg-background px-3 py-2.5 text-sm font-bold"
                            />
                        </div>
                        <div className="space-y-1.5">
                            <label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                                Datum *
                            </label>
                            <input
                                type="date"
                                value={date}
                                onChange={(e) => setDate(e.target.value)}
                                required
                                className="w-full rounded-xl border border-input bg-background px-3 py-2.5 text-sm"
                            />
                        </div>
                    </div>

                    <div className="space-y-1.5">
                        <label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                            Beschreibung / Zweck *
                        </label>
                        <input
                            type="text"
                            value={description}
                            onChange={(e) => setDescription(e.target.value)}
                            placeholder={
                                mode === "member_withdrawal"
                                    ? "z.B. Wichtel Trikotzuschuss (bar / PayPal)"
                                    : mode === "system_deposit"
                                    ? "z.B. Externe Spende / Pfandgeld"
                                    : "z.B. Bar-Einzahlung Beitrag"
                            }
                            required
                            className="w-full rounded-xl border border-input bg-background px-3 py-2.5 text-sm"
                        />
                    </div>

                    {error && (
                        <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-400">
                            {error}
                        </div>
                    )}

                    <div className="flex gap-2.5 pt-2">
                        <button
                            type="button"
                            onClick={onClose}
                            disabled={isSubmitting}
                            className="min-h-[44px] flex-1 py-2.5 rounded-xl border border-input bg-background hover:bg-muted text-sm font-semibold cursor-pointer disabled:opacity-50"
                        >
                            Abbrechen
                        </button>
                        <button
                            type="submit"
                            disabled={isSubmitting}
                            className="min-h-[44px] flex-1 py-2.5 rounded-xl bg-primary text-primary-foreground hover:bg-primary/90 text-sm font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                            {isSubmitting ? (
                                <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                                <Check className="h-4 w-4" />
                            )}
                            {isSubmitting ? "Buche..." : "Buchung speichern"}
                        </button>
                    </div>
                </form>
            </div>
        </div>
    );
}
