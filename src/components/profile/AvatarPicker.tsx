"use client";

import { useState } from "react";
import { X, Check } from "lucide-react";
import { cn } from "@/lib/utils";
import { AVATAR_COLORS, getAvatarColorHex } from "@/lib/avatarColors";

// ============================================
// TYPES & INTERFACES
// ============================================

interface AvatarPickerProps {
    currentIcon: string;
    currentColor: string;   // Now a color KEY, e.g. "lachs", "indigo"
    memberName?: string;
    usedColors?: Record<string, string[]>; // colorKey -> names of other club members using this color
    onSelect: (icon: string, bgColor: string) => void;
    onClose: () => void;
}

function getInitials(name: string): string {
    const parts = (name || "??").trim().split(/\s+/);
    return parts.length > 1
        ? (parts[0][0] + parts[1][0]).toUpperCase()
        : parts[0].substring(0, 2).toUpperCase();
}

// ============================================
// COMPONENT
// ============================================

export function AvatarPicker({ currentIcon, currentColor, memberName, usedColors, onSelect, onClose }: AvatarPickerProps) {
    const [selectedKey, setSelectedKey] = useState(currentColor || "indigo");

    const handleConfirm = () => {
        onSelect(currentIcon || "", selectedKey);
        onClose();
    };

    // Calculate initials for preview
    const initials = getInitials(memberName || "??");

    const selectedHex = getAvatarColorHex(selectedKey);
    const selectedUsedBy = usedColors?.[selectedKey] ?? [];

    return (
        <div
            className="fixed inset-0 z-[110] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-300"
            onClick={(e) => e.target === e.currentTarget && onClose()}
        >
            <div className="bg-card border w-full max-w-lg rounded-2xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-300">
                {/* Header */}
                <div className="flex items-center justify-between p-4 border-b">
                    <h3 className="text-lg font-bold">Avatar-Farbe auswählen</h3>
                    <button
                        onClick={onClose}
                        className="p-2 hover:bg-muted rounded-full transition-colors"
                    >
                        <X className="h-5 w-5" />
                    </button>
                </div>

                <div className="p-6 space-y-6">
                    {/* Color Grid */}
                    <div className="space-y-3">
                        <label className="text-sm font-bold text-muted-foreground uppercase tracking-wider">
                            Farbe auswählen
                        </label>
                        <div className="grid grid-cols-4 gap-4">
                            {AVATAR_COLORS.map((color) => {
                                const isSelected = selectedKey === color.key;
                                const usedBy = usedColors?.[color.key] ?? [];
                                const titleText = usedBy.length > 0
                                    ? `${color.name} (verwendet von: ${usedBy.join(", ")})`
                                    : color.name;
                                return (
                                    <button
                                        key={color.key}
                                        type="button"
                                        onClick={() => setSelectedKey(color.key)}
                                        className={cn(
                                            "h-16 w-full rounded-2xl transition-all flex items-center justify-center relative cursor-pointer",
                                            isSelected
                                                ? "ring-4 ring-offset-2 ring-primary ring-offset-background scale-105 shadow-lg z-10"
                                                : "hover:scale-105 shadow hover:shadow-md"
                                        )}
                                        style={{ backgroundColor: color.hex }}
                                        title={titleText}
                                    >
                                        {isSelected && (
                                            <div className="absolute inset-0 flex items-center justify-center bg-black/25 rounded-2xl">
                                                <Check className="h-8 w-8 text-white drop-shadow-md" />
                                            </div>
                                        )}
                                        {usedBy.length > 0 && (
                                            <div className="absolute bottom-1 right-1 flex -space-x-1 pointer-events-none">
                                                {usedBy.slice(0, 2).map((uName, idx) => (
                                                    <span
                                                        key={`${color.key}-${idx}`}
                                                        className="px-1 py-0.5 rounded-md bg-black/55 text-white text-[9px] font-bold leading-none backdrop-blur-sm"
                                                    >
                                                        {getInitials(uName)}
                                                    </span>
                                                ))}
                                                {usedBy.length > 2 && (
                                                    <span className="px-1 py-0.5 rounded-md bg-black/55 text-white text-[9px] font-bold leading-none">
                                                        +{usedBy.length - 2}
                                                    </span>
                                                )}
                                            </div>
                                        )}
                                    </button>
                                );
                            })}
                        </div>
                        {selectedUsedBy.length > 0 && (
                            <p className="text-xs text-muted-foreground">
                                Hinweis: Diese Farbe wird bereits von <span className="font-semibold text-foreground">{selectedUsedBy.join(", ")}</span> genutzt (du kannst sie trotzdem wählen).
                            </p>
                        )}
                    </div>

                    {/* Preview */}
                    <div className="space-y-3">
                        <label className="text-sm font-bold text-muted-foreground uppercase tracking-wider">
                            Vorschau
                        </label>
                        <div className="flex justify-center">
                            <div
                                className="h-24 w-24 rounded-full flex items-center justify-center text-white text-4xl font-bold uppercase tracking-wider shadow-lg select-none"
                                style={{ backgroundColor: selectedHex }}
                            >
                                {initials}
                            </div>
                        </div>
                    </div>
                </div>

                {/* Actions */}
                <div className="p-4 border-t flex gap-3">
                    <button
                        onClick={onClose}
                        className="flex-1 px-4 py-3 rounded-xl border bg-background hover:bg-muted font-bold transition-all"
                    >
                        Abbrechen
                    </button>
                    <button
                        onClick={handleConfirm}
                        className="flex-1 px-4 py-3 rounded-xl bg-primary text-primary-foreground hover:bg-primary/90 font-bold transition-all"
                    >
                        Speichern
                    </button>
                </div>
            </div>
        </div>
    );
}
