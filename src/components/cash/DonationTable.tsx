"use client";

import { useState, useMemo, useRef } from "react";
import { Loader2, Info } from "lucide-react";
import {
    collection,
    query,
    where,
    getDocs,
    getDoc,
    doc,
    setDoc,
    deleteDoc,
    serverTimestamp
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useClub } from "@/contexts/ClubContext";
import { useFirestoreQuery } from "@/hooks/useFirestoreQuery";
import { reconcileMemberBalance } from "@/lib/reconciliation";
import { cn } from "@/lib/utils";
import type { Member, Donation } from "@/types";

interface DonationTableProps {
    members: Member[];
    currentYear: number;
    currentUserId: string;
    canManage: boolean;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_NAMES_DE = [
    "Januar", "Februar", "März", "April", "Mai", "Juni",
    "Juli", "August", "September", "Oktober", "November", "Dezember"
];

function formatCompactEur(amount: number): string {
    return Number.isInteger(amount) ? String(amount) : amount.toFixed(2).replace(".", ",");
}

export function DonationTable({ members, currentYear, canManage }: DonationTableProps) {
    const { clubId, clubCollection, clubDoc } = useClub();
    const [updatingId, setUpdatingId] = useState<string | null>(null);
    const [editingCell, setEditingCell] = useState<string | null>(null); // "userId_month"
    const [editValue, setEditValue] = useState("");
    const [saveError, setSaveError] = useState<string | null>(null);
    const inFlightRef = useRef<Set<string>>(new Set());

    // Real-time subscription so edits in EditLedgerEntryModal or from another admin stay in sync
    const qDonations = useMemo(
        () => query(clubCollection("donations"), where("year", "==", currentYear)),
        [clubCollection, currentYear]
    );
    const { data: donations, loading: isLoading } = useFirestoreQuery<Donation>(qDonations);

    const handleCellClick = (memberId: string, monthIndex: number, currentValue: number) => {
        if (!canManage) return;
        setSaveError(null);
        setEditingCell(`${memberId}_${monthIndex}`);
        setEditValue(currentValue === 0 ? "" : String(currentValue));
    };

    const cleanupDuplicateLinkedLedgers = async (compositeId: string, keepDocId?: string) => {
        const clubLinkedSnap = await getDocs(
            query(clubCollection("ledger_entries"), where("linkedDocId", "==", compositeId))
        );
        await Promise.all(
            clubLinkedSnap.docs
                .filter((d) => d.id !== keepDocId)
                .map((d) => deleteDoc(d.ref).catch(() => {}))
        );

        if (clubId === "club_original") {
            const rootLinkedSnap = await getDocs(
                query(
                    collection(db, "ledger_entries"),
                    where("linkedDocId", "==", compositeId)
                )
            );
            await Promise.all(
                rootLinkedSnap.docs
                    .filter((d) => d.id !== keepDocId)
                    .map((d) => deleteDoc(d.ref).catch(() => {}))
            );
        }
    };

    const handleDonationChange = async (
        memberId: string,
        monthIndex: number,
        newValue: string,
        previousAmount: number
    ) => {
        if (!canManage) return;

        const compositeId = `${memberId}_${currentYear}_${monthIndex}`;
        const ledgerDocId = `donation_${compositeId}`;

        // Prevent duplicate concurrent saves (e.g. Enter + Blur)
        if (inFlightRef.current.has(compositeId)) return;

        const trimmed = newValue.trim().replace(",", ".");
        const parsed = trimmed === "" ? 0 : parseFloat(trimmed);
        const roundedAmount =
            !isNaN(parsed) && parsed > 0 ? Math.round(parsed * 100) / 100 : 0;

        // No-op if value didn't actually change
        if (Math.abs(roundedAmount - previousAmount) < 0.005) {
            setEditingCell(null);
            return;
        }

        inFlightRef.current.add(compositeId);
        setUpdatingId(compositeId);
        setEditingCell(null);
        setSaveError(null);

        try {
            if (roundedAmount <= 0) {
                // 1. Delete donation doc
                await deleteDoc(clubDoc("donations", compositeId));
                if (clubId === "club_original") {
                    await deleteDoc(doc(db, "donations", compositeId)).catch(() => {});
                }

                // 2. Delete deterministic ledger entry + any legacy linked ledger entries
                await deleteDoc(clubDoc("ledger_entries", ledgerDocId)).catch(() => {});
                if (clubId === "club_original") {
                    await deleteDoc(doc(db, "ledger_entries", ledgerDocId)).catch(() => {});
                }
                await cleanupDuplicateLinkedLedgers(compositeId);
            } else {
                const newDonation: Donation = {
                    id: compositeId,
                    userId: memberId,
                    month: monthIndex,
                    year: currentYear,
                    amount: roundedAmount
                };

                // 1. Upsert donation doc
                await setDoc(clubDoc("donations", compositeId), newDonation);
                if (clubId === "club_original") {
                    await setDoc(doc(db, "donations", compositeId), newDonation).catch(() => {});
                }

                // 2. Preserve original booking date if updating an existing ledger entry
                const ledgerRef = clubDoc("ledger_entries", ledgerDocId);
                const existingLedgerSnap = await getDoc(ledgerRef);
                const existingData = existingLedgerSnap.exists() ? existingLedgerSnap.data() : null;

                const ledgerPayload = {
                    id: ledgerDocId,
                    userId: memberId,
                    amount: -roundedAmount, // Negative: deducts from member credit / creates receivable
                    type: "donation" as const,
                    description: `Spendenwürfeln ${MONTH_NAMES_DE[monthIndex]} ${currentYear}`,
                    date: (existingData?.date as string) || new Date().toISOString(),
                    createdAt: existingData?.createdAt || serverTimestamp(),
                    linkedDocId: compositeId,
                    assignmentStatus: "matched" as const,
                    needsReview: false,
                    source: "manual_treasurer" as const,
                };

                await setDoc(ledgerRef, ledgerPayload);
                if (clubId === "club_original") {
                    await setDoc(doc(db, "ledger_entries", ledgerDocId), ledgerPayload).catch(() => {});
                }

                // Clean up any non-deterministic duplicate ledger entries for this donation
                await cleanupDuplicateLinkedLedgers(compositeId, ledgerDocId);
            }

            reconcileMemberBalance(memberId, clubId).catch(console.error);
        } catch (error) {
            console.error("Error updating donation & ledger:", error);
            setSaveError("Spende konnte nicht gespeichert werden. Bitte erneut versuchen.");
        } finally {
            inFlightRef.current.delete(compositeId);
            setUpdatingId(null);
        }
    };

    if (isLoading) {
        return (
            <div className="p-4 text-center">
                <Loader2 className="animate-spin inline-block mr-2" />
                Lade Spenden...
            </div>
        );
    }

    const yearGrandTotal = donations
        .filter(d => d.year === currentYear)
        .reduce((sum, d) => sum + (Number(d.amount) || 0), 0);

    return (
        <div className="space-y-2.5">
            {saveError && (
                <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-400 font-medium">
                    {saveError}
                </div>
            )}

            <div className="w-full rounded-xl border bg-card shadow-sm overflow-hidden overflow-x-auto">
                <table className="w-full text-sm">
                    <thead>
                        <tr className="border-b bg-muted/50">
                            <th className="h-10 px-4 text-left font-medium sticky left-0 bg-card/95 backdrop-blur border-b border-r z-20 min-w-[130px]">
                                Member
                            </th>
                            {MONTHS.map(m => (
                                <th key={m} className="h-10 px-2 text-center font-medium min-w-[54px] border-b border-r last:border-r-0">
                                    {m}
                                </th>
                            ))}
                            <th className="h-10 px-4 text-right font-medium border-b sticky right-0 bg-card/95 backdrop-blur z-20">
                                Total
                            </th>
                        </tr>
                    </thead>
                    <tbody>
                        {members.map(member => {
                            const memberDonations = donations.filter(d => d.userId === member.id && d.year === currentYear);
                            const rowTotal = memberDonations.reduce((sum, d) => sum + (Number(d.amount) || 0), 0);

                            return (
                                <tr key={member.id} className="last:border-0 hover:bg-muted/50 transition-colors">
                                    <td className="px-4 py-2.5 font-medium sticky left-0 bg-card/95 backdrop-blur border-r border-b z-10 whitespace-nowrap">
                                        {member.name}
                                    </td>
                                    {MONTHS.map((_, monthIndex) => {
                                        const donation = memberDonations.find(d => d.month === monthIndex);
                                        const currentAmount = Number(donation?.amount) || 0;
                                        const isEditing = editingCell === `${member.id}_${monthIndex}`;
                                        const isUpdating = updatingId === `${member.id}_${currentYear}_${monthIndex}`;

                                        return (
                                            <td key={monthIndex} className="p-0.5 text-center border-r border-b">
                                                {isEditing ? (
                                                    <input
                                                        type="text"
                                                        inputMode="decimal"
                                                        aria-label={`Spende ${member.name} ${MONTH_NAMES_DE[monthIndex]}`}
                                                        value={editValue}
                                                        onChange={(e) => setEditValue(e.target.value.replace(/[^0-9.,]/g, ""))}
                                                        onBlur={() => handleDonationChange(member.id, monthIndex, editValue, currentAmount)}
                                                        onKeyDown={(e) => {
                                                            if (e.key === "Enter") {
                                                                e.preventDefault();
                                                                e.currentTarget.blur();
                                                            } else if (e.key === "Escape") {
                                                                setEditingCell(null);
                                                            }
                                                        }}
                                                        className="w-14 min-h-[38px] text-center bg-background border border-primary/60 rounded-lg px-1.5 py-1 text-xs font-bold focus:ring-2 focus:ring-primary/40 outline-none"
                                                        autoFocus
                                                    />
                                                ) : (
                                                    <button
                                                        type="button"
                                                        disabled={!canManage || isUpdating}
                                                        onClick={() => handleCellClick(member.id, monthIndex, currentAmount)}
                                                        className={cn(
                                                            "w-full min-h-[44px] min-w-[48px] rounded-lg px-1 transition-colors flex items-center justify-center text-xs",
                                                            canManage ? "cursor-pointer hover:bg-white/10" : "cursor-default",
                                                            currentAmount > 0 ? "font-bold text-primary" : "text-muted-foreground/30"
                                                        )}
                                                    >
                                                        {isUpdating ? (
                                                            <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
                                                        ) : currentAmount > 0 ? (
                                                            formatCompactEur(currentAmount)
                                                        ) : (
                                                            "-"
                                                        )}
                                                    </button>
                                                )}
                                            </td>
                                        );
                                    })}
                                    <td className="px-4 py-2.5 text-right font-bold border-b sticky right-0 bg-card/95 backdrop-blur z-10 whitespace-nowrap">
                                        {rowTotal > 0 ? `€${formatCompactEur(rowTotal)}` : "-"}
                                    </td>
                                </tr>
                            );
                        })}
                        {/* Grand Total Row */}
                        <tr className="bg-muted/50 border-t-2 border-border font-bold">
                            <td className="p-4 sticky left-0 bg-muted/95 backdrop-blur z-10 border-r">Total</td>
                            {MONTHS.map((_, monthIndex) => {
                                const monthTotal = donations
                                    .filter(d => d.month === monthIndex && d.year === currentYear)
                                    .reduce((sum, d) => sum + (Number(d.amount) || 0), 0);
                                return (
                                    <td key={monthIndex} className="p-2 text-center border-r text-xs whitespace-nowrap">
                                        {monthTotal > 0 ? `€${formatCompactEur(monthTotal)}` : "-"}
                                    </td>
                                );
                            })}
                            <td className="p-4 text-right sticky right-0 bg-muted/95 z-10 whitespace-nowrap">
                                €{formatCompactEur(yearGrandTotal)}
                            </td>
                        </tr>
                    </tbody>
                </table>
            </div>

            <div className="flex items-center gap-2 text-[11px] text-muted-foreground px-1">
                <Info className="h-3.5 w-3.5 text-primary shrink-0" />
                <span>
                    Spenden-Einträge und Änderungen werden automatisch vom Mitgliederguthaben abgezogen bzw. als offene Forderung verbucht.
                </span>
            </div>
        </div>
    );
}
