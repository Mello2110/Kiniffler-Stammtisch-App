"use client";

import { useState, useMemo } from "react";
import { format, parseISO } from "date-fns";
import { Trash2, Plus, Search, Pencil } from "lucide-react";
import { collection, query, orderBy, addDoc, deleteDoc, doc, setDoc, serverTimestamp, getDocs, where } from "firebase/firestore";
import { useFirestoreQuery } from "@/hooks/useFirestoreQuery";
import { db } from "@/lib/firebase";
import { useClub } from "@/contexts/ClubContext";
import type { Expense, Member } from "@/types";
import { DeleteConfirmationModal } from "@/components/common/DeleteConfirmationModal";

// ============================================
// PROPS
// ============================================
interface ExpensesTableProps {
    onEdit?: (expense: Expense) => void;
    canManage: boolean;
    members: Member[];
}

export function ExpensesTable({ onEdit, canManage, members }: ExpensesTableProps) {
    const { clubId, clubCollection, clubDoc } = useClub();
    // ============================================
    // STATE
    // ============================================
    const [isAdding, setIsAdding] = useState(false);

    // --- Add Form State ---
    const [desc, setDesc] = useState("");
    const [amount, setAmount] = useState("");
    const [date, setDate] = useState(new Date().toISOString().split('T')[0]);
    const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([]);
    const [isSaving, setIsSaving] = useState(false);

    const toggleMemberSelection = (id: string) => {
        setSelectedMemberIds((prev) =>
            prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
        );
    };

    const selectAllMembers = () => {
        setSelectedMemberIds(members.map((m) => m.id));
    };

    const clearSelectedMembers = () => {
        setSelectedMemberIds([]);
    };

    // --- Search and Filter State ---
    const [filter, setFilter] = useState("");
    const [isCleaning, setIsCleaning] = useState(false);

    const handleCleanDatabase = async () => {
        setIsCleaning(true);
        try {
            const expensesSnap = await getDocs(clubCollection("expenses"));
            const validExpenseIds = new Set(expensesSnap.docs.map(doc => doc.id));

            const ledgerSnap = await getDocs(clubCollection("ledger_entries"));

            let deletedCount = 0;
            for (const docSnap of ledgerSnap.docs) {
                const data = docSnap.data();
                if (data.type === "expense" && data.linkedDocId) {
                    if (!validExpenseIds.has(data.linkedDocId)) {
                        await deleteDoc(docSnap.ref);
                        deletedCount++;
                    }
                }
            }
            alert(`Database cleaned! Deleted ${deletedCount} orphaned ledger entries. Your balances should now be correct.`);
            window.location.reload();
        } catch (error) {
            console.error("Error cleaning database:", error);
            alert("Error cleaning database. See console.");
        } finally {
            setIsCleaning(false);
        }
    };
    const [deletingExpense, setDeletingExpense] = useState<Expense | null>(null);

    // ============================================
    // HOOKS
    // ============================================
    const q = useMemo(() => query(clubCollection("expenses"), orderBy("date", "desc")), [clubId, clubCollection]);
    const { data: expenses } = useFirestoreQuery<Expense>(q);

    // ============================================
    // HANDLERS
    // ============================================
    const handleAdd = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!desc || !amount || selectedMemberIds.length === 0 || isSaving) return;

        const parsedAmount = parseFloat(amount);
        if (isNaN(parsedAmount) || parsedAmount <= 0) return;

        const targetMembers = members.filter((m) => selectedMemberIds.includes(m.id));
        if (targetMembers.length === 0) return;

        setIsSaving(true);
        try {
            for (const member of targetMembers) {
                const expensePayload = {
                    description: desc.trim(),
                    amount: parsedAmount,
                    date,
                    memberId: member.id,
                    memberName: member.name,
                    createdAt: serverTimestamp()
                };
                // 1. Create expense record in club-scoped collection
                const expenseRef = await addDoc(clubCollection("expenses"), expensePayload);

                const memberLedgerPayload = {
                    userId: member.id,
                    amount: parsedAmount,
                    type: "expense",
                    description: `Ausgabe: ${desc.trim()}`,
                    date,
                    createdAt: serverTimestamp(),
                    linkedDocId: expenseRef.id,
                };
                // 2. Positive ledger entry for the member
                const memberLedgerRef = await addDoc(clubCollection("ledger_entries"), memberLedgerPayload);

                const sysLedgerPayload = {
                    userId: "system",
                    amount: -parsedAmount,
                    type: "expense",
                    description: `Kassenabgang: ${desc.trim()} (${member.name})`,
                    date,
                    createdAt: serverTimestamp(),
                    linkedDocId: expenseRef.id,
                };
                // 3. Negative ledger entry for system
                const sysLedgerRef = await addDoc(clubCollection("ledger_entries"), sysLedgerPayload);

                if (clubId === "club_original") {
                    await setDoc(doc(db, "expenses", expenseRef.id), expensePayload).catch(() => {});
                    await setDoc(doc(db, "ledger_entries", memberLedgerRef.id), memberLedgerPayload).catch(() => {});
                    await setDoc(doc(db, "ledger_entries", sysLedgerRef.id), sysLedgerPayload).catch(() => {});
                }
            }

            setDesc("");
            setAmount("");
            setSelectedMemberIds([]);
            setIsAdding(false);
        } catch (error) {
            console.error("Error adding expense:", error);
        } finally {
            setIsSaving(false);
        }
    };

    const handleDelete = async () => {
        if (!deletingExpense) return;
        try {
            // First, delete any attached ledger entries in club
            const q = query(clubCollection("ledger_entries"), where("linkedDocId", "==", deletingExpense.id));
            const snapshot = await getDocs(q);
            const deletePromises = snapshot.docs.map(docSnap => deleteDoc(docSnap.ref));
            await Promise.all(deletePromises);

            // Then delete the expense itself
            await deleteDoc(clubDoc("expenses", deletingExpense.id));
            if (clubId === "club_original") {
                const rootLedgerSnap = await getDocs(
                    query(collection(db, "ledger_entries"), where("linkedDocId", "==", deletingExpense.id))
                );
                await Promise.all(rootLedgerSnap.docs.map(docSnap => deleteDoc(docSnap.ref).catch(() => {})));
                await deleteDoc(doc(db, "expenses", deletingExpense.id)).catch(() => {});
            }
            setDeletingExpense(null);
        } catch (error) {
            console.error("Error deleting expense:", error);
        }
    };


    // ============================================
    // FILTERING
    // ============================================
    const filteredExpenses = expenses.filter(expense => {
        if (!filter) return true;
        const lowerFilter = filter.toLowerCase();
        const memberLabel = expense.memberName || "Nicht zugeordnet";
        return (
            expense.description.toLowerCase().includes(lowerFilter) ||
            memberLabel.toLowerCase().includes(lowerFilter) ||
            format(parseISO(expense.date), "yyyy-MM-dd").includes(lowerFilter) ||
            expense.amount.toString().includes(lowerFilter)
        );
    });

    // ============================================
    // RENDER
    // ============================================
    return (
        <div className="space-y-4">
            <div className="flex justify-between items-center h-[34px]">
                <h2 className="text-xl font-semibold">Expenses</h2>
                {canManage && (
                    <div className="flex items-center gap-2">
                        <button
                            onClick={handleCleanDatabase}
                            disabled={isCleaning}
                            className="text-xs bg-red-500/10 text-red-500 hover:bg-red-500/20 px-3 py-1.5 rounded-md font-medium transition-colors disabled:opacity-50"
                        >
                            {isCleaning ? "Cleaning..." : "Clean Database"}
                        </button>
                        <button
                            onClick={() => setIsAdding(!isAdding)}
                            className="text-xs bg-primary/10 text-primary hover:bg-primary/20 px-3 py-1.5 rounded-md font-medium transition-colors flex items-center gap-1"
                        >
                            {isAdding ? "Cancel" : <><Plus className="h-3 w-3" /> Add Expense</>}
                        </button>
                    </div>
                )}
            </div>

            {/* Search Bar */}
            <div className="flex items-center gap-2 rounded-lg border bg-card px-3 py-2">
                <Search className="h-4 w-4 text-muted-foreground" />
                <input
                    type="text"
                    placeholder="Search expenses..."
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                    className="flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
                />
            </div>

            {/* Add Form */}
            {isAdding && (
                <form onSubmit={handleAdd} className="space-y-4 p-4 bg-muted/30 rounded-xl border">
                    {/* Row 1: Member multi-select */}
                    <div className="space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                                Mitglied(er) auswählen * ({selectedMemberIds.length}/{members.length})
                            </label>
                            <div className="flex items-center gap-2">
                                <button
                                    type="button"
                                    onClick={selectAllMembers}
                                    className="text-[11px] font-bold text-primary hover:underline cursor-pointer"
                                >
                                    Alle auswählen
                                </button>
                                {selectedMemberIds.length > 0 && (
                                    <button
                                        type="button"
                                        onClick={clearSelectedMembers}
                                        className="text-[11px] font-semibold text-muted-foreground hover:text-foreground cursor-pointer"
                                    >
                                        Leeren
                                    </button>
                                )}
                            </div>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                            {members.map((m) => {
                                const isSelected = selectedMemberIds.includes(m.id);
                                return (
                                    <button
                                        key={m.id}
                                        type="button"
                                        onClick={() => toggleMemberSelection(m.id)}
                                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                                            isSelected
                                                ? "bg-primary text-primary-foreground border-primary shadow-sm"
                                                : "bg-background border-border text-muted-foreground hover:text-foreground hover:border-primary/40"
                                        }`}
                                    >
                                        {m.name}
                                    </button>
                                );
                            })}
                        </div>
                        {selectedMemberIds.length > 1 && parseFloat(amount) > 0 && (
                            <p className="text-[11px] text-primary font-medium">
                                Sammelbuchung: {selectedMemberIds.length} Mitglieder × €{parseFloat(amount).toFixed(2)} ={" "}
                                <strong>€{(selectedMemberIds.length * parseFloat(amount)).toFixed(2)} gesamt</strong> (jeweils als Guthaben gutgeschrieben)
                            </p>
                        )}
                    </div>
                    {/* Row 2: Description, Amount, Date, Save */}
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                        <div className="sm:col-span-5 space-y-1">
                            <label className="text-xs font-medium">Beschreibung</label>
                            <input
                                value={desc}
                                onChange={e => setDesc(e.target.value)}
                                className="w-full min-h-[44px] text-sm px-3 py-2 rounded-md border bg-background"
                                placeholder="z.B. Wichtel Trikotzuschuss, Bier, Snacks..."
                                required
                                autoFocus
                            />
                        </div>
                        <div className="sm:col-span-2 space-y-1">
                            <label className="text-xs font-medium">Betrag / Pers. (€)</label>
                            <input
                                type="number"
                                step="0.01"
                                min="0.01"
                                value={amount}
                                onChange={e => setAmount(e.target.value)}
                                className="w-full min-h-[44px] text-sm px-3 py-2 rounded-md border bg-background"
                                placeholder="50.00"
                                required
                            />
                        </div>
                        <div className="sm:col-span-3 space-y-1">
                            <label className="text-xs font-medium">Datum</label>
                            <input
                                type="date"
                                value={date}
                                onChange={e => setDate(e.target.value)}
                                className="w-full min-h-[44px] text-sm px-3 py-2 rounded-md border bg-background"
                                required
                            />
                        </div>
                        <div className="sm:col-span-2">
                            <button
                                type="submit"
                                disabled={isSaving || selectedMemberIds.length === 0}
                                className="w-full min-h-[44px] px-4 bg-primary text-primary-foreground text-sm font-medium rounded-md hover:bg-primary/90 disabled:opacity-50 cursor-pointer"
                            >
                                {isSaving ? "Buche..." : selectedMemberIds.length > 1 ? `${selectedMemberIds.length}× Buchen` : "Speichern"}
                            </button>
                        </div>
                    </div>
                </form>
            )}

            {/* Table */}
            <div className="rounded-lg border overflow-hidden">
                <table className="w-full text-sm">
                    <thead>
                        <tr className="bg-muted/50 border-b">
                            <th className="h-12 px-4 text-left align-middle font-medium text-muted-foreground">Date</th>
                            <th className="h-12 px-4 text-left align-middle font-medium text-muted-foreground">Member</th>
                            <th className="h-12 px-4 text-left align-middle font-medium text-muted-foreground">Description</th>
                            <th className="h-12 px-4 text-right align-middle font-medium text-muted-foreground">Amount</th>
                            <th className="h-12 px-4 text-right align-middle font-medium text-muted-foreground">Actions</th>
                        </tr>
                    </thead>
                    <tbody>
                        {filteredExpenses.length > 0 ? (
                            filteredExpenses.map(expense => (
                                <tr key={expense.id} className="border-b last:border-0 hover:bg-muted/50">
                                    <td className="p-4 align-middle text-muted-foreground">{format(parseISO(expense.date), "MMM d")}</td>
                                    <td className="p-4 align-middle">
                                        {expense.memberName ? (
                                            <span className="font-medium">{expense.memberName}</span>
                                        ) : (
                                            <span className="text-muted-foreground italic text-xs">Nicht zugeordnet</span>
                                        )}
                                    </td>
                                    <td className="p-4 align-middle font-medium">{expense.description}</td>
                                    <td className="p-4 align-middle text-right font-bold">€{expense.amount.toFixed(2)}</td>
                                    <td className="p-4 align-middle text-right">
                                        {canManage && (
                                            <div className="flex justify-end gap-2">
                                                <button
                                                    onClick={() => onEdit?.(expense)}
                                                    className="p-2 text-muted-foreground hover:text-primary transition-colors"
                                                    title="Edit"
                                                >
                                                    <Pencil className="h-4 w-4" />
                                                </button>
                                                <button
                                                    onClick={() => setDeletingExpense(expense)}
                                                    className="p-2 text-muted-foreground hover:text-primary transition-colors"
                                                    title="Delete"
                                                >
                                                    <Trash2 className="h-4 w-4" />
                                                </button>
                                            </div>
                                        )}
                                    </td>
                                </tr>
                            ))
                        ) : (
                            <tr>
                                <td colSpan={5} className="h-24 text-center align-middle text-muted-foreground">No expenses found.</td>
                            </tr>
                        )}
                    </tbody>
                </table>
            </div>

            <DeleteConfirmationModal
                isOpen={!!deletingExpense}
                onClose={() => setDeletingExpense(null)}
                onConfirm={handleDelete}
                title="Ausgabe löschen"
                description="Bist du sicher, dass du diese Ausgabe löschen möchtest? Das Guthaben wird dadurch neu berechnet."
            />
        </div>
    );
}
