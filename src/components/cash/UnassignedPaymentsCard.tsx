"use client";

import React, { useMemo, useState } from "react";
import { doc, updateDoc, deleteDoc, serverTimestamp } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useClub } from "@/contexts/ClubContext";
import { useAuth } from "@/contexts/AuthContext";
import { useAllLedgers } from "@/hooks/useLedger";
import { reconcileMemberBalance } from "@/lib/reconciliation";
import { triggerHaptic } from "@/lib/haptics";
import type { LedgerEntry, Member } from "@/types";
import { AlertTriangle, Check, Building2, Loader2, UserCheck, Trash2 } from "lucide-react";

interface UnassignedPaymentsCardProps {
    members: Member[];
    canManage: boolean;
}

export function UnassignedPaymentsCard({ members, canManage }: UnassignedPaymentsCardProps) {
    const { user } = useAuth();
    const { clubId, clubDoc } = useClub();
    const { entries: allLedgers } = useAllLedgers();

    const [selectedMemberByEntry, setSelectedMemberByEntry] = useState<Record<string, string>>({});
    const [processingId, setProcessingId] = useState<string | null>(null);
    const [errorMsg, setErrorMsg] = useState<string | null>(null);

    const reviewEntries = useMemo(() => {
        return allLedgers
            .filter((e) => e.needsReview === true || e.assignmentStatus === "unassigned_review")
            .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    }, [allLedgers]);

    if (reviewEntries.length === 0) {
        return null;
    }

    const formatDateLabel = (dateStr?: string) => {
        if (!dateStr) return "–";
        const d = new Date(dateStr);
        if (isNaN(d.getTime())) return "–";
        return d.toLocaleDateString("de-DE", {
            day: "2-digit",
            month: "2-digit",
            year: "2-digit",
            hour: "2-digit",
            minute: "2-digit",
        });
    };

    const handleAssignMember = async (entry: LedgerEntry) => {
        const targetMemberId = selectedMemberByEntry[entry.id];
        if (!canManage || !targetMemberId || processingId) return;

        const targetMember = members.find((m) => m.id === targetMemberId);
        if (!targetMember) return;

        setProcessingId(entry.id);
        setErrorMsg(null);
        triggerHaptic("success");

        try {
            const directionLabel = entry.amount >= 0 ? "Einzahlung von" : "Auszahlung an";
            const updatedDescription = `PayPal ${directionLabel} ${targetMember.name} (manuell zugeordnet)`;
            const patch = {
                userId: targetMemberId,
                description: updatedDescription,
                assignmentStatus: "matched" as const,
                needsReview: false,
                reassignedBy: user?.uid || "admin",
                reassignedAt: serverTimestamp(),
            };

            await updateDoc(clubDoc("ledger_entries", entry.id), patch);
            if (clubId === "club_original") {
                await updateDoc(doc(db, "ledger_entries", entry.id), patch).catch(() => {});
            }

            reconcileMemberBalance(targetMemberId, clubId).catch(console.error);
        } catch (err) {
            console.error("Error assigning quarantined payment:", err);
            setErrorMsg("Zuordnung fehlgeschlagen. Bitte erneut versuchen.");
        } finally {
            setProcessingId(null);
        }
    };

    const handleConfirmSystem = async (entry: LedgerEntry) => {
        if (!canManage || processingId) return;

        setProcessingId(entry.id);
        setErrorMsg(null);
        triggerHaptic("tap");

        try {
            const label = entry.amount >= 0 ? "Kassen-Einzahlung (bestätigt)" : "Kassen-Auszahlung (bestätigt)";
            const counterparty = entry.rawCounterparty ? ` (${entry.rawCounterparty})` : "";
            const patch = {
                userId: "system",
                description: `${label}${counterparty}`,
                assignmentStatus: "system_intentional" as const,
                needsReview: false,
                reassignedBy: user?.uid || "admin",
                reassignedAt: serverTimestamp(),
            };

            await updateDoc(clubDoc("ledger_entries", entry.id), patch);
            if (clubId === "club_original") {
                await updateDoc(doc(db, "ledger_entries", entry.id), patch).catch(() => {});
            }
        } catch (err) {
            console.error("Error confirming system payment:", err);
            setErrorMsg("Bestätigung fehlgeschlagen. Bitte erneut versuchen.");
        } finally {
            setProcessingId(null);
        }
    };

    const handleDeleteEntry = async (entry: LedgerEntry) => {
        if (!canManage || processingId) return;
        if (
            !window.confirm(
                `Möchtest du diese unzugeordnete Buchung (${entry.amount.toFixed(2)} €) wirklich dauerhaft löschen? Sie wird aus Kasse und Verlauf entfernt.`
            )
        ) {
            return;
        }

        setProcessingId(entry.id);
        setErrorMsg(null);
        triggerHaptic("tap");

        try {
            await deleteDoc(clubDoc("ledger_entries", entry.id));
            if (clubId === "club_original") {
                await deleteDoc(doc(db, "ledger_entries", entry.id)).catch(() => {});
            }
        } catch (err) {
            console.error("Error deleting quarantined payment:", err);
            setErrorMsg("Löschen fehlgeschlagen. Bitte erneut versuchen.");
        } finally {
            setProcessingId(null);
        }
    };

    return (
        <div className="rounded-3xl border border-amber-500/40 bg-amber-500/10 p-4 sm:p-5 space-y-4 max-w-full overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-base font-bold text-amber-200">
                    <AlertTriangle className="h-5 w-5 text-amber-400 shrink-0" />
                    Unzugeordnete Zahlungen prüfen ({reviewEntries.length})
                </div>
                <span className="text-[11px] text-amber-200/80">
                    PayPal-Stand stimmt bereits — Mitgliederguthaben erst nach Zuordnung betroffen
                </span>
            </div>

            {errorMsg && (
                <div className="rounded-xl border border-red-500/30 bg-red-500/15 px-3 py-2 text-xs text-red-300 font-medium">
                    {errorMsg}
                </div>
            )}

            <div className="space-y-2.5">
                {reviewEntries.map((entry) => {
                    const isBusy = processingId === entry.id;
                    const isPositive = entry.amount >= 0;
                    const selectedMemberId = selectedMemberByEntry[entry.id] || "";

                    return (
                        <div
                            key={entry.id}
                            className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 px-4 py-3.5 rounded-2xl bg-black/30 border border-white/10"
                        >
                            <div className="min-w-0 space-y-1">
                                <div className="flex flex-wrap items-center gap-2">
                                    <span
                                        className={`text-sm font-black ${
                                            isPositive ? "text-emerald-400" : "text-red-400"
                                        }`}
                                    >
                                        {isPositive ? "+" : ""}
                                        {entry.amount.toFixed(2)} €
                                    </span>
                                    <span className="text-xs font-bold text-[#F5F0EB] truncate">
                                        {entry.rawCounterparty || "Unbekannter Kontakt"}
                                    </span>
                                    <span className="text-[11px] text-muted-foreground">
                                        • {formatDateLabel(entry.date)}
                                    </span>
                                </div>
                                <div className="text-xs text-muted-foreground truncate" title={entry.description}>
                                    {entry.description}
                                </div>
                            </div>

                            {canManage ? (
                                <div className="flex flex-wrap items-center gap-2 shrink-0">
                                    <select
                                        value={selectedMemberId}
                                        onChange={(e) =>
                                            setSelectedMemberByEntry((prev) => ({
                                                ...prev,
                                                [entry.id]: e.target.value,
                                            }))
                                        }
                                        disabled={isBusy}
                                        className="min-h-[44px] rounded-xl border border-white/15 bg-background px-3 py-2 text-xs font-medium flex-1 sm:flex-initial sm:min-w-[170px]"
                                        aria-label="Mitglied auswählen"
                                    >
                                        <option value="">Mitglied wählen...</option>
                                        {members.map((m) => (
                                            <option key={m.id} value={m.id}>
                                                {m.name}
                                            </option>
                                        ))}
                                    </select>

                                    <button
                                        type="button"
                                        disabled={isBusy || !selectedMemberId}
                                        onClick={() => handleAssignMember(entry)}
                                        className="min-h-[44px] px-3.5 py-2 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                                    >
                                        {isBusy ? (
                                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                        ) : (
                                            <UserCheck className="h-3.5 w-3.5" />
                                        )}
                                        Zuweisen
                                    </button>

                                    <button
                                        type="button"
                                        disabled={isBusy}
                                        onClick={() => handleConfirmSystem(entry)}
                                        className="min-h-[44px] px-3 py-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                                        title="Als accountunabhängige Kassenbuchung bestätigen (z.B. externe Spende oder Bestellung)"
                                    >
                                        {isBusy ? (
                                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                        ) : (
                                            <Building2 className="h-3.5 w-3.5" />
                                        )}
                                        Kasse (Extern)
                                    </button>

                                    <button
                                        type="button"
                                        disabled={isBusy}
                                        onClick={() => handleDeleteEntry(entry)}
                                        className="min-h-[44px] min-w-[44px] flex items-center justify-center p-2 rounded-xl bg-white/5 hover:bg-red-500/20 text-muted-foreground hover:text-red-400 cursor-pointer disabled:opacity-40"
                                        title="Fehlbuchung / Duplikat löschen"
                                        aria-label="Buchung löschen"
                                    >
                                        <Trash2 className="h-4 w-4" />
                                    </button>
                                </div>
                            ) : (
                                <span className="inline-flex items-center gap-1 text-xs text-amber-300/90 font-medium">
                                    <Check className="h-3.5 w-3.5" />
                                    Wartet auf Kassenwart
                                </span>
                            )}
                        </div>
                    );
                })}
            </div>
        </div>
    );
}
