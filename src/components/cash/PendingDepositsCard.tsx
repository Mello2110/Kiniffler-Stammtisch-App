"use client";

import React, { useMemo, useState } from "react";
import { query, orderBy, updateDoc, addDoc, collection, serverTimestamp } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useFirestoreQuery } from "@/hooks/useFirestoreQuery";
import { useClub } from "@/contexts/ClubContext";
import { useAuth } from "@/contexts/AuthContext";
import { triggerHaptic } from "@/lib/haptics";
import { reconcileMemberBalance } from "@/lib/reconciliation";
import type { Member, PendingDeposit } from "@/types";
import { Check, X, Clock, Loader2 } from "lucide-react";

interface PendingDepositsCardProps {
    members: Member[];
    canManage: boolean;
}

export function PendingDepositsCard({ members, canManage }: PendingDepositsCardProps) {
    const { user } = useAuth();
    const { clubId, clubCollection, clubDoc } = useClub();
    const [processingId, setProcessingId] = useState<string | null>(null);
    const [errorMsg, setErrorMsg] = useState<string | null>(null);
    const [editedAmounts, setEditedAmounts] = useState<Record<string, string>>({});

    const qAllDeposits = useMemo(
        () =>
            clubId
                ? query(
                      clubCollection("pending_deposits"),
                      orderBy("createdAt", "desc")
                  )
                : null,
        [clubId, clubCollection]
    );
    const { data: allDeposits } = useFirestoreQuery<PendingDeposit>(qAllDeposits);

    const pendingDeposits = useMemo(
        () => (allDeposits || []).filter((d) => d.status === "pending"),
        [allDeposits]
    );

    // Wenn es keine offenen Meldungen gibt, bleibt /cash komplett aufgeräumt (für club_original 100% unverändert)
    if (pendingDeposits.length === 0) {
        return null;
    }

    const resolveEffectiveAmount = (dep: PendingDeposit): number => {
        const raw = editedAmounts[dep.id];
        if (raw === undefined) return dep.amount;
        const parsed = parseFloat(raw.replace(",", "."));
        if (isNaN(parsed) || parsed <= 0) return NaN;
        return Math.round(parsed * 100) / 100;
    };

    const handleApprove = async (dep: PendingDeposit) => {
        if (!canManage || processingId) return;

        const effectiveAmount = resolveEffectiveAmount(dep);
        if (isNaN(effectiveAmount) || effectiveAmount <= 0) {
            setErrorMsg("Bitte einen gültigen Betrag größer 0 € eingeben.");
            return;
        }

        setProcessingId(dep.id);
        setErrorMsg(null);
        triggerHaptic("success");
        try {
            const memberName =
                members.find((m) => m.id === dep.userId)?.name || dep.memberName || "Mitglied";
            const nowIso = new Date().toISOString();
            const wasCorrected = Math.abs(effectiveAmount - dep.amount) >= 0.01;
            const correctionNote = wasCorrected
                ? ` — korrigiert von ${dep.amount.toFixed(2)} €`
                : "";

            const ledgerPayload = {
                userId: dep.userId,
                amount: effectiveAmount,
                type: "paypal_deposit" as const,
                description: `Einzahlung bestätigt (${dep.referenceToken || memberName})${correctionNote}`,
                date: nowIso,
                createdAt: serverTimestamp(),
                linkedDocId: dep.id,
                assignmentStatus: "matched" as const,
                needsReview: false,
                source: "manual_confirm" as const,
            };

            await addDoc(clubCollection("ledger_entries"), ledgerPayload);
            if (clubId === "club_original") {
                await addDoc(collection(db, "ledger_entries"), ledgerPayload).catch(() => {});
            }

            await updateDoc(clubDoc("pending_deposits", dep.id), {
                status: "approved",
                approvedAmount: effectiveAmount,
                resolvedAt: serverTimestamp(),
                resolvedBy: user?.uid || "admin",
            });

            setEditedAmounts((prev) => {
                const next = { ...prev };
                delete next[dep.id];
                return next;
            });

            reconcileMemberBalance(dep.userId, clubId).catch(console.error);
        } catch (err) {
            console.error("Error approving pending deposit:", err);
            setErrorMsg("Freigabe fehlgeschlagen. Bitte erneut versuchen.");
        } finally {
            setProcessingId(null);
        }
    };

    const handleReject = async (dep: PendingDeposit) => {
        if (!canManage || processingId) return;
        setProcessingId(dep.id);
        setErrorMsg(null);
        triggerHaptic("tap");
        try {
            await updateDoc(clubDoc("pending_deposits", dep.id), {
                status: "rejected",
                resolvedAt: serverTimestamp(),
                resolvedBy: user?.uid || "admin",
            });
            setEditedAmounts((prev) => {
                const next = { ...prev };
                delete next[dep.id];
                return next;
            });
        } catch (err) {
            console.error("Error rejecting pending deposit:", err);
            setErrorMsg("Ablehnung fehlgeschlagen. Bitte erneut versuchen.");
        } finally {
            setProcessingId(null);
        }
    };

    const formatCreatedAt = (createdAt: unknown): string => {
        if (!createdAt) return "";
        try {
            const ts = createdAt as { toDate?: () => Date };
            const d = typeof ts.toDate === "function" ? ts.toDate() : new Date(createdAt as string | number);
            if (isNaN(d.getTime())) return "";
            return d.toLocaleString("de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
        } catch {
            return "";
        }
    };

    return (
        <div className="rounded-3xl border border-accent/35 bg-card/75 p-4 sm:p-5 space-y-4 max-w-full overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-base font-bold text-[#F5F0EB]">
                    <Clock className="h-4 w-4 text-accent shrink-0" />
                    Gemeldete Einzahlungen ({pendingDeposits.length})
                </div>
                <span className="text-[11px] text-muted-foreground">
                    Betrag prüfen, bei Bedarf korrigieren &amp; mit 1 Klick freigeben
                </span>
            </div>

            {errorMsg && (
                <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-400 font-medium">
                    {errorMsg}
                </div>
            )}

            <div className="space-y-2.5">
                {pendingDeposits.map((dep) => {
                    const isBusy = processingId === dep.id;
                    const dateLabel = formatCreatedAt(dep.createdAt);
                    const inputVal =
                        editedAmounts[dep.id] !== undefined
                            ? editedAmounts[dep.id]
                            : dep.amount.toFixed(2);
                    const effectiveAmount = resolveEffectiveAmount(dep);
                    const isModified =
                        !isNaN(effectiveAmount) && Math.abs(effectiveAmount - dep.amount) >= 0.01;

                    return (
                        <div
                            key={dep.id}
                            className="flex flex-col md:flex-row md:items-center justify-between gap-3 px-4 py-3 rounded-2xl bg-black/25 border border-white/10"
                        >
                            <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-bold text-sm text-[#F5F0EB] truncate">
                                        {dep.memberName}
                                    </span>
                                    <span className="text-sm font-black text-emerald-400">
                                        +{dep.amount.toFixed(2)} €
                                    </span>
                                    {isModified && (
                                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30">
                                            Korrigiert → {effectiveAmount.toFixed(2)} €
                                        </span>
                                    )}
                                    {dateLabel && (
                                        <span className="text-[11px] text-muted-foreground">
                                            • {dateLabel}
                                        </span>
                                    )}
                                </div>
                                <div className="text-[11px] text-muted-foreground font-mono truncate">
                                    {dep.referenceToken}
                                </div>
                            </div>

                            {canManage && (
                                <div className="flex flex-wrap items-center gap-2 shrink-0">
                                    <div className="flex items-center rounded-xl border border-white/15 bg-background px-2.5 min-h-[44px]">
                                        <input
                                            type="text"
                                            inputMode="decimal"
                                            aria-label={`Eingezahlter Betrag von ${dep.memberName} in Euro`}
                                            value={inputVal}
                                            disabled={isBusy}
                                            onChange={(e) => {
                                                setErrorMsg(null);
                                                setEditedAmounts((prev) => ({
                                                    ...prev,
                                                    [dep.id]: e.target.value.replace(/[^0-9.,]/g, ""),
                                                }));
                                            }}
                                            className="w-20 bg-transparent text-xs font-bold text-right focus:outline-none py-1.5"
                                        />
                                        <span className="text-xs font-bold text-muted-foreground ml-1">€</span>
                                    </div>
                                    <button
                                        type="button"
                                        disabled={isBusy || isNaN(effectiveAmount) || effectiveAmount <= 0}
                                        onClick={() => handleApprove(dep)}
                                        className="min-h-[44px] px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                                    >
                                        {isBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                                        {isModified ? "Korrigiert buchen" : "Bestätigen"}
                                    </button>
                                    <button
                                        type="button"
                                        disabled={isBusy}
                                        onClick={() => handleReject(dep)}
                                        className="min-h-[44px] min-w-[44px] flex items-center justify-center p-2 rounded-xl bg-white/5 hover:bg-red-500/20 text-muted-foreground hover:text-red-400 cursor-pointer disabled:opacity-50"
                                        title="Ablehnen (erscheint nicht im Verlauf)"
                                        aria-label="Ablehnen"
                                    >
                                        <X className="h-4 w-4" />
                                    </button>
                                </div>
                            )}
                        </div>
                    );
                })}
            </div>
        </div>
    );
}
