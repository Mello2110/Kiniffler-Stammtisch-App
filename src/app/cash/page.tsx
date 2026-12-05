"use client";

import { useState, useEffect, useMemo } from "react";
import { query, orderBy, doc, updateDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useFirestoreQuery } from "@/hooks/useFirestoreQuery";
import { CashBalance } from "@/components/cash/CashBalance";
import { SmartPayDepositCard } from "@/components/cash/SmartPayDepositCard";
import { PendingDepositsCard } from "@/components/cash/PendingDepositsCard";
import { UnassignedPaymentsCard } from "@/components/cash/UnassignedPaymentsCard";
import { ManualTransactionModal } from "@/components/cash/ManualTransactionModal";
import { ContributionTable } from "@/components/cash/ContributionTable";
import { ExpensesTable } from "@/components/cash/ExpensesTable";
import { DonationTable } from "@/components/cash/DonationTable";
import { OutstandingPayments } from "@/components/cash/OutstandingPayments";
import { TransactionHistory } from "@/components/cash/TransactionHistory";
import { PayPalLedger } from "@/components/cash/PayPalLedger";
import { AddPenaltyModal } from "@/components/stats/AddPenaltyModal";
import { EditPenaltyModal } from "@/components/stats/EditPenaltyModal";
import { EditExpenseModal } from "@/components/cash/EditExpenseModal";
import { EditLedgerEntryModal } from "@/components/cash/EditLedgerEntryModal";
import type { Member, Penalty, Expense, LedgerEntry } from "@/types";
import { Wallet, PiggyBank, History, PlusCircle, AlertTriangle, Check, Loader2 } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { useClub } from "@/contexts/ClubContext";
import { EditableHeader } from "@/components/common/EditableHeader";
import { useAllLedgers } from "@/hooks/useLedger";
import { ErrorBoundary } from "@/components/common/ErrorBoundary";
import { cn } from "@/lib/utils";

type CashTab = "outstanding" | "contributions" | "ledger";

