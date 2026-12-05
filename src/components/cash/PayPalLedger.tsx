"use client";

import { useState, useMemo } from "react";
import { query, orderBy } from "firebase/firestore";
import { triggerPayPalSync } from "@/lib/firebase";
import { useFirestoreQuery } from "@/hooks/useFirestoreQuery";
import { useClub } from "@/contexts/ClubContext";
import {
    ArrowUpRight,
    ArrowDownLeft,
    Search,
    RefreshCw,
    Pencil,
    AlertTriangle
} from "lucide-react";
import type { LedgerEntry, Member } from "@/types";
import { format } from "date-fns";
import { de } from "date-fns/locale";

interface LedgerProps {
    members: Member[];
    canManage?: boolean;
    onEditEntry?: (entry: LedgerEntry) => void;
}

export function PayPalLedger({ members, canManage = false, onEditEntry }: LedgerProps) {
    const { clubId, club, clubCollection } = useClub();
    const [searchTerm, setSearchTerm] = useState("");
    const [isSyncing, setIsSyncing] = useState(false);
    const [syncMessage, setSyncMessage] = useState<string | null>(null);

    const syncMode =
        club?.paymentConfig?.paymentSyncMode ||
        (clubId === "club_original" ? "imap_legacy" : "manual_confirm");
    const showImapSyncButton = syncMode === "imap_legacy" && clubId === "club_original";

    const handleManualSync = async () => {
        setIsSyncing(true);
        setSyncMessage(null);
        try {
            const res = (await triggerPayPalSync()) as { data?: { message?: string } };
            setSyncMessage(res?.data?.message || "PayPal-Sync erfolgreich abgeschlossen.");
        } catch (err: unknown) {
            const message = err instanceof Error ? err.message : "Unbekannter Fehler";
            setSyncMessage(`Sync-Fehler: ${message}`);
        } finally {
            setIsSyncing(false);
        }
    };

    const qTx = useMemo(
        () => query(clubCollection("ledger_entries"), orderBy("date", "desc")),
        [clubCollection]
    );
    const { data: transactions, loading } = useFirestoreQuery<LedgerEntry>(qTx);

    const getMemberName = (id?: string) => {
        if (!id || id === "system") return "Kasse / System";
        return members.find((m) => m.id === id)?.name || "Unbekanntes Mitglied";
    };

    const filteredTransactions = useMemo(() => {
        const q = searchTerm.toLowerCase().trim();
        if (!q) return transactions;
        return transactions.filter((tx) => {
            const memberLabel =
                !tx.userId || tx.userId === "system"
                    ? "kasse / system"
                    : (members.find((m) => m.id === tx.userId)?.name || "unbekanntes mitglied").toLowerCase();
            return (
                tx.description?.toLowerCase().includes(q) ||
                tx.type?.toLowerCase().includes(q) ||
                memberLabel.includes(q) ||
                (tx.rawCounterparty || "").toLowerCase().includes(q)
            );
        });
    }, [transactions, searchTerm, members]);

    if (loading && transactions.length === 0) {
        return <div className="p-8 text-center animate-pulse text-muted-foreground">Lade Buchungen...</div>;
    }

    return (
        <div className="space-y-4">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                <div className="relative w-full sm:w-72">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                    <input
                        type="text"
                        placeholder="Ledger durchsuchen (Name, Zweck...)"
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        className="w-full pl-9 pr-4 py-2 rounded-xl border bg-background text-sm focus:ring-2 focus:ring-primary/20 outline-none"
                    />
                </div>
                {showImapSyncButton && (
                    <div className="flex items-center gap-3">
                        {syncMessage && (
                            <span className="text-xs font-medium text-muted-foreground">{syncMessage}</span>
                        )}
                        <button
                            onClick={handleManualSync}
                            disabled={isSyncing}
                            className="flex items-center gap-2 bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50 px-4 py-2 rounded-xl text-sm font-bold transition-all cursor-pointer"
                        >
                            <RefreshCw className={`h-4 w-4 ${isSyncing ? "animate-spin" : ""}`} />
                            {isSyncing ? "Synchronisiere..." : "Jetzt synchronisieren"}
                        </button>
                    </div>
                )}
            </div>

            <div className="rounded-3xl border bg-card overflow-hidden">
                <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                        <thead className="bg-muted/50 text-muted-foreground font-bold uppercase text-[10px] tracking-widest">
                            <tr>
                                <th className="px-6 py-4">Datum</th>
                                <th className="px-6 py-4">Konto / Mitglied</th>
                                <th className="px-6 py-4">Beschreibung / Typ</th>
                                <th className="px-6 py-4 text-right">Betrag</th>
                                {canManage && onEditEntry && (
                                    <th className="px-4 py-4 text-right">Aktion</th>
                                )}
                            </tr>
                        </thead>
                        <tbody className="divide-y">
                            {filteredTransactions.map((tx) => {
                                const needsReview =
                                    tx.needsReview === true || tx.assignmentStatus === "unassigned_review";
                                const isSystem = !tx.userId || tx.userId === "system";

                                return (
                                    <tr
                                        key={tx.id}
                                        className={`hover:bg-muted/30 transition-colors ${
                                            needsReview ? "bg-amber-500/5" : ""
                                        }`}
                                    >
                                        <td className="px-6 py-4 text-muted-foreground whitespace-nowrap">
                                            {tx.date
                                                ? format(new Date(tx.date), "dd.MM.yyyy HH:mm", { locale: de })
                                                : "–"}
                                        </td>
                                        <td className="px-6 py-4 font-bold">
                                            <div className="flex flex-wrap items-center gap-1.5">
                                                <span className={isSystem ? "text-primary/90 italic" : ""}>
                                                    {getMemberName(tx.userId)}
                                                </span>
                                                {needsReview && (
                                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30 text-[10px] font-bold">
                                                        <AlertTriangle className="h-3 w-3" />
                                                        Prüfen
                                                    </span>
                                                )}
                                            </div>
                                        </td>
                                        <td className="px-6 py-4 max-w-xs">
                                            <div className="font-bold truncate" title={tx.description}>
                                                {tx.description}
                                            </div>
                                            <div className="text-xs text-muted-foreground truncate">
                                                {tx.type}
                                                {tx.paypalTxId ? ` (PayPal ID: ${tx.paypalTxId})` : ""}
                                            </div>
                                        </td>
                                        <td
                                            className={`px-6 py-4 text-right font-black whitespace-nowrap ${
                                                tx.amount > 0 ? "text-green-500" : "text-red-500"
                                            }`}
                                        >
                                            <div className="flex items-center justify-end gap-1">
                                                {tx.amount > 0 ? (
                                                    <ArrowDownLeft className="h-3 w-3" />
                                                ) : (
                                                    <ArrowUpRight className="h-3 w-3" />
                                                )}
                                                {tx.amount.toFixed(2)} €
                                            </div>
                                        </td>
                                        {canManage && onEditEntry && (
                                            <td className="px-4 py-3 text-right">
                                                <button
                                                    type="button"
                                                    onClick={() => onEditEntry(tx)}
                                                    className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-muted-foreground hover:text-primary hover:bg-primary/10 transition-colors cursor-pointer"
                                                    title="Bearbeiten oder Konto neu zuordnen"
                                                    aria-label="Bearbeiten oder neu zuordnen"
                                                >
                                                    <Pencil className="h-4 w-4" />
                                                </button>
                                            </td>
                                        )}
                                    </tr>
                                );
                            })}
                            {filteredTransactions.length === 0 && (
                                <tr>
                                    <td
                                        colSpan={canManage && onEditEntry ? 5 : 4}
                                        className="px-6 py-12 text-center text-muted-foreground"
                                    >
                                        Keine Buchungen gefunden.
                                    </td>
                                </tr>
                            )}
                        </tbody>
                    </table>
                </div>
            </div>
        </div>
    );
}
