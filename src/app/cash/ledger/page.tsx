"use client";

import { useMemo, useState } from "react";
import { query, orderBy } from "firebase/firestore";
import { useFirestoreQuery } from "@/hooks/useFirestoreQuery";
import type { LedgerEntry, Member } from "@/types";
import { PayPalLedger } from "@/components/cash/PayPalLedger";
import { EditLedgerEntryModal } from "@/components/cash/EditLedgerEntryModal";
import { useAuth } from "@/contexts/AuthContext";
import { useClub } from "@/contexts/ClubContext";
import { Wallet, ChevronLeft } from "lucide-react";
import Link from "next/link";

export default function LedgerPage() {
    const { user } = useAuth();
    const { clubId, clubCollection } = useClub();
    const [editingEntry, setEditingEntry] = useState<LedgerEntry | null>(null);

    // Fetch members for assignment lookup
    const qMembers = useMemo(() => query(clubCollection("members"), orderBy("name", "asc")), [clubId, clubCollection]);
    const { data: members } = useFirestoreQuery<Member>(qMembers);

    const canManageFinance = useMemo(() => {
        if (!user) return false;
        const me = (members || []).find((m) => m.id === user.uid);
        if (!me) return false;
        return (
            me.isAdmin === true ||
            me.role === "Admin" ||
            me.role === "Kassenwart" ||
            (Array.isArray(me.roles) &&
                (me.roles.includes("Admin") || me.roles.includes("Kassenwart")))
        );
    }, [user, members]);

    return (
        <div className="space-y-8 pb-10">
            {/* Header section with back button */}
            <div className="flex flex-col gap-4">
                <Link
                    href="/cash"
                    className="flex items-center gap-2 text-sm text-muted-foreground hover:text-primary transition-colors w-fit"
                >
                    <ChevronLeft className="h-4 w-4" />
                    Zurück zur Vereinskasse
                </Link>

                <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-primary/10 via-background to-background border p-8 md:p-12">
                    <div className="relative z-10 flex flex-col md:flex-row md:items-end justify-between gap-6">
                        <div className="space-y-4 max-w-2xl">
                            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-primary/10 text-primary text-xs font-bold tracking-wider uppercase">
                                <Wallet className="h-3 w-3" />
                                Digital Ledger
                            </div>
                            <h1 className="text-4xl md:text-5xl font-black tracking-tight outfit">
                                Digital <span className="text-primary italic">Ledger</span>
                            </h1>
                            <p className="text-muted-foreground text-lg leading-relaxed">
                                Alle Kassen- und PayPal-Transaktionen auf einen Blick. Kassenwart und Admin können
                                Einträge hier jederzeit prüfen und bei Bedarf neu zuordnen.
                            </p>
                        </div>
                    </div>
                </div>
            </div>

            <PayPalLedger
                members={members}
                canManage={canManageFinance}
                onEditEntry={(entry) => setEditingEntry(entry)}
            />

            {editingEntry && canManageFinance && (
                <EditLedgerEntryModal
                    entry={editingEntry}
                    members={members}
                    onClose={() => setEditingEntry(null)}
                />
            )}
        </div>
    );
}