export default function CashPage() {
    const { user } = useAuth();
    const { clubId, club, clubCollection, clubDoc } = useClub();
    const [isPenaltyModalOpen, setIsPenaltyModalOpen] = useState(false);
    const [isManualModalOpen, setIsManualModalOpen] = useState(false);
    const [editingPenalty, setEditingPenalty] = useState<Penalty | null>(null);
    const [editingExpense, setEditingExpense] = useState<Expense | null>(null);
    const [editingLedgerEntry, setEditingLedgerEntry] = useState<LedgerEntry | null>(null);
    const [activeTab, setActiveTab] = useState<CashTab>("outstanding");
    const [isLoadingMembers, setIsLoadingMembers] = useState(true);
    const [quickPaypalName, setQuickPaypalName] = useState("");
    const [isSavingPaypalName, setIsSavingPaypalName] = useState(false);
    const currentYear = new Date().getFullYear();

    // Fetch real members (club-scoped)
    const qMembers = useMemo(() => query(clubCollection("members"), orderBy("name", "asc")), [clubId, clubCollection]);
    const { data: members, loading: membersLoading } = useFirestoreQuery<Member>(qMembers);

    // Fetch penalties (All for grouped view, club-scoped)
    const qPenalties = useMemo(() => query(clubCollection("penalties"), orderBy("createdAt", "desc")), [clubId, clubCollection]);
    useFirestoreQuery<Penalty>(qPenalties);

    // Fetch all ledgers for transaction history
    const { entries: allLedgers } = useAllLedgers();

    useEffect(() => {
        if (!membersLoading) {
            setIsLoadingMembers(false);
        }
    }, [membersLoading]);

    const currentMember = useMemo(() => {
        if (!user) return null;
        return (members || []).find((m) => m.id === user.uid) || null;
    }, [user, members]);

    // Strict role guard: only Admin or Kassenwart can manage finances
    const canManageFinance = useMemo(() => {
        if (!currentMember || membersLoading) return false;
        return (
            currentMember.isAdmin === true ||
            currentMember.role === "Admin" ||
            currentMember.role === "Kassenwart" ||
            (Array.isArray(currentMember.roles) &&
                (currentMember.roles.includes("Admin") || currentMember.roles.includes("Kassenwart")))
        );
    }, [currentMember, membersLoading]);

    const syncMode =
        club?.paymentConfig?.paymentSyncMode ||
        (clubId === "club_original" ? "imap_legacy" : "manual_confirm");
    const needsOwnPaypalName =
        (syncMode === "imap_legacy" || syncMode === "auto_webhook") &&
        Boolean(currentMember) &&
        !(currentMember?.paypalName && currentMember.paypalName.trim().length >= 2);

    const handleSaveQuickPaypalName = async (e: React.FormEvent) => {
        e.preventDefault();
        const trimmed = quickPaypalName.trim();
        if (!user?.uid || trimmed.length < 2 || isSavingPaypalName) return;
        setIsSavingPaypalName(true);
        try {
            await updateDoc(clubDoc("members", user.uid), { paypalName: trimmed });
            if (clubId === "club_original") {
                await updateDoc(doc(db, "members", user.uid), { paypalName: trimmed }).catch(() => {});
            }
            setQuickPaypalName("");
        } catch (err) {
            console.error("Error saving PayPal name:", err);
        } finally {
            setIsSavingPaypalName(false);
        }
    };

    // Calculate total outstanding using the same "positive pool" algorithm as OutstandingPayments
    const totalOutstanding = useMemo(() => {
        const memberIds = new Set((members || []).map(m => m.id));
        const entriesByUser: { [uid: string]: number[] } = {};

        allLedgers.forEach(entry => {
            if (!memberIds.has(entry.userId)) return; // only real members
            if (!entriesByUser[entry.userId]) entriesByUser[entry.userId] = [];
            entriesByUser[entry.userId].push(entry.amount);
        });

        let total = 0;
        Object.values(entriesByUser).forEach(amounts => {
            const net = amounts.reduce((sum, a) => sum + a, 0);
            if (net < -0.01) total += Math.abs(net);
        });
        return total;
    }, [allLedgers, members]);

    return (
        <div className="space-y-8 pb-10 max-w-full overflow-x-hidden">
            {/* Header Section */}
            <div className="relative overflow-hidden rounded-3xl kanpai-hero-banner border border-white/10 p-6 sm:p-8 md:p-10">
                <div className="relative z-10 flex flex-col md:flex-row md:items-end justify-between gap-6">
                    <div className="space-y-3 max-w-2xl">
                        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-primary/15 text-primary text-xs font-bold tracking-wider uppercase border border-primary/25">
                            <Wallet className="h-3 w-3" />
                            Vereinskasse
                        </div>
                        <h1 className="text-3xl sm:text-4xl md:text-5xl font-black tracking-tight outfit">
                            Cash <span className="text-primary italic">Flow</span>
                        </h1>
                        <p className="text-sm sm:text-base text-muted-foreground">
                            Jeder Cent zählt (besonders für das nächste Bier).
                        </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-3 text-muted-foreground">
                        {canManageFinance && (
                            <button
                                type="button"
                                onClick={() => setIsManualModalOpen(true)}
                                className="min-h-[44px] flex items-center gap-2 bg-primary text-primary-foreground hover:bg-primary/90 px-4 py-2 rounded-xl text-sm font-bold shadow-sm transition-colors cursor-pointer"
                            >
                                <PlusCircle className="h-4 w-4" />
                                Buchung erfassen
                            </button>
                        )}
                        <button
                            type="button"
                            onClick={() => setActiveTab("ledger")}
                            className="min-h-[44px] flex items-center gap-2 bg-primary/15 text-primary hover:bg-primary/25 border border-primary/25 px-4 py-2 rounded-xl text-sm font-bold transition-colors cursor-pointer"
                        >
                            <History className="h-4 w-4" />
                            Ledger &amp; Sync
                        </button>
                        <div className="hidden sm:block h-10 w-px bg-border mx-1" />
                        <div className="hidden sm:flex flex-col items-end">
                            <span className="text-2xl font-black text-foreground outfit">€</span>
                            <span className="text-xs uppercase font-bold tracking-widest">Euro</span>
                        </div>
                        <PiggyBank className="hidden sm:block h-8 w-8 text-accent/50" />
                    </div>
                </div>
            </div>

            {/* Self-service prompt if member is missing PayPal name in Auto-Sync mode */}
            {needsOwnPaypalName && (
                <form
                    onSubmit={handleSaveQuickPaypalName}
                    className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4"
                >
                    <div className="flex items-start gap-3">
                        <AlertTriangle className="h-5 w-5 text-amber-400 shrink-0 mt-0.5" />
                        <div className="space-y-0.5">
                            <div className="text-sm font-bold text-amber-200">
                                Dein PayPal-Name fehlt noch
                            </div>
                            <p className="text-xs text-amber-200/80">
                                Euer Verein nutzt den automatischen PayPal-Abgleich. Hinterlege deinen exakten Vor- und
                                Nachnamen wie bei PayPal, damit Ein- und Auszahlungen automatisch deinem Konto zugeordnet werden.
                            </p>
                        </div>
                    </div>
                    <div className="flex items-center gap-2 w-full md:w-auto shrink-0">
                        <input
                            type="text"
                            value={quickPaypalName}
                            onChange={(e) => setQuickPaypalName(e.target.value)}
                            placeholder="z.B. Max Mustermann"
                            required
                            minLength={2}
                            className="min-h-[44px] rounded-xl border border-white/15 bg-background px-3 py-2 text-xs flex-1 md:w-48 min-w-0"
                        />
                        <button
                            type="submit"
                            disabled={isSavingPaypalName || quickPaypalName.trim().length < 2}
                            className="min-h-[44px] px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-black font-bold text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
                        >
                            {isSavingPaypalName ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                            Speichern
                        </button>
                    </div>
                </form>
            )}

            {/* Top: Balance */}
            <ErrorBoundary fallbackTitle="Kassenstand konnte nicht geladen werden.">
                <CashBalance members={members || []} totalOutstanding={totalOutstanding} />
            </ErrorBoundary>

            {/* Phase 5: Self-Service Smart Deposit (QR-Code & PayPal.me Token Link) */}
            <ErrorBoundary fallbackTitle="Smart Deposit konnte nicht geladen werden.">
                <SmartPayDepositCard />
            </ErrorBoundary>

            {/* Quarantäne-Prüfbanner für unzugeordnete PayPal/Webhook-Zahlungen */}
            <ErrorBoundary fallbackTitle="Unzugeordnete Zahlungen konnten nicht geladen werden.">
                <UnassignedPaymentsCard members={members || []} canManage={canManageFinance} />
            </ErrorBoundary>

            {/* 1-Klick-Freigabe gemeldeter Einzahlungen (für Vereine im manual_confirm-Modus) */}
            <ErrorBoundary fallbackTitle="Zahlungsmeldungen konnten nicht geladen werden.">
                <PendingDepositsCard members={members || []} canManage={canManageFinance} />
            </ErrorBoundary>

            {/* Tabbed Finance Hub */}
            <div className="max-w-full overflow-x-hidden space-y-6">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 p-1.5 rounded-2xl bg-card/70 border border-white/10 backdrop-blur-md">
                    <button
                        type="button"
                        onClick={() => setActiveTab("outstanding")}
                        className={cn(
                            "px-4 py-2.5 rounded-xl text-xs font-bold transition-all cursor-pointer",
                            activeTab === "outstanding"
                                ? "bg-primary text-primary-foreground shadow-sm"
                                : "text-muted-foreground hover:text-foreground hover:bg-white/5"
                        )}
                    >
                        Offene Posten &amp; Strafen
                    </button>
                    <button
                        type="button"
                        onClick={() => setActiveTab("contributions")}
                        className={cn(
                            "px-4 py-2.5 rounded-xl text-xs font-bold transition-all cursor-pointer",
                            activeTab === "contributions"
                                ? "bg-primary text-primary-foreground shadow-sm"
                                : "text-muted-foreground hover:text-foreground hover:bg-white/5"
                        )}
                    >
                        Beiträge, Spenden &amp; Ausgaben
                    </button>
                    <button
                        type="button"
                        onClick={() => setActiveTab("ledger")}
                        className={cn(
                            "px-4 py-2.5 rounded-xl text-xs font-bold transition-all cursor-pointer",
                            activeTab === "ledger"
                                ? "bg-primary text-primary-foreground shadow-sm"
                                : "text-muted-foreground hover:text-foreground hover:bg-white/5"
                        )}
                    >
                        PayPal-Ledger &amp; Sync
                    </button>
                </div>

                {activeTab === "outstanding" && (
                    <div className="space-y-8 max-w-full overflow-x-hidden">
                        <section className="max-w-full overflow-x-auto">
                            <ErrorBoundary fallbackTitle="Ausstehende Zahlungen konnten nicht geladen werden.">
                                <OutstandingPayments
                                    members={members || []}
                                    canManage={canManageFinance}
                                    onAddPenalty={() => setIsPenaltyModalOpen(true)}
                                    onEditLedgerEntry={(entry) => setEditingLedgerEntry(entry)}
                                />
                            </ErrorBoundary>
                        </section>

                        <section className="space-y-4 max-w-full overflow-x-auto">
                            <ErrorBoundary fallbackTitle="Transaktionsverlauf konnte nicht geladen werden.">
                                <TransactionHistory
                                    entries={allLedgers}
                                    members={members || []}
                                />
                            </ErrorBoundary>
                        </section>
                    </div>
                )}

                {activeTab === "contributions" && (
                    <div className="space-y-8 max-w-full overflow-x-hidden">
                        {/* Section 1: Monthly Contributions */}
                        <section className="space-y-4 max-w-full overflow-x-auto">
                            <EditableHeader
                                pageId="cash"
                                headerId="monthly-contributions-title"
                                defaultText="Monthly Contributions (€15)"
                                as="h2"
                                className="text-xl font-semibold"
                            />
                            {isLoadingMembers ? (
                                <div className="p-4 text-center text-muted-foreground">Lade Mitglieder...</div>
                            ) : (
                                <ErrorBoundary fallbackTitle="Beitragstabelle konnte nicht geladen werden.">
                                    <ContributionTable
                                        members={members}
                                        currentYear={currentYear}
                                        currentUserId={user?.uid || ""}
                                        canManage={canManageFinance}
                                    />
                                </ErrorBoundary>
                            )}
                        </section>

                        {/* Section: Spendenwürfeln */}
                        <section className="space-y-4 max-w-full overflow-x-auto">
                            <EditableHeader
                                pageId="cash"
                                headerId="spendenwuerfeln-title"
                                defaultText="Spendenwürfeln"
                                as="h2"
                                className="text-xl font-semibold"
                            />
                            {isLoadingMembers ? (
                                <div className="p-4 text-center text-muted-foreground">Lade...</div>
                            ) : (
                                <ErrorBoundary fallbackTitle="Spendentabelle konnte nicht geladen werden.">
                                    <DonationTable
                                        members={members}
                                        currentYear={currentYear}
                                        currentUserId={user?.uid || ""}
                                        canManage={canManageFinance}
                                    />
                                </ErrorBoundary>
                            )}
                        </section>

                        {/* Section 3: Expenses */}
                        <section className="space-y-4 max-w-full overflow-x-auto">
                            <ErrorBoundary fallbackTitle="Ausgabentabelle konnte nicht geladen werden.">
                                <ExpensesTable
                                    onEdit={(e) => setEditingExpense(e)}
                                    canManage={canManageFinance}
                                    members={members}
                                />
                            </ErrorBoundary>
                        </section>
                    </div>
                )}

                {activeTab === "ledger" && (
                    <div className="max-w-full overflow-x-auto">
                        <ErrorBoundary fallbackTitle="PayPal-Ledger konnte nicht geladen werden.">
                            <PayPalLedger
                                members={members || []}
                                canManage={canManageFinance}
                                onEditEntry={(entry) => setEditingLedgerEntry(entry)}
                            />
                        </ErrorBoundary>
                    </div>
                )}
            </div>

            {isManualModalOpen && canManageFinance && (
                <ManualTransactionModal
                    members={members || []}
                    onClose={() => setIsManualModalOpen(false)}
                />
            )}

            {isPenaltyModalOpen && canManageFinance && (
                <AddPenaltyModal
                    onClose={() => setIsPenaltyModalOpen(false)}
                    members={members}
                />
            )}

            {editingPenalty && canManageFinance && (
                <EditPenaltyModal
                    penalty={editingPenalty}
                    members={members}
                    onClose={() => setEditingPenalty(null)}
                />
            )}

            {editingLedgerEntry && canManageFinance && (
                <EditLedgerEntryModal
                    entry={editingLedgerEntry}
                    members={members || []}
                    onClose={() => setEditingLedgerEntry(null)}
                />
            )}

            {editingExpense && canManageFinance && (
                <EditExpenseModal
                    expense={editingExpense}
                    members={members}
                    onClose={() => setEditingExpense(null)}
                />
            )}
        </div>
    );
}
