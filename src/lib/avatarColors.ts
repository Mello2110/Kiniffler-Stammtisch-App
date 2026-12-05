// ============================================
// SHARED AVATAR COLOR PALETTE
// ============================================
// This is the single source of truth for avatar colors.
// Colors are stored as CSS hex values and referenced by key in the database.
// We do NOT use Tailwind class strings because Tailwind purges dynamic classes at build time.

export interface AvatarColor {
    key: string;    // The value stored in the database (avatar.bgColor)
    name: string;   // Human-readable German name
    hex: string;    // CSS hex color - used directly via style={{ backgroundColor }}
}

export const AVATAR_COLORS: AvatarColor[] = [
    { key: "lachs",       name: "Lachs",      hex: "#fb7185" }, // rose-400
    { key: "kaminrot",    name: "Kaminrot",   hex: "#dc2626" }, // red-600
    { key: "orange",      name: "Orange",     hex: "#f97316" }, // orange-500
    { key: "bernstein",   name: "Bernstein",  hex: "#f59e0b" }, // amber-500
    { key: "zitrone",     name: "Zitrone",    hex: "#facc15" }, // yellow-400
    { key: "limette",     name: "Limette",    hex: "#84cc16" }, // lime-500
    { key: "minze",       name: "Minze",      hex: "#34d399" }, // emerald-400
    { key: "smaragd",     name: "Smaragd",    hex: "#059669" }, // emerald-600
    { key: "tuerkis",     name: "Türkis",     hex: "#14b8a6" }, // teal-500
    { key: "cyan",        name: "Cyan",       hex: "#06b6d4" }, // cyan-500
    { key: "himmelblau",  name: "Himmelblau", hex: "#0ea5e9" }, // sky-500
    { key: "ozean",       name: "Ozeanblau",  hex: "#2563eb" }, // blue-600
    { key: "indigo",      name: "Indigo",     hex: "#6366f1" }, // indigo-500
    { key: "violett",     name: "Violett",    hex: "#8b5cf6" }, // violet-500
    { key: "fuchsia",     name: "Fuchsia",    hex: "#d946ef" }, // fuchsia-500
    { key: "pink",        name: "Pink",       hex: "#f472b6" }, // pink-400
];

// Lookup helpers
export const AVATAR_COLOR_KEYS = AVATAR_COLORS.map(c => c.key);

const COLOR_HEX_BY_KEY = new Map<string, string>(
    AVATAR_COLORS.map(c => [c.key, c.hex])
);

const LEGACY_TAILWIND_TO_KEY: Record<string, string> = {
    "bg-rose-400": "lachs",
    "bg-rose-500": "lachs",
    "bg-red-500": "kaminrot",
    "bg-red-600": "kaminrot",
    "bg-orange-500": "orange",
    "bg-amber-500": "bernstein",
    "bg-yellow-400": "zitrone",
    "bg-yellow-500": "zitrone",
    "bg-lime-500": "limette",
    "bg-emerald-400": "minze",
    "bg-emerald-500": "minze",
    "bg-emerald-600": "smaragd",
    "bg-green-600": "smaragd",
    "bg-teal-500": "tuerkis",
    "bg-cyan-500": "cyan",
    "bg-sky-500": "himmelblau",
    "bg-blue-500": "ozean",
    "bg-blue-600": "ozean",
    "bg-indigo-500": "indigo",
    "bg-violet-500": "violett",
    "bg-purple-500": "violett",
    "bg-fuchsia-500": "fuchsia",
    "bg-pink-400": "pink",
    "bg-pink-500": "pink",
};

const DEFAULT_COLOR_KEY = "indigo";
const DEFAULT_COLOR_HEX = "#6366f1";
const HEX_COLOR_REGEX = /^#[0-9a-f]{6}$/i;

export interface MemberColorSource {
    id?: string;
    avatar?: {
        bgColor?: string;
    };
}

/**
 * Normalizes a stored color key (supports semantic keys and legacy Tailwind class names).
 * Returns null if the value is not a recognized key.
 */
export function normalizeAvatarColorKey(rawKey?: string | null): string | null {
    if (!rawKey) return null;
    const trimmed = rawKey.trim();
    if (COLOR_HEX_BY_KEY.has(trimmed)) return trimmed;
    if (LEGACY_TAILWIND_TO_KEY[trimmed]) return LEGACY_TAILWIND_TO_KEY[trimmed];
    return null;
}

/**
 * Deterministic fallback color key based on a seed (typically member.id).
 * Ensures members who have not yet picked a custom color still receive a
 * consistent, distinct color across avatars, tables, and charts.
 */
export function getFallbackColorKey(seed?: string | null): string {
    if (!seed) return DEFAULT_COLOR_KEY;
    let hash = 5381;
    for (let i = 0; i < seed.length; i++) {
        hash = ((hash << 5) + hash + seed.charCodeAt(i)) >>> 0;
    }
    return AVATAR_COLOR_KEYS[hash % AVATAR_COLOR_KEYS.length] ?? DEFAULT_COLOR_KEY;
}

export function getAvatarColorHex(key?: string | null): string {
    if (!key) return DEFAULT_COLOR_HEX;
    const trimmed = key.trim();
    if (HEX_COLOR_REGEX.test(trimmed)) return trimmed;
    const normalized = normalizeAvatarColorKey(trimmed);
    if (normalized) return COLOR_HEX_BY_KEY.get(normalized) ?? DEFAULT_COLOR_HEX;
    return DEFAULT_COLOR_HEX;
}

/**
 * Single source of truth for resolving a member's semantic color key.
 */
export function getMemberColorKey(member?: MemberColorSource | null): string {
    const explicit = normalizeAvatarColorKey(member?.avatar?.bgColor);
    if (explicit) return explicit;
    return getFallbackColorKey(member?.id);
}

/**
 * Single source of truth for resolving a member's CSS hex color.
 * Used across MemberAvatar, Statistik charts/tables, Season views, Hall of Fame, etc.
 */
export function getMemberColorHex(member?: MemberColorSource | null): string {
    const raw = member?.avatar?.bgColor?.trim();
    if (raw && HEX_COLOR_REGEX.test(raw)) return raw;
    return getAvatarColorHex(getMemberColorKey(member));
}

/**
 * Builds a memberId -> hexColor lookup map for charts and lists.
 */
export function buildMemberColorMap(
    members: Array<{ id: string; avatar?: { bgColor?: string } }>
): Map<string, string> {
    return new Map(members.map(m => [m.id, getMemberColorHex(m)]));
}
