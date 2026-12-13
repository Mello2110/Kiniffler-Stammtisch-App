"use client";

import { useState, useMemo } from "react";
import { Check, Loader2 } from "lucide-react";
import {
    collection,
    query,
    where,
    getDocs,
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
import type { Member, Contribution } from "@/types";

interface ContributionTableProps {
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

export function ContributionTable({ members, currentYear, canManage }: ContributionTableProps) {
    const { clubId, club, clubCollection, clubDoc } = useClub();
    const [togglingId, setTogglingId] = useState<string | null>(null);

    const qContributions = useMemo(
        () => query(clubCollection("contributions"), where("year", "==", currentYear)),
        [clubCollection, currentYear]
    );
    const { data: contributions, loading: isLoading } = useFirestoreQuery<Contribution>(qContributions);

    const monthlyAmountEur =
        typeof club?.paymentConfig?.monthlyContributionEur === "number"
            ? club.paymentConfig.monthlyContributionEur
            : 15;

    const toggleContribution = async (memberId: string, monthIndex: number) => {
        if (!canManage) return;
        const existing = contributions.find(
            c => c.userId === memberId && c.month === monthIndex && c.year === currentYear
        );
        const compositeId = `${memberId}_${currentYear}_${monthIndex}`;
        const ledgerDocId = `contrib_${compositeId}`;

        setTogglingId(compositeId);
        try {
            if (existing && existing.isPaid) {
                // 1. Delete contribution doc
                await deleteDoc(clubDoc("contributions", existing.id));
                if (clubId === "club_original") {
                    await deleteDoc(doc(db, "contributions", existing.id)).catch(() => {});
                }

                // 2. Delete linked ledger entries (both deterministic and legacy cron-created)
                const clubLedgerSnap = await getDocs(
                    query(clubCollection("ledger_entries"), where("linkedDocId", "==", compositeId))
                );
                await Promise.all(clubLedgerSnap.docs.map(d => deleteDoc(d.ref).catch(() => {})));
                if (clubId === "club_original") {
                    const rootLedgerSnap = await getDocs(
                        query(collection(db, "ledger_entries"), where("linkedDocId", "==", compositeId))
                    );
                    await Promise.all(rootLedgerSnap.docs.map(d => deleteDoc(d.ref).catch(() => {})));
                }
            } else {
                const newContrib: Contribution = {
                    id: compositeId,
                    userId: memberId,
                    month: monthIndex,
                    year: currentYear,
                    isPaid: true
                };
                await setDoc(clubDoc("contributions", compositeId), newContrib);
                if (clubId === "club_original") {
                    await setDoc(doc(db, "contributions", compositeId), newContrib).catch(() => {});
                }

                // Create ledger entry if none exists yet for this month's contribution
                if (monthlyAmountEur > 0) {
                    const existingLedgerSnap = await getDocs(
                        query(clubCollection("ledger_entries"), where("linkedDocId", "==", compositeId))
                    );
                    if (existingLedgerSnap.empty) {
                        const firstOfMonthIso = new Date(Date.UTC(currentYear, monthIndex, 1, 12, 0, 0)).toISOString();
                        const ledgerPayload = {
                            id: ledgerDocId,
                            userId: memberId,
                            amount: -monthlyAmountEur,
                            type: "contribution" as const,
                            description: `Monatsbeitrag ${MONTH_NAMES_DE[monthIndex]} ${currentYear}`,
                            date: firstOfMonthIso,
                            createdAt: serverTimestamp(),
                            linkedDocId: compositeId,
                            assignmentStatus: "matched" as const,
                            needsReview: false,
                            source: "manual_treasurer" as const,
                        };
                        await setDoc(clubDoc("ledger_entries", ledgerDocId), ledgerPayload);
                        if (clubId === "club_original") {
                            await setDoc(doc(db, "ledger_entries", ledgerDocId), ledgerPayload).catch(() => {});
                        }
                    }
                }
            }
            reconcileMemberBalance(memberId, clubId).catch(console.error);
        } catch (error) {
            console.error("Error toggling contribution:", error);
        } finally {
            setTogglingId(null);
        }
    };

    if (isLoading) {
        return (
            <div className="p-4 text-center">
                <Loader2 className="animate-spin inline-block mr-2" />
                Lade Beiträge...
            </div>
        );
    }

    return (
        <div className="w-full rounded-xl border bg-card shadow-sm overflow-hidden overflow-x-auto">
            <table className="w-full text-sm">
                <thead>
                    <tr className="border-b bg-muted/50">
                        <th className="h-10 px-4 text-left font-medium sticky left-0 bg-card/95 backdrop-blur border-b border-r z-20 min-w-[120px]">Member</th>
                        {MONTHS.map(m => (
                            <th key={m} className="h-10 px-2 text-center font-medium w-16 border-b border-r last:border-r-0">{m}</th>
                        ))}
                    </tr>
                </thead>
                <tbody>
                    {members.map(member => (
                        <tr key={member.id} className="last:border-0 hover:bg-muted/50 transition-colors">
                            <td className="px-4 py-2.5 font-medium sticky left-0 bg-card/95 backdrop-blur border-r border-b z-10 whitespace-nowrap">
                                {member.name}
                            </td>
                            {MONTHS.map((_, monthIndex) => {
                                const isPaid = contributions.some(c => c.userId === member.id && c.month === monthIndex && c.year === currentYear);
                                const isToggling = togglingId === `${member.id}_${currentYear}_${monthIndex}`;

                                return (
                                    <td key={monthIndex} className="p-0 text-center border-r border-b first:border-l">
                                        <button
                                            type="button"
                                            onClick={() => toggleContribution(member.id, monthIndex)}
                                            disabled={isToggling || !canManage}
                                            title={!canManage ? "Nur für Admins/Kassenwart" : undefined}
                                            className={cn(
                                                "w-full h-full min-h-[44px] min-w-[44px] flex items-center justify-center transition-all",
                                                isPaid
                                                    ? "text-primary bg-primary/5"
                                                    : "hover:bg-muted/50",
                                                (isToggling || !canManage) && "opacity-50 cursor-not-allowed"
                                            )}
                                        >
                                            {isToggling ? (
                                                <Loader2 className="h-3 w-3 animate-spin text-muted-foreground" />
                                            ) : isPaid ? (
                                                <Check className="h-4 w-4" />
                                            ) : null}
                                        </button>
                                    </td>
                                );
                            })}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}
