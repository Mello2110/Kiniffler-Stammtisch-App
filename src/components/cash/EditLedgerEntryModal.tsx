"use client";

import { useState } from "react";
import { X, DollarSign, Trash2, Users } from "lucide-react";
import { doc, updateDoc, deleteDoc, getDoc, serverTimestamp } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useAuth } from "@/contexts/AuthContext";
import { useClub } from "@/contexts/ClubContext";
import type { LedgerEntry, Member } from "@/types";
import { reconcileMemberBalance } from "@/lib/reconciliation";

interface EditLedgerEntryModalProps {
    entry: LedgerEntry;
    members?: Member[];
    onClose: () => void;
}

export function EditLedgerEntryModal({ entry, members = [], onClose }: EditLedgerEntryModalProps) {
    const { user } = useAuth();
    const { clubId, clubDoc } = useClub();
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [isDeleting, setIsDeleting] = useState(false);

    // Form State
    const [amount, setAmount] = useState(Math.abs(entry.amount).toString());
    const [description, setDescription] = useState(entry.description);
    const [assignedUserId, setAssignedUserId] = useState(entry.userId || "system");

    const canReassign = members.length > 0 && !entry.linkedDocId;

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!amount || !description) return;

        setIsSubmitting(true);
        try {
            const parsedAmount = parseFloat(amount);
            const finalAmount = entry.amount < 0 ? -Math.abs(parsedAmount) : Math.abs(parsedAmount);
            const nextUserId = canReassign ? assignedUserId : entry.userId;
            const userChanged = nextUserId !== entry.userId;

            const updatePayload: Record<string, unknown> = {
                amount: finalAmount,
                description,
                userId: nextUserId,
            };

            if (userChanged || entry.needsReview) {
                updatePayload.assignmentStatus =
                    nextUserId === "system" ? "system_intentional" : "matched";
                updatePayload.needsReview = false;
                updatePayload.reassignedBy = user?.uid || "admin";
                updatePayload.reassignedAt = serverTimestamp();
            }

            await updateDoc(clubDoc("ledger_entries", entry.id), updatePayload);
            if (clubId === "club_original") {
                await updateDoc(doc(db, "ledger_entries", entry.id), updatePayload).catch(() => {});
            }

            if (entry.type === 'penalty' && entry.linkedDocId) {
                const penaltyRef = clubDoc("penalties", entry.linkedDocId);
                const penaltySnap = await getDoc(penaltyRef);
                if (penaltySnap.exists()) {
                    await updateDoc(penaltyRef, {
                        amount: Math.abs(parsedAmount),
                        reason: description
                    });
                }
                if (clubId === "club_original") {
                    await updateDoc(doc(db, "penalties", entry.linkedDocId), {
                        amount: Math.abs(parsedAmount),
                        reason: description
                    }).catch(() => {});
                }
            } else if (entry.type === 'donation' && entry.linkedDocId) {
                const donationRef = clubDoc("donations", entry.linkedDocId);
                const donationSnap = await getDoc(donationRef);
                if (donationSnap.exists()) {
                    await updateDoc(donationRef, {
                        amount: Math.abs(parsedAmount)
                    });
                }
                if (clubId === "club_original") {
                    await updateDoc(doc(db, "donations", entry.linkedDocId), {
                        amount: Math.abs(parsedAmount)
                    }).catch(() => {});
                }
            }

            if (entry.userId && entry.userId !== "system") {
                reconcileMemberBalance(entry.userId, clubId).catch(console.error);
            }
            if (userChanged && nextUserId && nextUserId !== "system") {
                reconcileMemberBalance(nextUserId, clubId).catch(console.error);
            }
            onClose();
        } catch (error) {
            console.error("Error updating ledger entry:", error);
            alert("Fehler beim Aktualisieren des Eintrags.");
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleDelete = async () => {
        if (!window.confirm(`Möchtest du den Eintrag "${entry.description}" wirklich löschen?`)) {
            return;
        }

        setIsDeleting(true);
        try {
            await deleteDoc(clubDoc("ledger_entries", entry.id));
            if (clubId === "club_original") {
                await deleteDoc(doc(db, "ledger_entries", entry.id)).catch(() => {});
            }

            if (entry.linkedDocId) {
                if (entry.type === 'penalty') {
                    await deleteDoc(clubDoc("penalties", entry.linkedDocId));
                    if (clubId === "club_original") await deleteDoc(doc(db, "penalties", entry.linkedDocId)).catch(() => {});
                } else if (entry.type === 'contribution') {
                    await deleteDoc(clubDoc("contributions", entry.linkedDocId));
                    if (clubId === "club_original") await deleteDoc(doc(db, "contributions", entry.linkedDocId)).catch(() => {});
                } else if (entry.type === 'donation') {
                    await deleteDoc(clubDoc("donations", entry.linkedDocId));
                    if (clubId === "club_original") await deleteDoc(doc(db, "donations", entry.linkedDocId)).catch(() => {});
                }
            }

            reconcileMemberBalance(entry.userId, clubId).catch(console.error);
            onClose();
        } catch (error) {
            console.error("Error deleting ledger entry:", error);
            alert("Fehler beim Löschen des Eintrags.");
        } finally {
            setIsDeleting(false);
        }
    };

    const typeLabel = entry.type === 'penalty' ? 'Strafe' : 
                      entry.type === 'contribution' ? 'Beitrag' : 
                      entry.type === 'donation' ? 'Spende' : entry.type;

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 animate-in fade-in duration-200">
            <div className="relative w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-xl border border-border bg-card p-6 shadow-lg animate-in zoom-in-95 duration-200">
                <button
                    onClick={onClose}
                    className="absolute right-4 top-4 rounded-full p-1 text-muted-foreground hover:bg-muted"
                >
                    <X className="h-4 w-4" />
                </button>

                <div className="mb-6">
                    <h2 className="text-xl font-bold">Eintrag bearbeiten</h2>
                    <p className="text-sm text-muted-foreground">Offener Posten: {typeLabel}</p>
                </div>

                <form onSubmit={handleSubmit} className="space-y-4">
                    {canReassign && (
                        <div className="space-y-2">
                            <label className="text-sm font-medium flex items-center gap-1.5">
                                <Users className="h-3.5 w-3.5 text-primary" />
                                Zugeordnetes Konto
                            </label>
                            <select
                                value={assignedUserId}
                                onChange={(e) => setAssignedUserId(e.target.value)}
                                className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            >
                                <option value="system">Kasse / System (accountunabhängig)</option>
                                {members.map((m) => (
                                    <option key={m.id} value={m.id}>
                                        {m.name}
                                    </option>
                                ))}
                            </select>
                            <p className="text-[11px] text-muted-foreground">
                                Ändert, wessen Guthaben durch diese Buchung beeinflusst wird.
                            </p>
                        </div>
                    )}

                    <div className="space-y-2">
                        <label className="text-sm font-medium">Betrag (€)</label>
                        <div className="relative">
                            <DollarSign className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                            <input
                                type="number"
                                step="0.50"
                                min="0"
                                value={amount}
                                onChange={(e) => setAmount(e.target.value)}
                                placeholder="0.00"
                                className="w-full rounded-md border border-input bg-background pl-9 pr-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                required
                            />
                        </div>
                    </div>

                    <div className="space-y-2">
                        <label className="text-sm font-medium">Beschreibung</label>
                        <input
                            type="text"
                            value={description}
                            onChange={(e) => setDescription(e.target.value)}
                            placeholder="z.B. Beitrag Mai"
                            className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            required
                        />
                    </div>

                    <div className="flex gap-2 pt-4">
                        <button
                            type="button"
                            onClick={handleDelete}
                            disabled={isSubmitting || isDeleting}
                            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-md border border-red-500/20 bg-red-500/10 px-3 py-2 text-red-500 hover:bg-red-500/20 disabled:opacity-50 cursor-pointer"
                            title="Eintrag löschen"
                        >
                            <Trash2 className="w-5 h-5" />
                        </button>
                        <button
                            type="button"
                            onClick={onClose}
                            className="min-h-[44px] flex-1 rounded-md border border-input bg-background py-2 text-sm font-medium hover:bg-muted cursor-pointer"
                        >
                            Abbrechen
                        </button>
                        <button
                            type="submit"
                            disabled={isSubmitting || isDeleting}
                            className="min-h-[44px] flex-1 rounded-md bg-primary py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50 cursor-pointer"
                        >
                            {isSubmitting ? "Speichern..." : "Speichern"}
                        </button>
                    </div>
                </form>
            </div>
        </div>
    );
}
