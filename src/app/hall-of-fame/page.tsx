"use client";

import { useState, useEffect, useMemo } from "react";
import { getDocs, query } from "firebase/firestore";
import { useClub } from "@/contexts/ClubContext";
import { useFirestoreQuery } from "@/hooks/useFirestoreQuery";
import { buildMemberColorMap, getMemberColorHex } from "@/lib/avatarColors";
import { Crown, Banknote, Calendar, Coins, Sparkles, Dice5, Zap, Gamepad2, Trophy } from "lucide-react";
import { DEFAULT_HALL_OF_FAME_CATEGORIES } from "@/lib/defaultRuleset";
import type { Member, Donation, Penalty, SetEvent, KniffelSheet, PointEntry, HallOfFameCategoryId } from "@/types";
import type { UniversalGameSession } from "@/games/types";
import { cn } from "@/lib/utils";
import { EditableHeader } from "@/components/common/EditableHeader";

interface RankedMember {
    id: string;
    name: string;
    value: number;
    avatarUrl?: string;
}

export default function HallOfFamePage() {
    const { clubId, club, clubCollection } = useClub();
    const [rawData, setRawData] = useState<{
        donations: Donation[];
        penalties: Penalty[];
        events: SetEvent[];
        sheets: KniffelSheet[];
        points: PointEntry[];
        gameSessions: UniversalGameSession[];
    } | null>(null);
    const [dataLoading, setDataLoading] = useState(true);

    const qMembers = useMemo(
        () => (clubId ? query(clubCollection("members")) : null),
        [clubId, clubCollection]
    );
    const { data: members, loading: membersLoading } = useFirestoreQuery<Member>(qMembers);

    const memberColorMap = useMemo(() => buildMemberColorMap(members), [members]);

    useEffect(() => {
        let cancelled = false;
        setDataLoading(true);
        const fetchAll = async () => {
            try {
                // Parallel Fetching for maximum speed (club-scoped)
                const [donSnap, penSnap, evSnap, sheetSnap, pointSnap, sessionSnap] = await Promise.all([
                    getDocs(clubCollection("donations")),
                    getDocs(clubCollection("penalties")),
                    getDocs(clubCollection("set_events")),
                    getDocs(clubCollection("kniffelSheets")),
                    getDocs(clubCollection("points")),
                    getDocs(clubCollection("gameSessions"))
                ]);

                if (cancelled) return;

                setRawData({
                    donations: donSnap.docs.map(d => ({ id: d.id, ...d.data() } as Donation)),
                    penalties: penSnap.docs.map(d => ({ id: d.id, ...d.data() } as Penalty)),
                    events: evSnap.docs.map(d => ({ id: d.id, ...d.data() } as SetEvent)),
                    sheets: sheetSnap.docs.map(d => ({ id: d.id, ...d.data() } as KniffelSheet)),
                    points: pointSnap.docs.map(d => ({ id: d.id, ...d.data() } as PointEntry)),
                    gameSessions: sessionSnap.docs.map(d => ({ id: d.id, ...d.data() } as UniversalGameSession)),
                });
            } catch (err) {
                console.error("Error fetching HoF data", err);
            } finally {
                if (!cancelled) setDataLoading(false);
            }
        };

        fetchAll();
        return () => { cancelled = true; };
    }, [clubId, clubCollection]);

    const {
        topDayWinners,
        topDonors,
        topPenaltyPayers,
        topHosts,
        topParticipations,
        topScores,
        topKniffels,
    } = useMemo(() => {
        if (!rawData) {
            return {
                topDayWinners: [] as RankedMember[],
                topDonors: [] as RankedMember[],
                topPenaltyPayers: [] as RankedMember[],
                topHosts: [] as RankedMember[],
                topParticipations: [] as RankedMember[],
                topScores: [] as RankedMember[],
                topKniffels: [] as RankedMember[],
            };
        }

        const { donations, penalties, events, sheets, points, gameSessions } = rawData;
        const memberMap = new Map(members.map(m => [m.id, m]));

        // Identify ALL submitted sheet IDs (for backfill logic)
        const submittedSheetIds = new Set<string>();
        points.forEach(p => {
            if (p.sheetContributions) {
                Object.keys(p.sheetContributions).forEach(id => submittedSheetIds.add(id));
            }
        });

        // Filter for "Ranked" games
        const rankedSheets = sheets.filter(s =>
            s.isSubmitted === true ||
            submittedSheetIds.has(s.id) ||
            s.isSubmitted === undefined
        );

        // --- PROCESS RANKINGS ---

        // A. Top Donors
        const donorStats: Record<string, number> = {};
        donations.forEach(d => {
            donorStats[d.userId] = (donorStats[d.userId] || 0) + d.amount;
        });
        const sortedDonors = Object.entries(donorStats)
            .map(([uid, val]) => ({ id: uid, name: memberMap.get(uid)?.name || "Unknown", value: val }))
            .sort((a, b) => b.value - a.value)
            .slice(0, 3);

        // B. Top Penalty Payers
        const penaltyStats: Record<string, number> = {};
        penalties.filter(p => p.isPaid).forEach(p => {
            penaltyStats[p.userId] = (penaltyStats[p.userId] || 0) + p.amount;
        });
        const sortedPayers = Object.entries(penaltyStats)
            .map(([uid, val]) => ({ id: uid, name: memberMap.get(uid)?.name || "Unknown", value: val }))
            .sort((a, b) => b.value - a.value)
            .slice(0, 3);

        // C. Top Hosts
        const hostStats: Record<string, number> = {};
        events.forEach(e => {
            if (e.hostId && e.hostId !== "neutral") {
                hostStats[e.hostId] = (hostStats[e.hostId] || 0) + 1;
            }
        });
        const sortedHosts = Object.entries(hostStats)
            .map(([uid, val]) => ({ id: uid, name: memberMap.get(uid)?.name || "Unknown", value: val }))
            .sort((a, b) => b.value - a.value)
            .slice(0, 3);

        // D. Top Participations (Most Ranked Games)
        const participationStats: Record<string, number> = {};
        rankedSheets.forEach(s => {
            if (s.memberSnapshot) {
                s.memberSnapshot.forEach(uid => {
                    participationStats[uid] = (participationStats[uid] || 0) + 1;
                });
            }
        });
        const sortedParticipations = Object.entries(participationStats)
            .map(([uid, val]) => ({ id: uid, name: memberMap.get(uid)?.name || "Unknown", value: val }))
            .sort((a, b) => b.value - a.value)
            .slice(0, 3);

        // E. Top Scores (Highest Single Game Score)
        const UPPER_FIELDS = ["ones", "twos", "threes", "fours", "fives", "sixes"];
        const getNumericVal = (v: any): number => (typeof v === 'number' ? v : 0);
        const calcTotal = (scoreObj: any): number => {
            const upperSum = UPPER_FIELDS.reduce((s, f) => s + getNumericVal(scoreObj[f]), 0);
            const bonus = upperSum >= 63 ? 35 : 0;
            const lowerSum = Object.entries(scoreObj)
                .filter(([k]) => !UPPER_FIELDS.includes(k))
                .reduce((s, [, v]) => s + getNumericVal(v), 0);
            return upperSum + bonus + lowerSum;
        };

        const scoreStats: Record<string, number> = {};
        rankedSheets.forEach(s => {
            if (s.scores) {
                Object.entries(s.scores).forEach(([uid, scoreObj]) => {
                    if (!memberMap.has(uid)) return;
                    const total = calcTotal(scoreObj);
                    if (!scoreStats[uid] || total > scoreStats[uid]) {
                        scoreStats[uid] = total;
                    }
                });
            }
        });
        const sortedScores = Object.entries(scoreStats)
            .map(([uid, val]) => ({ id: uid, name: memberMap.get(uid)?.name || "Unknown", value: val }))
            .sort((a, b) => b.value - a.value)
            .slice(0, 3);

        // F. Top Kniffels (Most Kniffels rolled)
        const kniffelStats: Record<string, number> = {};
        rankedSheets.forEach(s => {
            if (s.scores) {
                Object.entries(s.scores).forEach(([uid, scoreObj]) => {
                    if (!memberMap.has(uid)) return;
                    const kniffelValue = scoreObj.kniffel;
                    if (typeof kniffelValue === 'number' && kniffelValue > 0) {
                        kniffelStats[uid] = (kniffelStats[uid] || 0) + 1;
                    }
                });
            }
        });
        const sortedKniffels = Object.entries(kniffelStats)
            .map(([uid, val]) => ({ id: uid, name: memberMap.get(uid)?.name || "Unknown", value: val }))
            .sort((a, b) => b.value - a.value)
            .slice(0, 3);

        // G. Tagessieger
        const dayWinStats: Record<string, number> = {};

        rankedSheets.forEach(s => {
            if (!s.scores) return;
            const candidates: { uid: string; total: number }[] = [];
            Object.entries(s.scores).forEach(([uid, scoreObj]) => {
                if (!memberMap.has(uid)) return;
                candidates.push({ uid, total: calcTotal(scoreObj) });
            });
            if (candidates.length === 0) return;
            const maxScore = Math.max(...candidates.map(x => x.total));
            if (maxScore > 0) {
                candidates.filter(x => x.total === maxScore).forEach(w => {
                    dayWinStats[w.uid] = (dayWinStats[w.uid] || 0) + 1;
                });
            }
        });

        gameSessions.filter(gs => gs.isSubmitted === true).forEach(gs => {
            const state: any = (gs as any).state;
            const players: any[] = state?.players || [];
            if (gs.gameType === "schocken") {
                const candidates = players
                    .filter(pl => memberMap.has(pl.id))
                    .map(pl => ({ uid: pl.id, halves: Number(pl.halvesLost ?? 0), finals: Number(pl.finalLosses ?? 0) }));
                if (candidates.length === 0) return;
                const minHalves = Math.min(...candidates.map(x => x.halves));
                const bestHalves = candidates.filter(x => x.halves === minHalves);
                const minFinals = Math.min(...bestHalves.map(x => x.finals));
                bestHalves.filter(x => x.finals === minFinals).forEach(w => {
                    dayWinStats[w.uid] = (dayWinStats[w.uid] || 0) + 1;
                });
            } else if (gs.gameType === "kegeln") {
                const candidates = players
                    .filter(pl => memberMap.has(pl.id))
                    .map(pl => {
                        const rounds: number[] = Array.isArray(pl.rounds) ? pl.rounds : [];
                        const sum = rounds.reduce((acc, v) => acc + (Number(v) || 0), 0);
                        return { uid: pl.id, total: Number(pl.totalPins ?? sum) };
                    });
                if (candidates.length === 0) return;
                const maxPins = Math.max(...candidates.map(x => x.total));
                if (maxPins > 0) {
                    candidates.filter(x => x.total === maxPins).forEach(w => {
                        dayWinStats[w.uid] = (dayWinStats[w.uid] || 0) + 1;
                    });
                }
            }
        });

        const sortedDayWinners = Object.entries(dayWinStats)
            .map(([uid, val]) => ({ id: uid, name: memberMap.get(uid)?.name || "Unknown", value: val }))
            .sort((a, b) => b.value - a.value)
            .slice(0, 3);

        return {
            topDayWinners: sortedDayWinners,
            topDonors: sortedDonors,
            topPenaltyPayers: sortedPayers,
            topHosts: sortedHosts,
            topParticipations: sortedParticipations,
            topScores: sortedScores,
            topKniffels: sortedKniffels,
        };
    }, [rawData, members]);

    const isLoading = membersLoading || dataLoading;

    const RankCard = ({ title, icon: Icon, data, unit, colorHex, headerId }: any) => (
        <div className="relative group overflow-hidden bg-card border rounded-[2.5rem] hover:border-primary/50 transition-all duration-500 shadow-sm hover:shadow-2xl hover:shadow-primary/20 p-8 flex flex-col gap-6">

            {/* Header */}
            <div className="flex items-center justify-between relative z-10">
                <div className="flex items-center gap-4">
                    <div className="h-12 w-12 rounded-2xl flex items-center justify-center bg-muted/50 text-muted-foreground group-hover:scale-110 transition-transform duration-500" style={{ color: colorHex, backgroundColor: `${colorHex}15` }}>
                        <Icon className="h-6 w-6" />
                    </div>
                    <div>
                        <EditableHeader
                            pageId="hall-of-fame"
                            headerId={headerId}
                            defaultText={title}
                            as="h2"
                            className="text-xl font-bold font-heading leading-none"
                        />
                        <p className="text-xs text-muted-foreground font-bold tracking-wider uppercase mt-1">Top 3 Legends</p>
                    </div>
                </div>
            </div>

            {/* List */}
            <div className="space-y-3">
                {data.length > 0 ? (
                    data.map((item: RankedMember, index: number) => {
                        let rankColor = "bg-muted text-muted-foreground";
                        let rankContent: React.ReactNode = <span className="font-bold text-xs">#{index + 1}</span>;

                        // Premium colors for ranks
                        if (index === 0) {
                            rankColor = "bg-[#D4A017] text-white shadow-[#D4A017]/50 shadow-lg";
                            rankContent = <Crown className="h-3 w-3 fill-current" />;
                        }
                        if (index === 1) rankColor = "bg-gray-400 text-white";
                        if (index === 2) rankColor = "bg-amber-700 text-white";

                        return (
                            <div key={item.id} className="group/item flex items-center gap-4 p-3 rounded-2xl hover:bg-muted/50 transition-colors">
                                {/* Rank Avatar */}
                                <div className={cn("h-10 w-10 flex-shrink-0 rounded-full flex items-center justify-center shadow-sm transition-transform duration-300 group-hover/item:scale-110", rankColor)}>
                                    {rankContent}
                                </div>

                                <div className="flex-grow min-w-0">
                                    <div className="flex items-center gap-2 min-w-0">
                                        <span
                                            className="inline-block w-2.5 h-2.5 rounded-full shrink-0"
                                            style={{ backgroundColor: memberColorMap.get(item.id) ?? getMemberColorHex({ id: item.id }) }}
                                        />
                                        <p className="font-semibold truncate leading-tight select-all">{item.name}</p>
                                    </div>
                                    <div className="flex items-center gap-1.5 mt-1">
                                        <div className="h-1 w-8 rounded-full bg-border overflow-hidden">
                                            <div
                                                className="h-full rounded-full transition-all duration-1000"
                                                style={{
                                                    width: '100%',
                                                    backgroundColor: memberColorMap.get(item.id) ?? colorHex,
                                                    opacity: 1 - (index * 0.25)
                                                }}
                                            />
                                        </div>
                                    </div>
                                </div>

                                <div className="text-right">
                                    <span className="block font-bold font-mono text-lg leading-none" style={{ color: index === 0 ? colorHex : 'inherit' }}>
                                        {item.value}
                                    </span>
                                    <span className="text-[10px] font-bold text-muted-foreground uppercase opacity-70">{unit}</span>
                                </div>
                            </div>
                        );
                    })
                ) : (
                    <div className="py-10 text-center border-2 border-dashed rounded-2xl bg-muted/20">
                        <p className="text-sm text-muted-foreground">Noch keine Daten</p>
                    </div>
                )}
            </div>

            {/* Decorative Background Icon */}
            <div className="absolute -bottom-6 -right-6 opacity-5 group-hover:opacity-10 transition-opacity duration-500 pointer-events-none">
                <Icon className="w-32 h-32" style={{ color: colorHex }} />
            </div>
        </div>
    );

    const activeCategories: HallOfFameCategoryId[] = club?.hallOfFameCategories && club.hallOfFameCategories.length > 0 ? club.hallOfFameCategories : DEFAULT_HALL_OF_FAME_CATEGORIES;
    const isCatEnabled = (id: HallOfFameCategoryId) => activeCategories.includes(id);

    if (isLoading) return <div className="p-10 text-center animate-pulse text-muted-foreground">Loading Hall of Fame...</div>;

    return (
        <div className="space-y-8 pb-10 max-w-full overflow-x-hidden">
            {/* Header Section */}
            <div className="relative overflow-hidden rounded-3xl kanpai-hero-banner border border-white/10 p-8 md:p-12">
                <div className="relative z-10 flex flex-col md:flex-row md:items-end justify-between gap-6">
                    <div className="space-y-4 max-w-2xl">
                        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-primary/10 text-primary text-xs font-bold tracking-wider uppercase">
                            <Sparkles className="h-3 w-3" />
                            Legends
                        </div>
                        <h1 className="text-4xl md:text-5xl font-black tracking-tight outfit">
                            Hall of <span className="text-primary italic">Fame</span>
                        </h1>
                        <p className="text-muted-foreground text-lg leading-relaxed">
                            Ehre, wem Ehre gebührt. Hier feiern wir die wahren Legenden unseres Stammtischs.
                            Die Top-Performer, die großzügigsten Spender und die besten Gastgeber.
                        </p>
                    </div>

                    <div className="flex items-center gap-4 text-muted-foreground">
                        <div className="flex flex-col items-end">
                            <span className="text-2xl font-black text-foreground outfit">{activeCategories.length}</span>
                            <span className="text-xs uppercase font-bold tracking-widest">Kategorien</span>
                        </div>
                        <div className="h-10 w-px bg-border" />
                        <Crown className="h-8 w-8 text-accent/50" />
                    </div>
                </div>

                {/* Decorative background elements */}
                <div className="absolute -top-24 -right-24 w-64 h-64 bg-primary/5 rounded-full blur-3xl" />
                <div className="absolute -bottom-24 -left-24 w-64 h-64 bg-primary/10 rounded-full blur-3xl" />
            </div>

            <div className="grid gap-6 md:grid-cols-3">
                {isCatEnabled("dayWinners") && (
                    <RankCard
                        title="Tagessieger"
                        headerId="day-winners-title"
                        icon={Trophy}
                        data={topDayWinners}
                        unit="Siege"
                        colorHex="#854d59"
                    />
                )}
                {isCatEnabled("topDonors") && (
                    <RankCard
                        title="Top Donors"
                        headerId="top-donors-title"
                        icon={Coins}
                        data={topDonors}
                        unit="€"
                        colorHex="#D4A017"
                    />
                )}
                {isCatEnabled("topPenaltyPayers") && (
                    <RankCard
                        title="Top Penalty Payers"
                        headerId="top-penalty-payers-title"
                        icon={Banknote}
                        data={topPenaltyPayers}
                        unit="€"
                        colorHex="#C62828"
                    />
                )}
                {isCatEnabled("topHosts") && (
                    <RankCard
                        title="Best Hosts"
                        headerId="best-hosts-title"
                        icon={Calendar}
                        data={topHosts}
                        unit="x"
                        colorHex="#1A5C2E"
                    />
                )}
                {isCatEnabled("topParticipations") && (
                    <RankCard
                        title="Most Active"
                        headerId="most-active-title"
                        icon={Gamepad2}
                        data={topParticipations}
                        unit="Spiele"
                        colorHex="#00BCD4"
                    />
                )}
                {isCatEnabled("topScores") && (
                    <RankCard
                        title="Highscore"
                        headerId="highscore-title"
                        icon={Zap}
                        data={topScores}
                        unit="Pkt"
                        colorHex="#FF9800"
                    />
                )}
                {isCatEnabled("topKniffels") && (
                    <RankCard
                        title="Kniffel Kings"
                        headerId="kniffel-kings-title"
                        icon={Dice5}
                        data={topKniffels}
                        unit="x"
                        colorHex="#578d8e"
                    />
                )}
            </div>
        </div>
    );
}
