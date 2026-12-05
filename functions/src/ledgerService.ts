import * as admin from 'firebase-admin';
import {
    LedgerAssignmentStatus,
    LedgerEntry,
    LedgerEntrySource,
    LedgerTransactionCategory
} from './types';

export interface LedgerEntryMetadata {
    assignmentStatus?: LedgerAssignmentStatus;
    needsReview?: boolean;
    rawCounterparty?: string;
    rawNote?: string;
    source?: LedgerEntrySource;
}

/**
 * Creates a new ledger entry for a user, effectively changing their virtual balance.
 * Uses a Firestore transaction to ensure atomicity.
 */
export async function createLedgerEntry(
    db: admin.firestore.Firestore,
    userId: string,
    amount: number,
    type: LedgerTransactionCategory,
    description: string,
    paypalTxId?: string,
    linkedDocId?: string,
    transactionDateIso?: string,
    clubId: string = 'club_original',
    metadata?: LedgerEntryMetadata
): Promise<boolean> {
    try {
        const created = await db.runTransaction(async (transaction) => {
            const clubLedgersCol = db.collection('clubs').doc(clubId).collection('ledger_entries');
            const rootLedgersCol = db.collection('ledger_entries');

            // Idempotency check if paypalTxId is provided
            if (paypalTxId) {
                const existingClubSnap = await transaction.get(
                    clubLedgersCol.where('paypalTxId', '==', paypalTxId).limit(1)
                );
                if (!existingClubSnap.empty) {
                    console.log(`Ledger entry for PayPal Tx ${paypalTxId} already exists in club ${clubId}. Skipping.`);
                    return false;
                }
                if (clubId === 'club_original') {
                    const existingRootSnap = await transaction.get(
                        rootLedgersCol.where('paypalTxId', '==', paypalTxId).limit(1)
                    );
                    if (!existingRootSnap.empty) {
                        console.log(`Ledger entry for PayPal Tx ${paypalTxId} already exists in root. Skipping.`);
                        return false;
                    }
                }
            }

            const docRef = clubLedgersCol.doc();
            const effectiveDateIso = transactionDateIso || new Date().toISOString();
            const newEntry: Partial<LedgerEntry> = {
                id: docRef.id,
                userId,
                amount,
                type,
                description,
                date: effectiveDateIso,
                createdAt: admin.firestore.Timestamp.fromDate(new Date(effectiveDateIso)),
            };

            if (paypalTxId) newEntry.paypalTxId = paypalTxId;
            if (linkedDocId) newEntry.linkedDocId = linkedDocId;
            if (metadata?.assignmentStatus) newEntry.assignmentStatus = metadata.assignmentStatus;
            if (typeof metadata?.needsReview === 'boolean') newEntry.needsReview = metadata.needsReview;
            if (metadata?.rawCounterparty) newEntry.rawCounterparty = metadata.rawCounterparty.slice(0, 120);
            if (metadata?.rawNote) newEntry.rawNote = metadata.rawNote.slice(0, 160);
            if (metadata?.source) newEntry.source = metadata.source;

            transaction.set(docRef, newEntry);
            // Non-destructive dual write to root ledger_entries for club_original
            if (clubId === 'club_original') {
                transaction.set(rootLedgersCol.doc(docRef.id), newEntry);
            }
            return true;
        });

        return created;
    } catch (error) {
        console.error('Error creating ledger entry:', error);
        return false;
    }
}
