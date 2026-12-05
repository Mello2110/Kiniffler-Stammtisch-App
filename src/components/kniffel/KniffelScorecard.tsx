"use client";

import { useState, useMemo, useCallback, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { doc, setDoc, updateDoc, addDoc, collection, serverTimestamp, getDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useLanguage } from "@/contexts/LanguageContext";
import { useClub } from "@/contexts/ClubContext";
import { triggerHaptic } from "@/lib/haptics";
import { DEFAULT_CLUB_RULESET } from "@/lib/defaultRuleset";
import { placementPoints as calcPlacementPoints } from "@/lib/seasonPoints";
import { getMemberColorHex } from "@/lib/avatarColors";
import { ArrowUpDown, ArrowUp, ArrowDown, X, ChevronDown, AlertCircle, GripVertical, Maximize, Minimize, Dice1, Dice2, Dice3, Dice4, Dice5, Dice6, Dices, Route, Signpost, Home, TrendingUp, ArrowUpRight, Star, Shuffle, Sigma } from "lucide-react";
import { cn } from "@/lib/utils";
import { Toast, useToast } from "@/components/common/Toast";
import type { Member, KniffelSheet, KniffelScores, ScoreValue, Player, GuestPlayer } from "@/types";
import { isMember, isGuest } from "@/types";
import {
    DndContext,
    closestCenter,
    PointerSensor,
    useSensor,
    useSensors,
    DragEndEvent
} from "@dnd-kit/core";
import {
    arrayMove,
    SortableContext,
    horizontalListSortingStrategy,
    useSortable
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { DiceCountEntryModal, UPPER_FIELD_MULTIPLIERS } from "./DiceCountEntryModal";
import { NumpadEntryModal } from "./NumpadEntryModal";

interface KniffelScorecardProps {
    sheet: KniffelSheet;
    members: Member[];
    externalFullscreen?: boolean;
    onExitFullscreen?: () => void;
}

type ScoreField = keyof KniffelScores;
type SortMethod = "scoreHigh" | "scoreLow" | "alphabet" | "manual";

const UPPER_FIELDS: ScoreField[] = ["ones", "twos", "threes", "fours", "fives", "sixes"];
const LOWER_FIELDS: ScoreField[] = ["threeOfAKind", "fourOfAKind", "fullHouse", "smallStraight", "largeStraight", "kniffel", "chance"];

// Fields with fixed point values (toggle-click)
const FIXED_POINT_FIELDS: Partial<Record<ScoreField, number>> = {
    fullHouse: 25,
    smallStraight: 30,
    largeStraight: 40,
    kniffel: 50,
};

// Sortable Player Header component - extracted to comply with React Rules of Hooks
interface SortablePlayerHeaderProps {
    player: Player;
    isReorderMode: boolean;
    isFullscreen: boolean;
    dict: any;
}

function SortablePlayerHeader({ player, isReorderMode, isFullscreen, isActive, dict }: SortablePlayerHeaderProps & { isActive?: boolean }) {
    const {
        attributes,
        listeners,
        setNodeRef,
        transform,
        transition,
        isDragging
    } = useSortable({ id: player.id, disabled: !isReorderMode });

    const playerColorHex = isMember(player) ? getMemberColorHex(player) : null;

    const style = {
        transform: CSS.Transform.toString(transform),
        transition,
        ...(playerColorHex ? { borderTop: `3px solid ${playerColorHex}` } : {}),
    };

    return (
        <th
            ref={setNodeRef}
            style={style}
            className={cn(
                "text-center p-2 font-semibold border-b border-white/10 min-w-[96px] sm:min-w-[108px]",
                isFullscreen && "min-w-[88px] sm:min-w-[100px]",
                isDragging && "opacity-50 z-50",
                isActive ? "bg-primary/20 border-primary/40 text-primary glow-active-player" : "bg-secondary"
            )}
        >
            <div className="flex flex-col items-center gap-1 min-w-0">
                {isReorderMode && (
                    <div
                        {...attributes}
                        {...listeners}
                        className="cursor-grab active:cursor-grabbing p-1 hover:bg-white/10 rounded transition-colors"
                    >
                        <GripVertical className="h-4 w-4 text-primary" />
                    </div>
                )}
                <div className="flex items-center justify-center gap-1.5 w-full min-w-0">
                    {playerColorHex && (
                        <span
                            className="inline-block w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: playerColorHex }}
                        />
                    )}
                    <span
                        title={player.name}
                        className="block truncate text-center text-xs sm:text-sm font-bold"
                    >{player.name}</span>
                </div>
                {isGuest(player) && (
                    <span className="text-[10px] px-1.5 py-0.5 bg-amber-500/20 text-amber-400 rounded-full border border-amber-500/30">
                        {dict.kniffel.guestLabel}
                    </span>
                )}
            </div>
        </th>
    );
}

export function KniffelScorecard({ sheet, members, externalFullscreen, onExitFullscreen }: KniffelScorecardProps) {
    const { dict } = useLanguage();
    const { clubId, club, clubCollection, clubDoc } = useClub();
    const rules = club?.ruleset?.kniffel ?? DEFAULT_CLUB_RULESET.kniffel;
    const [localScores, setLocalScores] = useState(sheet.scores);
    const [localChanceTimestamps, setLocalChanceTimestamps] = useState<Record<string, number>>(sheet.chanceTimestamps || {});
    const [sortMethod, setSortMethod] = useState<SortMethod>("manual");
    const [showSortDropdown, setShowSortDropdown] = useState(false);
    const [isReorderMode, setIsReorderMode] = useState(false);
    const [localPlayerOrder, setLocalPlayerOrder] = useState(sheet.playerOrder || sheet.memberSnapshot);
    const { toast, showToast, hideToast } = useToast();

    // Matrix Transfer States
    const [transferModalOpen, setTransferModalOpen] = useState(false);
    const [matrixPointsData, setMatrixPointsData] = useState<{ member: Member, rank: number, points: number, breakdown: { placement: number, kniffel: number, highestChance: number, lowestChance: number } }[]>([]);
    const [isTransferring, setIsTransferring] = useState(false);

    const [isFullscreen, setIsFullscreen] = useState(Boolean(externalFullscreen));

    useEffect(() => {
        if (externalFullscreen !== undefined) {
            setIsFullscreen(externalFullscreen);
        }
    }, [externalFullscreen]);

    // Modal States
    const [diceCountModal, setDiceCountModal] = useState<{
        isOpen: boolean;
        playerId: string;
        playerName: string;
        field: ScoreField;
        currentValue: number | null;
    }>({
        isOpen: false,
        playerId: "",
        playerName: "",
        field: "ones",
        currentValue: null,
    });
    
    const [numpadModal, setNumpadModal] = useState<{
        isOpen: boolean;
        playerId: string;
        playerName: string;
        field: ScoreField;
        currentValue: number | null;
    }>({
        isOpen: false,
        playerId: "",
        playerName: "",
        field: "chance",
        currentValue: null,
    });

    // Drag and drop sensors for column reordering
    const sensors = useSensors(
        useSensor(PointerSensor, {
            activationConstraint: {
                distance: 8,
            },
        })
    );

    // Handle column reorder
    const handleColumnReorder = async (event: DragEndEvent) => {
        const { active, over } = event;

        if (over && active.id !== over.id) {
            const oldIndex = localPlayerOrder.indexOf(active.id as string);
            const newIndex = localPlayerOrder.indexOf(over.id as string);
            const newOrder = arrayMove(localPlayerOrder, oldIndex, newIndex);

            setLocalPlayerOrder(newOrder);

            // Save to Firestore (club-scoped + legacy mirror for club_original)
            try {
                await updateDoc(clubDoc("kniffelSheets", sheet.id), {
                    playerOrder: newOrder
                });
                if (clubId === "club_original") {
                    await updateDoc(doc(db, "kniffelSheets", sheet.id), {
                        playerOrder: newOrder
                    }).catch(() => {});
                }
                showToast(dict.kniffel.orderSaved);
                setIsReorderMode(false);
            } catch (error) {
                console.error("Error saving column order:", error);
            }
        }
    };

    // Fullscreen toggle handler - CSS-based for better mobile support
    const toggleFullscreen = useCallback(() => {
        setIsFullscreen(prev => {
            const next = !prev;
            if (!next) onExitFullscreen?.();
            return next;
        });
    }, [onExitFullscreen]);

    // Lock body scroll when in fullscreen
    useEffect(() => {
        if (isFullscreen) {
            document.body.style.overflow = 'hidden';
        } else {
            document.body.style.overflow = '';
        }
        return () => {
            document.body.style.overflow = '';
        };
    }, [isFullscreen]);

    // Short field names for compact mode
    const getShortFieldLabel = (field: ScoreField): string => {
        const shortLabels: Record<ScoreField, string> = {
            ones: "1er",
            twos: "2er",
            threes: "3er",
            fours: "4er",
            fives: "5er",
            sixes: "6er",
            threeOfAKind: "3x",
            fourOfAKind: "4x",
            fullHouse: "FH",
            smallStraight: "kS",
            largeStraight: "gS",
            kniffel: "K!",
            chance: "Ch"
        };
        return shortLabels[field];
    };

    // Get players (members + guests) that were part of this sheet, in selection order
    const sheetPlayers = useMemo(() => {
        // Preserve the order from playerOrder (or fallback to memberSnapshot)
        const orderedIds = localPlayerOrder;
        const memberMap = new Map(members.map(m => [m.id, m]));
        const guestMap = new Map((sheet.guests || []).map(g => [g.id, g]));

        return orderedIds
            .map(id => memberMap.get(id) || guestMap.get(id))
            .filter((p): p is Player => p !== undefined);
    }, [localPlayerOrder, members, sheet.guests]);

    // Calculate compact mode based on player count (must be after sheetPlayers)
    const compactMode = useMemo(() => {
        const playerCount = sheetPlayers.length;
        if (playerCount >= 10) return 'ultra-compact-mode';
        if (playerCount >= 7) return 'compact-mode';
        return '';
    }, [sheetPlayers.length]);

    // Helper to get numeric value (strokes count as 0)
    const getNumericValue = (value: ScoreValue): number => {
        if (value === "stroke" || value === null) return 0;
        return value;
    };

    // Check if value is a stroke
    const isStroke = (value: ScoreValue): boolean => {
        return value === "stroke";
    };

    // Check if field is a fixed-point field
    const isFixedPointField = (field: ScoreField): boolean => {
        return field in FIXED_POINT_FIELDS;
    };

    // Calculate Active Player (player with lowest amount of filled fields)
    const getActivePlayerId = useCallback(() => {
        if (!sheetPlayers.length) return null;
        
        let minFilled = Infinity;
        let activeId = null;

        for (const player of sheetPlayers) {
            const scores = localScores[player.id];
            let filledCount = 0;
            if (scores) {
                for (const field of [...UPPER_FIELDS, ...LOWER_FIELDS]) {
                    if (scores[field] !== undefined && scores[field] !== null) {
                        filledCount++;
                    }
                }
            }
            if (filledCount < minFilled) {
                minFilled = filledCount;
                activeId = player.id;
            }
        }
        
        // If sheet is completely full (13 fields each), no one is active
        if (minFilled >= 13) return null;
        
        return activeId;
    }, [sheetPlayers, localScores]);

    // Calculate upper section sum for a member
    const calculateUpperSum = useCallback((memberId: string): number => {
        const scores = localScores[memberId];
        if (!scores) return 0;
        return UPPER_FIELDS.reduce((sum, field) => sum + getNumericValue(scores[field]), 0);
    }, [localScores]);

    // Calculate bonus (35 if upper sum >= 63)
    const calculateBonus = useCallback((memberId: string): number => {
        return calculateUpperSum(memberId) >= rules.upperBonusThreshold ? rules.upperBonusScore : 0;
    }, [calculateUpperSum]);

    // Calculate lower section sum for a member
    const calculateLowerSum = useCallback((memberId: string): number => {
        const scores = localScores[memberId];
        if (!scores) return 0;
        return LOWER_FIELDS.reduce((sum, field) => sum + getNumericValue(scores[field]), 0);
    }, [localScores]);

    // Calculate total score
    const calculateTotal = useCallback((memberId: string): number => {
        return calculateUpperSum(memberId) + calculateBonus(memberId) + calculateLowerSum(memberId);
    }, [calculateUpperSum, calculateBonus, calculateLowerSum]);

    // Sort players based on selected method
    const sortedPlayers = useMemo(() => {
        switch (sortMethod) {
            case "scoreHigh":
                return [...sheetPlayers].sort((a, b) => calculateTotal(b.id) - calculateTotal(a.id));
            case "scoreLow":
                return [...sheetPlayers].sort((a, b) => calculateTotal(a.id) - calculateTotal(b.id));
            case "alphabet":
                return [...sheetPlayers].sort((a, b) => a.name.localeCompare(b.name));
            case "manual":
            default:
                return sheetPlayers;
        }
    }, [sheetPlayers, sortMethod, calculateTotal]);

    // Get sort icon
    const getSortIcon = () => {
        switch (sortMethod) {
            case "scoreHigh": return <ArrowDown className="h-4 w-4" />;
            case "scoreLow": return <ArrowUp className="h-4 w-4" />;
            default: return <ArrowUpDown className="h-4 w-4" />;
        }
    };

    // Get sort label
    const getSortLabel = () => {
        switch (sortMethod) {
            case "scoreHigh": return dict.kniffel.sortScoreHigh;
            case "scoreLow": return dict.kniffel.sortScoreLow;
            case "alphabet": return dict.kniffel.sortAlphabet;
            case "manual": return dict.kniffel.sortManual;
        }
    };

    // Update score in Firebase
    const updateScore = async (memberId: string, field: ScoreField, newValue: ScoreValue) => {
        setLocalScores(prev => ({
            ...prev,
            [memberId]: {
                ...prev[memberId],
                [field]: newValue
            }
        }));

        // --- Chance timestamp tracking (first-come-first-served highlighting) ---
        const firestoreUpdates: Record<string, unknown> = {
            [`scores.${memberId}.${field}`]: newValue
        };

        if (field === "chance") {
            if (typeof newValue === "number") {
                // Only set timestamp if the player doesn't already have one,
                // or if the value changed (new entry replaces old timestamp)
                const now = Date.now();
                setLocalChanceTimestamps(prev => ({ ...prev, [memberId]: now }));
                firestoreUpdates[`chanceTimestamps.${memberId}`] = now;
            } else {
                // Cleared or stroked → remove timestamp
                setLocalChanceTimestamps(prev => {
                    const next = { ...prev };
                    delete next[memberId];
                    return next;
                });
                firestoreUpdates[`chanceTimestamps.${memberId}`] = null;
            }
        }

        if (newValue === "stroke") {
            triggerHaptic("penalty");
        } else if (field === "kniffel" && typeof newValue === "number" && newValue >= 50) {
            triggerHaptic("specialThrow");
        } else if (newValue !== null) {
            triggerHaptic("tap");
        }

        try {
            await updateDoc(clubDoc("kniffelSheets", sheet.id), firestoreUpdates);
            if (clubId === "club_original") {
                await updateDoc(doc(db, "kniffelSheets", sheet.id), firestoreUpdates).catch(() => {});
            }
        } catch (error) {
            console.error("Error updating score:", error);
        }
    };

    // Handle toggle-click for fixed-point fields
    const handleFixedFieldClick = (memberId: string, field: ScoreField) => {
        const scores = localScores[memberId];
        const currentValue = scores?.[field];
        const fixedValue = FIXED_POINT_FIELDS[field];

        if (currentValue === fixedValue) {
            // Filled → Empty
            updateScore(memberId, field, null);
        } else {
            // Empty or different → Fill with fixed value
            updateScore(memberId, field, fixedValue!);
        }
    };

    // Handle score change for non-fixed fields
    const handleScoreChange = (memberId: string, field: ScoreField, value: string) => {
        let newValue: ScoreValue;

        if (value === "-" || value.toLowerCase() === "stroke" || value.toLowerCase() === "strich") {
            newValue = "stroke";
        } else if (value === "") {
            newValue = null;
        } else {
            const numValue = parseInt(value, 10);
            if (isNaN(numValue)) return;
            newValue = numValue;
        }

        updateScore(memberId, field, newValue);
    };

    // Toggle stroke for a field
    const toggleStroke = (memberId: string, field: ScoreField) => {
        const scores = localScores[memberId];
        const currentValue = scores?.[field];
        const newValue: ScoreValue = currentValue === "stroke" ? null : "stroke";
        updateScore(memberId, field, newValue);
    };

    // Create penalty for a player (members or guests)
    const createPenalty = async (player: Player) => {
        // Determine the ID to charge (member ID or guest's host member ID)
        let chargeUserId = player.id;
        let isGuestPenalty = false;

        if (isGuest(player)) {
            if (!player.hostMemberId) {
                showToast("Error: No host member assigned to guest");
                return;
            }
            chargeUserId = player.hostMemberId;
            isGuestPenalty = true;
        }

        try {
            triggerHaptic("penalty");
            const penaltyPayload = {
                userId: chargeUserId,
                amount: rules.strokePenaltyEur,
                reason: isGuestPenalty
                    ? `Strich (${player.name})`
                    : "Strich",
                date: new Date().toISOString().split("T")[0],
                isPaid: false,
                paidViaReconciliation: false,
                createdAt: serverTimestamp(),
                isGuestPenalty: isGuestPenalty,
                guestId: isGuestPenalty ? player.id : null,
                guestName: isGuestPenalty ? player.name : null
            };

            // 1. Create penalty record in club-scoped collection
            const penaltyRef = await addDoc(clubCollection("penalties"), penaltyPayload);

            const ledgerPayload = {
                userId: chargeUserId,
                amount: -rules.strokePenaltyEur,
                type: "penalty",
                description: isGuestPenalty
                    ? `Strich (${player.name})`
                    : "Strich",
                date: new Date().toISOString().split("T")[0],
                createdAt: serverTimestamp(),
                linkedDocId: penaltyRef.id,
            };

            // 2. Create negative ledger entry in club-scoped collection
            await addDoc(clubCollection("ledger_entries"), ledgerPayload);

            if (clubId === "club_original") {
                await setDoc(doc(db, "penalties", penaltyRef.id), penaltyPayload).catch(() => {});
                await addDoc(collection(db, "ledger_entries"), ledgerPayload).catch(() => {});
            }

            showToast(`✓ 1€ ${dict.kniffel.penalty} - ${player.name}`);
        } catch (error) {
            console.error("Error creating penalty:", error);
        }
    };

    // Determine Kniffel row highlighting (exclude strokes and empty)
    const getKniffelHighlight = (memberId: string): boolean => {
        const scores = localScores[memberId];
        const value = scores?.kniffel;
        return typeof value === "number" && value > 0;
    };

    // Determine Chance row highlighting (exclude strokes)
    // First-come-first-served: if multiple players share the same highest/lowest
    // value, only the one who entered it first gets highlighted.
    const getChanceHighlight = (memberId: string): "highest" | "lowest" | null => {
        const filledChanceValues: { memberId: string; value: number; timestamp: number }[] = [];

        sortedPlayers.forEach(m => {
            const scores = localScores[m.id];
            const value = scores?.chance;
            if (typeof value === "number") {
                filledChanceValues.push({
                    memberId: m.id,
                    value,
                    timestamp: localChanceTimestamps[m.id] ?? Infinity,
                });
            }
        });

        const currentScores = localScores[memberId];
        const currentValue = currentScores?.chance;
        if (typeof currentValue !== "number") return null;

        if (filledChanceValues.length <= 1) return null;

        const values = filledChanceValues.map(v => v.value);
        const maxValue = Math.max(...values);
        const minValue = Math.min(...values);

        // --- Highest: only the earliest entry among tied players ---
        if (currentValue === maxValue) {
            const tiedForMax = filledChanceValues.filter(v => v.value === maxValue);
            const earliest = tiedForMax.reduce((a, b) => a.timestamp <= b.timestamp ? a : b);
            if (earliest.memberId === memberId) return "highest";
        }

        // --- Lowest: only the earliest entry among tied players ---
        if (currentValue === minValue) {
            const tiedForMin = filledChanceValues.filter(v => v.value === minValue);
            const earliest = tiedForMin.reduce((a, b) => a.timestamp <= b.timestamp ? a : b);
            if (earliest.memberId === memberId) return "lowest";
        }

        return null;
    };

    // Matrix Transfer Logic
    const calculateMatrixPoints = () => {
        // Evaluate all players' scores AND check if they actually played this round
        const playerScores = sheetPlayers.map(p => ({
            player: p,
            totalScore: calculateTotal(p.id),
            hasPlayed: Object.values(localScores[p.id] || {}).some(val => val !== undefined && val !== null)
        }));

        // Filter out players who didn't play at all (e.g., absent, 0 entries)
        const activePlayerScores = playerScores.filter(p => p.hasPlayed);

        // Sort descending
        activePlayerScores.sort((a, b) => b.totalScore - a.totalScore);

        // Assign ranks handling ties (only for active players!)
        const rankedPlayers: { player: Player, totalScore: number, rank: number }[] = [];
        let currentRank = 1;
        let p = 0; 
        
        while (p < activePlayerScores.length) {
            const currentScore = activePlayerScores[p].totalScore;
            // Find how many tied players
            let ties = 1;
            while (p + ties < activePlayerScores.length && activePlayerScores[p + ties].totalScore === currentScore) {
                ties++;
            }
            
            for (let i = 0; i < ties; i++) {
                rankedPlayers.push({ player: activePlayerScores[p + i].player, totalScore: currentScore, rank: currentRank });
            }
            
            currentRank += ties; 
            p += ties;
        }

        const maxPoints = activePlayerScores.length; 
        
        const matrixData = [];
        
        for (const rp of rankedPlayers) {
            // Matrix only for actual members, ignore Guests
            if (isGuest(rp.player)) continue;
            
            const placementPoints = calcPlacementPoints(rp.rank, maxPoints, rules.placementMode);
            const breakdown = { placement: placementPoints, kniffel: 0, highestChance: 0, lowestChance: 0 };
            let totalPoints = placementPoints;
            
            // Kniffel Extra
            if (getKniffelHighlight(rp.player.id)) {
                breakdown.kniffel = rules.kniffelBonusPoints;
                totalPoints += rules.kniffelBonusPoints;
            }
            
            // Chance Extras
            const chanceHighlight = getChanceHighlight(rp.player.id);
            if (chanceHighlight === "highest") {
                breakdown.highestChance = rules.highestChanceBonusPoints;
                totalPoints += rules.highestChanceBonusPoints;
            } else if (chanceHighlight === "lowest") {
                breakdown.lowestChance = rules.lowestChanceBonusPoints;
                totalPoints += rules.lowestChanceBonusPoints;
            }
            
            matrixData.push({
                member: rp.player as Member,
                rank: rp.rank,
                points: totalPoints,
                breakdown
            });
        }
        
        setMatrixPointsData(matrixData);
        setTransferModalOpen(true);
    };

    const handleTransferPoints = async () => {
        setIsTransferring(true);
        try {
            for (const data of matrixPointsData) {
                const compositeId = `${data.member.id}_${sheet.year}_${sheet.month}`;
                const pointRef = clubDoc("points", compositeId);
                
                // Fetch the existing document to update sheetContributions
                const snap = await getDoc(pointRef);
                const existingData = snap.exists() ? snap.data() : null;
                
                // Initialize or preserve existing contributions
                const sheetContributions = existingData?.sheetContributions || {};
                
                // Update this sheet's contribution
                sheetContributions[sheet.id] = data.points;
                
                // Calculate the new total points dynamically
                const newTotalPoints = Object.values(sheetContributions).reduce((sum: number, val: any) => sum + (typeof val === 'number' ? val : 0), 0);
                
                const pointPayload = {
                    id: compositeId,
                    userId: data.member.id,
                    month: sheet.month,
                    year: sheet.year,
                    points: newTotalPoints,
                    sheetContributions: sheetContributions
                };

                await setDoc(pointRef, pointPayload, { merge: true });
                if (clubId === "club_original") {
                    await setDoc(doc(db, "points", compositeId), pointPayload, { merge: true }).catch(() => {});
                }
            }

            // Mark the sheet as submitted
            await setDoc(clubDoc("kniffelSheets", sheet.id), { isSubmitted: true }, { merge: true });
            if (clubId === "club_original") {
                await setDoc(doc(db, "kniffelSheets", sheet.id), { isSubmitted: true }, { merge: true }).catch(() => {});
            }

            showToast(dict.kniffel.transferSuccess);
            setTransferModalOpen(false);
        } catch (error) {
            console.error("Error saving to matrix:", error);
            showToast("Error saving to points matrix");
        } finally {
            setIsTransferring(false);
        }
    };

    // Field label mapping
    const getFieldLabel = (field: ScoreField): string => {
        const labels: Record<ScoreField, string> = {
            ones: dict.kniffel.ones,
            twos: dict.kniffel.twos,
            threes: dict.kniffel.threes,
            fours: dict.kniffel.fours,
            fives: dict.kniffel.fives,
            sixes: dict.kniffel.sixes,
            threeOfAKind: dict.kniffel.threeOfAKind,
            fourOfAKind: dict.kniffel.fourOfAKind,
            fullHouse: dict.kniffel.fullHouse,
            smallStraight: dict.kniffel.smallStraight,
            largeStraight: dict.kniffel.largeStraight,
            kniffel: dict.kniffel.kniffelRow,
            chance: dict.kniffel.chance
        };
        return labels[field];
    };

    const GenericDie = ({ className }: { className?: string }) => (
        <div className={cn("w-3 h-3 rounded-[3px] border-[1.5px] border-current flex items-center justify-center shrink-0", className)}>
            <span className="text-[6px] font-bold leading-none select-none">x</span>
        </div>
    );

    // --- Icon mapping for all fields ---
    const getFieldIcon = (field: ScoreField): React.ReactNode | null => {
        const className = "h-5 w-5 md:h-6 md:w-6";
        
        switch (field) {
            case "ones": return <Dice1 className={className} />;
            case "twos": return <Dice2 className={className} />;
            case "threes": return <Dice3 className={className} />;
            case "fours": return <Dice4 className={className} />;
            case "fives": return <Dice5 className={className} />;
            case "sixes": return <Dice6 className={className} />;
            case "threeOfAKind": 
                return (
                    <div className="flex items-center gap-[2px]">
                        <GenericDie /><GenericDie /><GenericDie />
                    </div>
                );
            case "fourOfAKind": 
                return (
                    <div className="flex items-center gap-[2px]">
                        <GenericDie /><GenericDie /><GenericDie /><GenericDie />
                    </div>
                );
            case "fullHouse": return <Home className={className} />;
            case "smallStraight": return <Signpost className={className} />;
            case "largeStraight": return <Route className={className} />;
            case "kniffel": return <Star className={className} />;
            case "chance": return <Shuffle className={className} />;
            default: return null;
        }
    };

    const renderScoreInput = (memberId: string, field: ScoreField) => {
        const scores = localScores[memberId];
        const value = scores?.[field];
        const isKniffel = field === "kniffel";
        const isChance = field === "chance";
        const isStrokeValue = isStroke(value);
        const isFixed = isFixedPointField(field);
        const fixedValue = FIXED_POINT_FIELDS[field];
        const isFilled = isFixed && value === fixedValue;
        const isUpperField = UPPER_FIELDS.includes(field);

        let highlightClass = "";
        if (isStrokeValue) {
            highlightClass = "bg-gray-500/20 border-gray-400/30 text-gray-400 line-through";
        } else if (isKniffel && getKniffelHighlight(memberId)) {
            highlightClass = "bg-yellow-500/30 border-yellow-400/50";
        } else if (isChance) {
            const chanceHighlight = getChanceHighlight(memberId);
            if (chanceHighlight === "highest") {
                highlightClass = "bg-green-500/30 border-green-400/50 font-bold";
            } else if (chanceHighlight === "lowest") {
                highlightClass = "bg-orange-500/30 border-orange-400/50 font-bold";
            }
        }

        // Find player name for modal
        const getPlayerName = () => {
            const player = sortedPlayers.find(p => p.id === memberId);
            return player?.name || "";
        };

        // Fixed-point fields: toggle-click behavior
        if (isFixed) {
            return (
                <div className="flex items-center gap-1">
                    <button
                        onClick={() => handleFixedFieldClick(memberId, field)}
                        className={cn(
                            "w-full text-center px-1 py-2 rounded-lg border transition-all duration-200 text-sm cursor-pointer min-h-[44px]",
                            isStrokeValue
                                ? "bg-gray-500/20 border-gray-400/30 text-gray-400"
                                : isFilled
                                    ? "bg-primary/20 border-primary/40 text-primary font-semibold"
                                    : "bg-white/5 border-white/10 hover:bg-white/10 text-muted-foreground",
                            highlightClass
                        )}
                    >
                        {isStrokeValue ? "-" : (isFilled ? fixedValue : "")}
                    </button>
                    <button
                        onClick={() => toggleStroke(memberId, field)}
                        className={cn(
                            "p-1.5 rounded transition-colors shrink-0 min-h-[40px] min-w-[40px] flex items-center justify-center",
                            isStrokeValue
                                ? "bg-gray-500/30 text-gray-300"
                                : "hover:bg-white/10 text-muted-foreground hover:text-foreground"
                        )}
                        title={dict.kniffel.stroke}
                    >
                        <X className="h-3 w-3" />
                    </button>
                </div>
            );
        }

        // Upper section fields: clickable button that opens dice count modal
        if (isUpperField) {
            const hasValue = !isStrokeValue && value !== undefined && value !== null;
            return (
                <div className="flex items-center gap-1">
                    <button
                        onClick={() => setDiceCountModal({
                            isOpen: true,
                            playerId: memberId,
                            playerName: getPlayerName(),
                            field: field,
                            currentValue: isStrokeValue ? null : (typeof value === 'number' ? value : null),
                        })}
                        className={cn(
                            "w-full text-center px-1 py-2.5 rounded-lg border transition-all duration-200 text-sm cursor-pointer min-h-[44px]",
                            isStrokeValue
                                ? "bg-gray-500/20 border-gray-400/30 text-gray-400"
                                : hasValue
                                    ? "bg-primary/20 border-primary/40 text-primary font-semibold"
                                    : "bg-white/5 border-white/10 hover:bg-white/10 text-muted-foreground"
                        )}
                    >
                        {isStrokeValue ? "-" : (hasValue ? value : "")}
                    </button>
                    <button
                        onClick={() => toggleStroke(memberId, field)}
                        className={cn(
                            "p-1.5 rounded transition-colors shrink-0 min-h-[40px] min-w-[40px] flex items-center justify-center",
                            isStrokeValue
                                ? "bg-gray-500/30 text-gray-300"
                                : "hover:bg-white/10 text-muted-foreground hover:text-foreground"
                        )}
                        title={dict.kniffel.stroke}
                    >
                        <X className="h-3 w-3" />
                    </button>
                </div>
            );
        }

        // Lower section non-fixed fields: Numpad Entry (threeOfAKind, fourOfAKind, chance)
        const hasLowerValue = !isStrokeValue && value !== undefined && value !== null;
        return (
            <div className="flex items-center gap-1">
                <button
                    onClick={() => setNumpadModal({
                        isOpen: true,
                        playerId: memberId,
                        playerName: getPlayerName(),
                        field: field,
                        currentValue: isStrokeValue ? null : (typeof value === 'number' ? value : null),
                    })}
                    className={cn(
                        "w-full text-center px-1 py-2.5 rounded-lg border transition-all duration-200 text-sm cursor-pointer min-h-[44px]",
                        isStrokeValue
                            ? "bg-gray-500/20 border-gray-400/30 text-gray-400 line-through"
                            : hasLowerValue
                                ? "bg-primary/20 border-primary/40 text-primary font-semibold"
                                : "bg-white/5 border-white/10 hover:bg-white/10 text-muted-foreground",
                        highlightClass
                    )}
                >
                    {isStrokeValue ? "-" : (hasLowerValue ? value : "")}
                </button>
                <button
                    onClick={() => toggleStroke(memberId, field)}
                    className={cn(
                        "p-1.5 rounded transition-colors shrink-0 min-h-[40px] min-w-[40px] flex items-center justify-center",
                        isStrokeValue
                            ? "bg-gray-500/30 text-gray-300"
                            : "hover:bg-white/10 text-muted-foreground hover:text-foreground"
                    )}
                    title={dict.kniffel.stroke}
                >
                    <X className="h-3 w-3" />
                </button>
            </div>
        );
    };

    // Content to render - extracted so it can be used in portal or inline
    const scorecardContent = (
        <div
            id="kniffel-scorecard-container"
            className={cn(
                "w-full",
                isFullscreen && "kniffel-fullscreen",
                isFullscreen && compactMode
            )}
        >
            {/* Sort, Reorder and Matrix Controls — einheitlich oben */}
            <div className={cn(
                "flex flex-wrap items-center justify-end gap-2 mb-3 relative fullscreen-controls",
                isFullscreen && "px-2 pt-1 pb-0"
            )}>
                {/* Submit to Matrix Button */}
                <button
                    type="button"
                    onClick={calculateMatrixPoints}
                    className="h-9 flex items-center gap-1.5 px-3 text-xs font-semibold rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-300 transition-all cursor-pointer"
                >
                    <ArrowUpRight className="h-4 w-4" />
                    <span>{dict.kniffel.transferToMatrix}</span>
                </button>

                {/* Reorder Columns Button */}
                <button
                    type="button"
                    onClick={() => setIsReorderMode(!isReorderMode)}
                    className={cn(
                        "h-9 flex items-center gap-1.5 px-3 text-xs font-semibold rounded-xl border transition-all cursor-pointer",
                        isReorderMode
                            ? "bg-primary/20 border-primary text-primary"
                            : "bg-white/5 hover:bg-white/10 border-white/10"
                    )}
                    title={isReorderMode ? dict.kniffel.reorderMode : dict.kniffel.reorderColumns}
                >
                    <GripVertical className="h-4 w-4" />
                    <span className="hidden sm:inline">{dict.kniffel.reorderColumns}</span>
                </button>

                {/* Sort Dropdown */}
                <div className="relative">
                    <button
                        type="button"
                        onClick={() => setShowSortDropdown(!showSortDropdown)}
                        className="h-9 flex items-center gap-1.5 px-3 text-xs font-semibold rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 transition-all cursor-pointer"
                    >
                        {getSortIcon()}
                        <span className="hidden sm:inline">{dict.kniffel.sort}: {getSortLabel()}</span>
                        <span className="sm:hidden">{getSortLabel()}</span>
                        <ChevronDown className={cn("h-4 w-4 transition-transform", showSortDropdown && "rotate-180")} />
                    </button>

                    {showSortDropdown && (
                        <div className="absolute top-full right-0 mt-1 z-20 bg-secondary border border-white/10 rounded-xl shadow-xl overflow-hidden min-w-[180px]">
                            {(["scoreHigh", "scoreLow", "alphabet", "manual"] as SortMethod[]).map(method => (
                                <button
                                    key={method}
                                    type="button"
                                    onClick={() => {
                                        setSortMethod(method);
                                        setShowSortDropdown(false);
                                    }}
                                    className={cn(
                                        "w-full px-4 py-2 text-left text-sm hover:bg-white/10 transition-colors",
                                        sortMethod === method && "bg-primary/20 text-primary"
                                    )}
                                >
                                    {method === "scoreHigh" && dict.kniffel.sortScoreHigh}
                                    {method === "scoreLow" && dict.kniffel.sortScoreLow}
                                    {method === "alphabet" && dict.kniffel.sortAlphabet}
                                    {method === "manual" && dict.kniffel.sortManual}
                                </button>
                            ))}
                        </div>
                    )}
                </div>

                {/* Exit Fullscreen Button (nur im Vollbild sichtbar; Starten ist einheitlich in der Sheet-Kopfzeile) */}
                {isFullscreen && (
                    <button
                        type="button"
                        onClick={toggleFullscreen}
                        className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-xl bg-primary text-primary-foreground shadow transition-all touch-target cursor-pointer"
                        title={dict.kniffel.exitFullscreen}
                    >
                        <X className="h-4 w-4" />
                        <span>{dict.kniffel.exitFullscreen}</span>
                    </button>
                )}
            </div>

            <DndContext
                sensors={sensors}
                collisionDetection={closestCenter}
                onDragEnd={handleColumnReorder}
            >
                <div className={cn(
                    "kniffel-table-wrapper w-full overflow-x-auto rounded-xl border-2 border-white/15 bg-card shadow-lg",
                    isFullscreen && "flex-1 overflow-auto"
                )}>
                    <table className="w-max min-w-full text-sm border-separate border-spacing-0">
                        <thead className="sticky top-0 z-20">
                            <tr>
                                <th className="w-[88px] min-w-[88px] max-w-[88px] sm:w-[104px] sm:min-w-[104px] sm:max-w-[104px] text-center p-2 font-semibold sticky left-0 top-0 z-30 bg-secondary border-b border-r border-white/10 shadow-[4px_0_10px_-2px_rgba(0,0,0,0.5)] sticky-col">
                                    <span className="text-[10px] uppercase tracking-wider text-muted-foreground font-bold">Rubrik</span>
                                </th>
                                <SortableContext
                                    items={localPlayerOrder}
                                    strategy={horizontalListSortingStrategy}
                                    disabled={!isReorderMode}
                                >
                                    {sortedPlayers.map((player) => (
                                        <SortablePlayerHeader
                                            key={player.id}
                                            player={player}
                                            isReorderMode={isReorderMode}
                                            isFullscreen={isFullscreen}
                                            isActive={getActivePlayerId() === player.id}
                                            dict={dict}
                                        />
                                    ))}
                                </SortableContext>
                            </tr>
                        </thead>
                        <tbody>
                            {/* Upper Section Header */}
                            <tr className="bg-primary/15">
                                <td colSpan={sortedPlayers.length + 1} className="p-2 text-center font-bold text-primary text-xs uppercase tracking-wider bg-primary/15 border-b border-white/10">
                                    {dict.kniffel.upperSection}
                                </td>
                            </tr>

                            {/* Upper Section Fields */}
                            {UPPER_FIELDS.map(field => (
                                <tr key={field} className="border-b border-white/5">
                                    <td
                                        className="p-1.5 font-medium text-center align-middle sticky left-0 z-10 bg-secondary border-b border-r border-white/10 shadow-[4px_0_10px_-2px_rgba(0,0,0,0.5)] sticky-col"
                                        title={getFieldLabel(field)}
                                    >
                                        <div className="flex flex-col items-center justify-center gap-0.5 mx-auto opacity-90 hover:opacity-100 transition-opacity text-foreground">
                                            {getFieldIcon(field)}
                                        </div>
                                    </td>
                                    {sortedPlayers.map((player: Player) => (
                                        <td key={player.id} className={cn("p-1 min-w-[96px] sm:min-w-[108px] transition-colors duration-300", isFullscreen && "min-w-[88px] sm:min-w-[100px]", getActivePlayerId() === player.id && "bg-primary/10")}>
                                            {renderScoreInput(player.id, field)}
                                        </td>
                                    ))}
                                </tr>
                            ))}

                            {/* Upper Sum */}
                            <tr className="bg-white/5 font-semibold">
                                <td className="p-1.5 sm:p-2 text-center text-[11px] sm:text-xs leading-tight sticky left-0 z-10 bg-secondary border-b border-r border-white/10 shadow-[4px_0_10px_-2px_rgba(0,0,0,0.5)] sticky-col">
                                    <div className="w-full break-words">{dict.kniffel.upperSum}</div>
                                </td>
                                {sortedPlayers.map((player: Player) => (
                                    <td key={player.id} className={cn("p-2 text-center transition-colors duration-300", getActivePlayerId() === player.id && "bg-primary/10")}>
                                        {calculateUpperSum(player.id)}
                                    </td>
                                ))}
                            </tr>

                            {/* Bonus */}
                            <tr className="bg-white/5 font-semibold">
                                <td className="p-1.5 sm:p-2 text-center text-[11px] sm:text-xs leading-tight sticky left-0 z-10 bg-secondary border-b border-r border-white/10 shadow-[4px_0_10px_-2px_rgba(0,0,0,0.5)] sticky-col" title={dict.kniffel.bonus}>
                                    <div className="w-full">
                                        <span className="block font-semibold">Bonus</span>
                                        <span className="block text-[9px] font-normal text-muted-foreground">(ab {rules.upperBonusThreshold})</span>
                                    </div>
                                </td>
                                {sortedPlayers.map((player: Player) => (
                                    <td key={player.id} className={cn("p-2 text-center transition-colors duration-300", getActivePlayerId() === player.id && "bg-primary/10")}>
                                        <span className={cn(calculateBonus(player.id) > 0 && "text-green-400")}>
                                            {calculateBonus(player.id)}
                                        </span>
                                    </td>
                                ))}
                            </tr>

                            {/* Lower Section Header */}
                            <tr className="bg-primary/15">
                                <td colSpan={sortedPlayers.length + 1} className="p-2 text-center font-bold text-primary text-xs uppercase tracking-wider bg-primary/15 border-b border-white/10">
                                    {dict.kniffel.lowerSection}
                                </td>
                            </tr>

                            {/* Lower Section Fields */}
                            {LOWER_FIELDS.map(field => (
                                <tr key={field} className="border-b border-white/5">
                                    <td
                                        className="p-1.5 font-medium text-center align-middle sticky left-0 z-10 bg-secondary border-b border-r border-white/10 shadow-[4px_0_10px_-2px_rgba(0,0,0,0.5)] sticky-col"
                                        title={getFieldLabel(field)}
                                    >
                                        <div className="flex flex-col items-center justify-center gap-0.5 mx-auto opacity-90 hover:opacity-100 transition-opacity text-foreground">
                                            {getFieldIcon(field)}
                                            {isFixedPointField(field) && (
                                                <span className="text-[9px] leading-none text-muted-foreground font-semibold">
                                                    ({FIXED_POINT_FIELDS[field]})
                                                </span>
                                            )}
                                        </div>
                                    </td>
                                    {sortedPlayers.map((player: Player) => (
                                        <td key={player.id} className={cn("p-1 min-w-[96px] sm:min-w-[108px] transition-colors duration-300", isFullscreen && "min-w-[88px] sm:min-w-[100px]", getActivePlayerId() === player.id && "bg-primary/10")}>
                                            {renderScoreInput(player.id, field)}
                                        </td>
                                    ))}
                                </tr>
                            ))}

                            {/* Lower Sum */}
                            <tr className="bg-white/5 font-semibold">
                                <td className="p-1.5 sm:p-2 text-center text-[11px] sm:text-xs leading-tight sticky left-0 z-10 bg-secondary border-b border-r border-white/10 shadow-[4px_0_10px_-2px_rgba(0,0,0,0.5)] sticky-col">
                                    <div className="w-full break-words">{dict.kniffel.lowerSum}</div>
                                </td>
                                {sortedPlayers.map((player: Player) => (
                                    <td key={player.id} className={cn("p-2 text-center transition-colors duration-300", getActivePlayerId() === player.id && "bg-primary/10")}>
                                        {calculateLowerSum(player.id)}
                                    </td>
                                ))}
                            </tr>

                            {/* Total Score */}
                            <tr className="bg-primary/20 font-bold text-lg">
                                <td className="p-3 sticky left-0 z-10 bg-secondary border-t border-r border-primary/30 shadow-[4px_0_10px_-2px_rgba(0,0,0,0.5)] sticky-col" title={dict.kniffel.total}>
                                    <div className="flex items-center justify-center">
                                        <Sigma className="h-6 w-6 text-primary" />
                                    </div>
                                </td>
                                {sortedPlayers.map((player: Player) => (
                                    <td key={player.id} className={cn("p-3 text-center text-primary transition-colors duration-300", getActivePlayerId() === player.id && "bg-primary/10")}>
                                        {calculateTotal(player.id)}
                                    </td>
                                ))}
                            </tr>

                            {/* Penalty Row */}
                            <tr className="bg-red-500/10 border-t-2 border-red-500/30">
                                <td className="p-1.5 sm:p-2 font-medium text-center sticky left-0 z-10 bg-secondary border-t border-r border-red-500/30 shadow-[4px_0_10px_-2px_rgba(0,0,0,0.5)] sticky-col" title={dict.kniffel.penalty}>
                                    <div className="flex flex-col items-center justify-center gap-0.5 text-[10px] sm:text-xs leading-tight">
                                        <AlertCircle className="h-4 w-4 text-red-400 shrink-0" />
                                        <span className="break-words w-full">{dict.kniffel.penalty}</span>
                                    </div>
                                </td>
                                {sortedPlayers.map((player: Player) => (
                                    <td key={player.id} className={cn("p-2 text-center transition-colors duration-300", getActivePlayerId() === player.id && "bg-primary/10")}>
                                        <button
                                            onClick={() => createPenalty(player)}
                                            className="px-3 py-1 text-xs bg-red-500/20 hover:bg-red-500/30 text-red-400 hover:text-red-300 rounded-lg transition-colors border border-red-500/30 touch-target flex items-center justify-center w-full cursor-pointer"
                                        >
                                            1€
                                        </button>
                                    </td>
                                ))}
                            </tr>
                        </tbody>
                    </table>
                </div>
            </DndContext>
        </div>
    );

    // Modal element - needs to be portalled in fullscreen mode
    const modalElement = (
        <DiceCountEntryModal
            isOpen={diceCountModal.isOpen}
            onClose={() => setDiceCountModal(prev => ({ ...prev, isOpen: false }))}
            onSave={(score) => {
                handleScoreChange(diceCountModal.playerId, diceCountModal.field, String(score));
            }}
            onStroke={() => {
                toggleStroke(diceCountModal.playerId, diceCountModal.field);
            }}
            fieldLabel={getFieldLabel(diceCountModal.field)}
            multiplier={UPPER_FIELD_MULTIPLIERS[diceCountModal.field] || 1}
            playerName={diceCountModal.playerName}
            currentValue={diceCountModal.currentValue}
        />
    );

    const numpadModalElement = (
        <NumpadEntryModal
            isOpen={numpadModal.isOpen}
            onClose={() => setNumpadModal(prev => ({ ...prev, isOpen: false }))}
            onSave={(score) => {
                handleScoreChange(numpadModal.playerId, numpadModal.field, String(score));
            }}
            onStroke={() => {
                toggleStroke(numpadModal.playerId, numpadModal.field);
            }}
            fieldLabel={getFieldLabel(numpadModal.field)}
            playerName={numpadModal.playerName}
            currentValue={numpadModal.currentValue}
            maxScore={30}
        />
    );

    const toastElement = <Toast message={toast.message} isVisible={toast.visible} onClose={hideToast} />;

    const canPortal = typeof document !== "undefined";

    return (
        <>
            {/* Always portal modals & toast to document.body so parent backdrop-blur/overflow-hidden never clips or traps fixed overlays */}
            {canPortal ? createPortal(toastElement, document.body) : toastElement}
            {isFullscreen && canPortal
                ? createPortal(scorecardContent, document.body)
                : scorecardContent
            }

            {/* Dice Count Entry Modal */}
            {canPortal ? createPortal(modalElement, document.body) : modalElement}

            {/* Numpad Entry Modal */}
            {canPortal ? createPortal(numpadModalElement, document.body) : numpadModalElement}

            {/* Matrix Transfer Modal */}
            {transferModalOpen && (
                (canPortal ? createPortal : (el: React.ReactNode) => el)(
                <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[10001] flex items-center justify-center p-4">
                    <div className="bg-secondary w-full max-w-md rounded-2xl border border-white/10 shadow-2xl overflow-hidden flex flex-col max-h-[90dvh] overscroll-contain">
                        <div className="p-4 border-b border-white/10 flex justify-between items-center bg-white/5">
                            <h3 className="font-semibold text-lg">{dict.kniffel.transferConfirmTitle}</h3>
                            <button onClick={() => setTransferModalOpen(false)} className="p-1 hover:bg-white/10 rounded-full transition-colors">
                                <X className="h-5 w-5" />
                            </button>
                        </div>
                        
                        <div className="p-4 overflow-y-auto">
                            <p className="text-sm text-muted-foreground mb-4">{dict.kniffel.transferConfirmDesc}</p>
                            
                            <div className="space-y-3">
                                {matrixPointsData.map((data, idx) => (
                                    <div key={idx} className="bg-white/5 p-3 rounded-lg border border-white/5 flex flex-col gap-2">
                                        <div className="flex justify-between items-center">
                                            <span className="font-bold text-foreground">{data.member.name}</span>
                                            <span className="text-primary font-bold">{data.points} Pkt</span>
                                        </div>
                                        <div className="flex justify-between items-center text-xs text-muted-foreground">
                                            <span>{dict.kniffel.place} {data.rank}</span>
                                            <span>{data.breakdown.placement} Pkt</span>
                                        </div>
                                        {(data.breakdown.kniffel > 0 || data.breakdown.highestChance > 0 || data.breakdown.lowestChance > 0) && (
                                            <div className="border-t border-white/10 pt-2 flex flex-col gap-1 text-xs">
                                                {data.breakdown.kniffel > 0 && (
                                                    <div className="flex justify-between text-yellow-400">
                                                        <span>Kniffel Bonus</span>
                                                        <span>+1</span>
                                                    </div>
                                                )}
                                                {data.breakdown.highestChance > 0 && (
                                                    <div className="flex justify-between text-emerald-400">
                                                        <span>Chance (Max)</span>
                                                        <span>+1</span>
                                                    </div>
                                                )}
                                                {data.breakdown.lowestChance > 0 && (
                                                    <div className="flex justify-between text-rose-400">
                                                        <span>Chance (Min)</span>
                                                        <span>+1</span>
                                                    </div>
                                                )}
                                            </div>
                                        )}
                                    </div>
                                ))}
                            </div>
                        </div>
                        
                        <div className="p-4 border-t border-white/10 bg-white/5 flex gap-2">
                            <button 
                                onClick={() => setTransferModalOpen(false)}
                                className="flex-1 py-2 rounded-lg border border-white/10 hover:bg-white/5 transition-colors font-medium text-sm"
                            >
                                {dict.kniffel.cancel}
                            </button>
                            <button 
                                onClick={handleTransferPoints}
                                disabled={isTransferring}
                                className="flex-1 py-2 rounded-lg bg-green-500/20 hover:bg-green-500/30 text-green-300 border border-green-500/40 font-medium text-sm transition-colors disabled:opacity-50"
                            >
                                {isTransferring ? "..." : dict.kniffel.transferBtn}
                            </button>
                        </div>
                    </div>
                </div>, 
                document.body as any
                )
            )}
        </>
    );
}


