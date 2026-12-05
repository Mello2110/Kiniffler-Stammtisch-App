"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.findMemberIdByName = exports.findMemberIdByEmail = exports.findMemberIdByPayPalName = exports.hasSystemKasseTag = exports.categorizeTransaction = void 0;
const RULES = [
    { category: 'contribution', keywords: ['beitrag', 'mitgliedsbeitrag', 'contribution'] },
    { category: 'penalty', keywords: ['strafe', 'penalty', 'kniffelstrafe'] },
    { category: 'expense', keywords: ['rechnung', 'invoice', 'server', 'hosting', 'cloudinary'] },
    { category: 'refund', keywords: ['erstattung', 'refund', 'rückzahlung'] },
];
function categorizeTransaction(amount, note, payerEmail) {
    const lowerNote = note.toLowerCase();
    // 1. Basic Keyword Matching
    for (const rule of RULES) {
        if (rule.keywords.some(k => lowerNote.includes(k))) {
            return rule.category;
        }
    }
    // 2. Specific Contribution Amounts (fallback)
    if ((amount === 5 || amount === 10 || amount === 20) && !(payerEmail === null || payerEmail === void 0 ? void 0 : payerEmail.includes('paypal.com'))) {
        // If it's a typical contribution amount and not a system transaction, guess contribution
        return 'contribution';
    }
    return 'uncategorized';
}
exports.categorizeTransaction = categorizeTransaction;
/**
 * Explicit opt-in tag for account-independent treasury bookings (userId: 'system').
 * Matches ONLY deliberate tags `#KASSE` or `KASSE:` so normal words like
 * "Stammtischkasse", "Wichtel Auszahlung", or "Auszahlung" never hijack member bookings.
 */
function hasSystemKasseTag(text) {
    if (!text)
        return false;
    return /(?:^|[\s(>„"'])(?:#kasse|kasse:)(?:$|[\s).,!?:;<“"'])/i.test(text);
}
exports.hasSystemKasseTag = hasSystemKasseTag;
function normalizeMatchString(value) {
    return value
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim();
}
async function fetchClubMemberDocs(db, clubId = 'club_original') {
    const clubMembersSnap = await db.collection('clubs').doc(clubId).collection('members').get();
    if (!clubMembersSnap.empty) {
        return clubMembersSnap.docs;
    }
    if (clubId === 'club_original') {
        const rootSnap = await db.collection('members').get();
        return rootSnap.docs;
    }
    return [];
}
/**
 * Attempts to find a member ID by their PayPal display name.
 * Primary matching strategy — checks club-scoped members first (with root fallback for club_original).
 */
async function findMemberIdByPayPalName(db, name, clubId = 'club_original') {
    if (!name)
        return null;
    const lowerName = normalizeMatchString(name);
    if (lowerName.length < 2)
        return null;
    const docs = await fetchClubMemberDocs(db, clubId);
    // 1. Exact match on paypalName
    for (const doc of docs) {
        const d = doc.data();
        if (d.paypalName && normalizeMatchString(d.paypalName) === lowerName) {
            return doc.id;
        }
    }
    // 2. Partial match (PayPal name contains member's paypalName or vice versa, min 3 chars)
    for (const doc of docs) {
        const d = doc.data();
        if (d.paypalName) {
            const pn = normalizeMatchString(d.paypalName);
            if (pn.length >= 3 && (lowerName.includes(pn) || pn.includes(lowerName))) {
                return doc.id;
            }
        }
    }
    return null;
}
exports.findMemberIdByPayPalName = findMemberIdByPayPalName;
/**
 * Attempts to find a member ID by email (paypalEmail first, then regular email).
 */
async function findMemberIdByEmail(db, email, clubId = 'club_original') {
    if (!email || !email.includes('@'))
        return null;
    const lowerEmail = email.toLowerCase().trim();
    const docs = await fetchClubMemberDocs(db, clubId);
    for (const doc of docs) {
        const d = doc.data();
        if (d.paypalEmail && String(d.paypalEmail).toLowerCase().trim() === lowerEmail) {
            return doc.id;
        }
    }
    for (const doc of docs) {
        const d = doc.data();
        if (d.email && String(d.email).toLowerCase().trim() === lowerEmail) {
            return doc.id;
        }
    }
    return null;
}
exports.findMemberIdByEmail = findMemberIdByEmail;
/**
 * Attempts to find a member ID by app name (last resort fallback).
 */
async function findMemberIdByName(db, name, clubId = 'club_original') {
    if (!name)
        return null;
    const lowerName = normalizeMatchString(name);
    if (lowerName.length < 2)
        return null;
    const docs = await fetchClubMemberDocs(db, clubId);
    for (const doc of docs) {
        const d = doc.data();
        if (d.name && normalizeMatchString(d.name) === lowerName)
            return doc.id;
    }
    for (const doc of docs) {
        const d = doc.data();
        if (d.name) {
            const dn = normalizeMatchString(d.name);
            if (dn.length >= 3 && lowerName.includes(dn))
                return doc.id;
        }
    }
    return null;
}
exports.findMemberIdByName = findMemberIdByName;
//# sourceMappingURL=categorization.js.map