import { categorizeTransaction, hasSystemKasseTag } from './categorization';
import { parsePayPalEmail } from './imapService';

describe('categorizeTransaction', () => {
    test('categorizes contribution by keyword', () => {
        expect(categorizeTransaction(15, 'Mitgliedsbeitrag März')).toBe('contribution');
        expect(categorizeTransaction(5, 'Beitrag')).toBe('contribution');
    });

    test('categorizes penalty by keyword', () => {
        expect(categorizeTransaction(2, 'Verspätungsstrafe')).toBe('penalty');
        expect(categorizeTransaction(1, 'Kniffelstrafe')).toBe('penalty');
    });

    test('categorizes expense by keyword', () => {
        expect(categorizeTransaction(-50, 'Hosting Rechnung')).toBe('expense');
        expect(categorizeTransaction(-10, 'Cloudinary Invoice')).toBe('expense');
    });

    test('categorizes contribution by specific amounts as fallback', () => {
        expect(categorizeTransaction(5, 'Test', 'payer@example.com')).toBe('contribution');
        expect(categorizeTransaction(10, 'Test', 'payer@example.com')).toBe('contribution');
    });

    test('returns uncategorized for unknown transactions', () => {
        expect(categorizeTransaction(123, 'Was ist das?')).toBe('uncategorized');
    });
});

describe('hasSystemKasseTag', () => {
    test('matches explicit #KASSE and KASSE: tags', () => {
        expect(hasSystemKasseTag('Spende #KASSE für den Stammtisch')).toBe(true);
        expect(hasSystemKasseTag('KASSE: Pfandgeld eingezahlt')).toBe(true);
        expect(hasSystemKasseTag('(#kasse)')).toBe(true);
    });

    test('does NOT match normal words like Stammtischkasse, Kasse, or Auszahlung', () => {
        expect(hasSystemKasseTag('Wichtel Auszahlung Trikot')).toBe(false);
        expect(hasSystemKasseTag('Für die Stammtischkasse')).toBe(false);
        expect(hasSystemKasseTag('Einzahlung in die Kasse')).toBe(false);
        expect(hasSystemKasseTag('Auszahlung 50 EUR')).toBe(false);
    });
});

describe('parsePayPalEmail', () => {
    test('parses German incoming PayPal deposit', () => {
        const res = parsePayPalEmail(
            'Marcel Müller hat dir 15,00 € gesendet. Transaktionscode: 7AB12345CD678901',
            'Marcel Müller hat dir 15,00 € gesendet'
        );
        expect(res).not.toBeNull();
        expect(res?.isDeposit).toBe(true);
        expect(res?.amount).toBe(15);
        expect(res?.nameOrEmail).toBe('Marcel Müller');
        expect(res?.transactionId).toBe('7AB12345CD678901');
    });

    test('parses German outgoing PayPal withdrawal (an <Name> gesendet)', () => {
        const res = parsePayPalEmail(
            'Du hast 50,00 € an Max Mustermann gesendet. Mitteilung: Wichtel Auszahlung. Transaktionscode: 9XY98765AB432100',
            'Du hast eine Zahlung gesendet'
        );
        expect(res).not.toBeNull();
        expect(res?.isDeposit).toBe(false);
        expect(res?.amount).toBe(50);
        expect(res?.nameOrEmail).toBe('Max Mustermann');
        expect(res?.transactionId).toBe('9XY98765AB432100');
    });

    test('parses German outgoing PayPal withdrawal with reversed wording (gesendet an)', () => {
        const res = parsePayPalEmail(
            'Zahlung gesendet an Lisa Weber\nBetrag: 50,00 EUR\nTransaktionscode: 5ZZ111222333444',
            'Beleg für deine Zahlung an Lisa Weber'
        );
        expect(res).not.toBeNull();
        expect(res?.isDeposit).toBe(false);
        expect(res?.amount).toBe(50);
        expect(res?.nameOrEmail).toBe('Lisa Weber');
    });

    test('falls back to external email on withdrawal if name pattern is absent', () => {
        const res = parsePayPalEmail(
            'Betrag: 50,00 €\nKontakt: max.mustermann@example.de\nService: service@paypal.de\nTransaktionscode: 1AA222333444555',
            'Du hast eine Zahlung gesendet'
        );
        expect(res).not.toBeNull();
        expect(res?.isDeposit).toBe(false);
        expect(res?.amount).toBe(50);
        expect(res?.nameOrEmail).toBe('max.mustermann@example.de');
    });

    test('ignores non-payment emails', () => {
        const res = parsePayPalEmail(
            'Neue Sicherheitsrichtlinien bei PayPal.',
            'Wichtige Änderungen an unseren Nutzungsbedingungen'
        );
        expect(res).toBeNull();
    });
});
