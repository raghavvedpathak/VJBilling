// app/inventory/old-metal-lots.tsx — Phase 2 v2.66 & Phase 4 v1.38 Canonical Screen (Screen F)
// Preserves STEP 12.6B (FIX-OLDMETAL-INVENTORY-1), FIX-OLDMETAL-STAGES-1, FIX-OLDMETAL-SUPPLIER-1,
// FIX-URD-CANCEL-1, and aligns Phase 4 melt/refinery dispatch with v1.38 (D20, FIX-P4-MELTREFINE-1).

import React, { useState, useCallback, useMemo, memo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  Modal,
  useWindowDimensions,
  ScrollView,
} from 'react-native';
import { FlashList } from '@shopify/flash-list';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { TwoToneWrapper } from '@/components/common/TwoToneWrapper';
import { HeaderPill, GlassCard, GlassButton } from '@/components/ui/Glass';
import { useFirmStore } from '@/store/phase1/useFirmStore';
import { appSettingsStore } from '@/store/phase1/appSettingsStore';
import {
  oldMetalLotService,
  type OldMetalInventoryLot,
  type OldMetalInventoryView,
} from '@/services/phase2/oldMetalLotService';
import { supplierService } from '@/services/phase3/supplierService';
import { meltBatchService } from '@/services/phase4/meltBatchService';
import { refineryBatchService } from '@/services/phase4/refineryBatchService';
import { getUserFriendlyErrorMessage } from '@/constants/errorMessageMap';
import { formatWeightMg as formatWeight } from '@/utils/calculations';
import { JewelryMonogramEmblem } from '@/utils/jewelryIcons';
import { formatDate } from '@/utils/formatDate';
import { now } from '@/utils/now';
import {
  Coins,
  Scale,
  ChevronRight,
  Ban,
  Flame,
  Factory,
  Hammer,
  CheckCircle2,
  Clock,
  Send,
  X,
} from 'lucide-react-native';
import type { Metal, OldMetalLotStatus, OldMetalStage } from '@/types/phase2/phase2.types';
import type { Supplier } from '@/types/phase3/phase3.types';
import { COLORS, getThemeColors } from '@/constants/theme';

const ON_HAND_STATUSES: OldMetalLotStatus[] = ['RECEIVED', 'PENDING'];
const IN_PROCESS_STATUSES: OldMetalLotStatus[] = [
  'SENT_TO_REFINERY',
  'SENT_TO_MELT',
  'ISSUED_TO_KARIGAR',
];
const STRUCK_THROUGH_STATUSES: OldMetalLotStatus[] = [
  'VOIDED',
  'SETTLED',
  'GIVEN_TO_SUPPLIER',
];

const STAGE_STYLE: Record<OldMetalStage, { label: string; color: string; bg: string }> = {
  OLD: { label: 'Old', color: '#B45309', bg: 'rgba(217, 119, 6, 0.12)' },
  MELTED: { label: 'Melted', color: '#EA580C', bg: 'rgba(234, 88, 12, 0.12)' },
  FINE: { label: 'Refined (Fine)', color: '#047857', bg: 'rgba(16, 185, 129, 0.14)' },
};

const LotCard = memo(
  ({
    lot,
    batchId,
    colors,
    isTablet,
    onOpenTransition,
  }: {
    lot: OldMetalInventoryLot;
    batchId?: string;
    colors: ReturnType<typeof getThemeColors>;
    isTablet?: boolean;
    onOpenTransition: (lot: OldMetalInventoryLot, batchId?: string) => void;
  }) => {
    const isGold = lot.metal === 'GOLD';
    const metalColor = isGold ? COLORS.bullionGold : COLORS.bullionSilver;
    const stageCfg = STAGE_STYLE[lot.stage];
    const isStruckThrough = STRUCK_THROUGH_STATUSES.includes(lot.status as OldMetalLotStatus);

    const statusConfig = {
      RECEIVED: {
        bg: `${colors.vjAccent}12`,
        border: `${colors.vjAccent}30`,
        text: colors.vjAccent,
        label: 'IN VAULT',
        Icon: Coins,
      },
      SENT_TO_MELT: {
        bg: 'rgba(234, 88, 12, 0.12)',
        border: 'rgba(234, 88, 12, 0.35)',
        text: '#EA580C',
        label: batchId ? `IN MELT #${batchId.slice(0, 6).toUpperCase()}` : 'IN MELT',
        Icon: Flame,
      },
      SENT_TO_REFINERY: {
        bg: 'rgba(217, 119, 6, 0.12)',
        border: 'rgba(217, 119, 6, 0.35)',
        text: '#D97706',
        label: batchId ? `AT REFINERY #${batchId.slice(0, 6).toUpperCase()}` : 'AT REFINERY',
        Icon: Factory,
      },
      ISSUED_TO_KARIGAR: {
        bg: 'rgba(2, 132, 199, 0.12)',
        border: 'rgba(2, 132, 199, 0.35)',
        text: '#0284C7',
        label: 'WITH ARTISAN',
        Icon: Hammer,
      },
      SETTLED: {
        bg: 'rgba(16, 185, 129, 0.12)',
        border: 'rgba(16, 185, 129, 0.35)',
        text: '#10B981',
        label: 'SETTLED',
        Icon: CheckCircle2,
      },
      VOIDED: {
        bg: 'rgba(239, 68, 68, 0.12)',
        border: 'rgba(239, 68, 68, 0.35)',
        text: '#DC2626',
        label: 'VOIDED',
        Icon: Ban,
      },
      PENDING: {
        bg: 'rgba(107, 114, 128, 0.12)',
        border: 'rgba(107, 114, 128, 0.35)',
        text: '#6B7280',
        label: 'PENDING',
        Icon: Clock,
      },
      GIVEN_TO_SUPPLIER: {
        bg: 'rgba(139, 92, 246, 0.12)',
        border: 'rgba(139, 92, 246, 0.35)',
        text: '#7C3AED',
        label: 'Given to supplier',
        Icon: Send,
      },
    }[lot.status as OldMetalLotStatus] || {
      bg: `${colors.vjAccent}12`,
      border: `${colors.vjAccent}30`,
      text: colors.vjAccent,
      label: lot.status,
      Icon: Coins,
    };

    const footerHint = {
      RECEIVED:
        lot.metalSource === 'MELT_OUTPUT'
          ? 'Melted lot · Tap to dispatch to Refinery'
          : lot.metalSource === 'REFINERY_OUTPUT'
            ? 'Legacy refined lot'
            : 'Tap to send to Melt Run or Refinery',
      SENT_TO_MELT: batchId
        ? `In furnace Melt Run #${batchId.slice(0, 8).toUpperCase()} · Tap to view in Melt Batches`
        : 'In furnace melt run · Tap to view in Melt Batches',
      SENT_TO_REFINERY: batchId
        ? `Dispatched in Refinery Batch #${batchId.slice(0, 8).toUpperCase()} · Tap to view in Refinery Batches`
        : 'At refinery house · Tap to view in Refinery Batches',
      ISSUED_TO_KARIGAR: 'Issued to karigar · Tap to view in Karigar Register',
      SETTLED: 'Purified & settled · Tap to view in Refinery Batches',
      VOIDED: 'Voided transaction · Excluded from vault',
      PENDING: 'Pending dispatch · Tap to send to Refinery',
      GIVEN_TO_SUPPLIER: 'Given to supplier · Excluded from on-hand vault',
    }[lot.status as OldMetalLotStatus] || 'Tap to manage lifecycle';

    const StatusIcon = statusConfig.Icon;
    const strikeStyle = isStruckThrough ? s.struckText : undefined;

    return (
      <TouchableOpacity
        testID={`old-metal-lot-card-${lot.id}`}
        activeOpacity={0.88}
        onPress={() => onOpenTransition(lot, batchId)}
        style={{ marginBottom: isTablet ? 14 : 12, opacity: isStruckThrough ? 0.72 : 1 }}
      >
        <GlassCard style={[s.card, { borderColor: statusConfig.border }]}>
          <View style={s.cardTop}>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 10,
                flex: 1,
                paddingRight: 8,
              }}
            >
              <JewelryMonogramEmblem metal={lot.metal} size={isTablet ? 38 : 34} />
              <View style={{ flex: 1 }}>
                <Text
                  style={[s.lotCustomer, { color: colors.vjText }, strikeStyle]}
                  numberOfLines={1}
                >
                  {lot.receivedFrom}
                </Text>
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 6,
                    marginTop: 3,
                    flexWrap: 'wrap',
                  }}
                >
                  {/* STEP 12.6B: old metal displays purityPercent + '%' (no karat column) */}
                  <View
                    style={[
                      s.metalPill,
                      { borderColor: metalColor, backgroundColor: `${metalColor}12` },
                    ]}
                  >
                    <Text style={[s.metalPillText, { color: metalColor }]}>
                      {lot.metal} · {lot.purityPercent}%
                    </Text>
                  </View>
                  {/* FIX-OLDMETAL-STAGES-1 (v2.55): Stage chip */}
                  <View style={[s.stageChip, { backgroundColor: stageCfg.bg }]}>
                    <Text style={[s.stageChipText, { color: stageCfg.color }]}>
                      {stageCfg.label}
                    </Text>
                  </View>
                  <Text style={{ fontSize: 11, color: `${colors.vjText}80`, fontWeight: '600' }}>
                    {formatDate(lot.receivedDate)}
                  </Text>
                </View>
              </View>
            </View>

            <View
              style={[
                s.statusBadge,
                { backgroundColor: statusConfig.bg, borderColor: statusConfig.border },
              ]}
            >
              <StatusIcon size={11} color={statusConfig.text} />
              <Text style={[s.statusText, { color: statusConfig.text }]}>{statusConfig.label}</Text>
            </View>
          </View>

          <View style={[s.cardMiddle, { backgroundColor: `${colors.vjAccent}08` }]}>
            <View style={s.detailCol}>
              <Text style={[s.detailLabel, { color: colors.vjText }]}>Net Wt</Text>
              <Text style={[s.detailValue, { color: colors.vjText }, strikeStyle]}>
                {formatWeight(lot.grossWeightMg)}
              </Text>
            </View>

            <View style={s.detailCol}>
              <Text style={[s.detailLabel, { color: colors.vjText }]}>Fine Wt</Text>
              <Text style={[s.detailValue, { color: colors.vjAccent }, strikeStyle]}>
                {formatWeight(lot.fineWeightMg)}
              </Text>
            </View>

            <View style={[s.detailCol, { maxWidth: '40%' }]}>
              <Text style={[s.detailLabel, { color: colors.vjText }]}>Source</Text>
              <Text style={[s.detailValue, { color: colors.vjText }]} numberOfLines={1}>
                {lot.sourceLabel}
              </Text>
            </View>
          </View>

          <View style={[s.cardFooter, { borderTopColor: `${colors.vjAccent}15` }]}>
            <Text style={[s.footerHint, { color: colors.vjText, opacity: 0.65 }]}>
              {footerHint}
            </Text>
            <ChevronRight size={13} color={colors.vjAccent} style={{ opacity: 0.5 }} />
          </View>
        </GlassCard>
      </TouchableOpacity>
    );
  }
);

export default function OldMetalLotsScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ metal?: string; stage?: string }>();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const isTablet = width >= 768;
  const { activeFirmId } = useFirmStore();
  const [lots, setLots] = useState<OldMetalInventoryLot[]>([]);
  const [refinerySuppliers, setRefinerySuppliers] = useState<Supplier[]>([]);
  const [loading, setLoading] = useState(true);

  // STEP 12.6B (v2.38) + FIX-OLDMETAL-STAGES-1 (v2.55): View, Metal, and Stage chip rows
  const [statusView, setStatusView] = useState<OldMetalInventoryView>('ON_HAND');
  const [metalFilter, setMetalFilter] = useState<'ALL' | Metal>('ALL');
  const [stageFilter, setStageFilter] = useState<'ALL' | OldMetalStage>('ALL');

  const [selectedLot, setSelectedLot] = useState<OldMetalInventoryLot | null>(null);
  const [selectedBatchId, setSelectedBatchId] = useState<string | undefined>(undefined);
  const [lotBatchMap, setLotBatchMap] = useState<Record<string, string>>({});
  const [showRefineryPicker, setShowRefineryPicker] = useState(false);
  const [selectedSupplierId, setSelectedSupplierId] = useState('');
  const [updating, setUpdating] = useState(false);

  const activeTheme = appSettingsStore((s: any) => s.theme);
  const isDark = activeTheme === 'dark';
  const colors = getThemeColors(activeTheme);

  const loadData = useCallback(async () => {
    if (!activeFirmId) return;
    setLoading(true);
    try {
      const [results, suppList] = await Promise.all([
        oldMetalLotService.getOldMetalLotsForInventory(activeFirmId, 'ALL'),
        supplierService.listSuppliers(activeFirmId).catch(() => [] as Supplier[]),
      ]);
      setLots(results || []);
      const onlyRefineries = (suppList || []).filter((s) => s.type === 'REFINERY');
      setRefinerySuppliers(onlyRefineries);
      if (onlyRefineries.length > 0) {
        setSelectedSupplierId((prev) => prev || onlyRefineries[0].id);
      } else {
        setSelectedSupplierId('');
      }

      const bMap: Record<string, string> = {};
      for (const l of results || []) {
        if (l.status === 'SENT_TO_MELT') {
          const input = await meltBatchService.getBatchInputByLotId(l.id).catch(() => null);
          if (input?.batchId) bMap[l.id] = input.batchId;
        } else if (l.status === 'SENT_TO_REFINERY') {
          const rLot = await refineryBatchService.getBatchLotByLot(l.id).catch(() => null);
          if (rLot?.batchId) bMap[l.id] = rLot.batchId;
        }
      }
      setLotBatchMap(bMap);
    } catch (e) {
      console.error('[OldMetalLotsScreen] Failed to load lots:', e);
    } finally {
      setLoading(false);
    }
  }, [activeFirmId]);

  // STEP 12.6B: Reset filters on re-entry, honoring deep-link params from InventoryStockSummary
  useFocusEffect(
    useCallback(() => {
      setStatusView('ON_HAND');
      const paramMetal = params.metal === 'GOLD' || params.metal === 'SILVER' ? params.metal : 'ALL';
      const paramStage =
        params.stage === 'OLD' || params.stage === 'MELTED' || params.stage === 'FINE'
          ? params.stage
          : 'ALL';
      setMetalFilter(paramMetal);
      setStageFilter(paramStage);
      void loadData();
    }, [loadData, params.metal, params.stage])
  );

  const visibleLots = useMemo(() => {
    return lots.filter((lot) => {
      const status = lot.status as OldMetalLotStatus;
      if (statusView === 'ON_HAND' && !ON_HAND_STATUSES.includes(status)) {
        return false;
      }
      if (statusView === 'IN_PROCESS' && !IN_PROCESS_STATUSES.includes(status)) {
        return false;
      }
      if (metalFilter !== 'ALL' && lot.metal !== metalFilter) {
        return false;
      }
      if (stageFilter !== 'ALL' && lot.stage !== stageFilter) {
        return false;
      }
      return true;
    });
  }, [lots, statusView, metalFilter, stageFilter]);

  const { onHandCount, inProcessCount, onHandFineMg } = useMemo(() => {
    let onHand = 0;
    let inProcess = 0;
    let fineMg = 0;
    for (const l of lots) {
      const status = l.status as OldMetalLotStatus;
      if (ON_HAND_STATUSES.includes(status)) {
        onHand += 1;
        fineMg += l.fineWeightMg || 0;
      } else if (IN_PROCESS_STATUSES.includes(status)) {
        inProcess += 1;
      }
    }
    return { onHandCount: onHand, inProcessCount: inProcess, onHandFineMg: fineMg };
  }, [lots]);

  const handleSendToMelt = async (lot: OldMetalInventoryLot) => {
    if (!activeFirmId) return;
    try {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    } catch {}
    setUpdating(true);
    try {
      const meltDate = now().slice(0, 10);
      const batch = await meltBatchService.createMeltBatch(
        { lotIds: [lot.id], meltDate },
        activeFirmId
      );
      setSelectedLot(null);
      await loadData();
      Alert.alert(
        'Melt Run Initiated',
        `Lot from "${lot.receivedFrom}" has been sent to Melt Batch #${batch.id
          .slice(0, 8)
          .toUpperCase()}.`,
        [
          { text: 'Stay in Vault', style: 'cancel' },
          { text: 'View in Melt Batches', onPress: () => router.push('/vault/melt') },
        ]
      );
    } catch (err: unknown) {
      Alert.alert('Melt Error', getUserFriendlyErrorMessage(err));
    } finally {
      setUpdating(false);
    }
  };

  const handleSendToRefinery = async (lot: OldMetalInventoryLot, supplierId: string) => {
    if (!activeFirmId) return;
    if (!supplierId) {
      Alert.alert('Supplier Required', 'Please select a REFINERY vendor.');
      return;
    }
    try {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    } catch {}
    setUpdating(true);
    try {
      const chosenSupplier = refinerySuppliers.find((supp) => supp.id === supplierId);
      const batch = await refineryBatchService.createRefineryBatch(
        {
          supplierId,
          metal: lot.metal,
          lotIds: [lot.id],
          notes: `Dispatched from Old Metal Vault: ${lot.receivedFrom}`,
        },
        activeFirmId
      );
      setSelectedLot(null);
      setShowRefineryPicker(false);
      await loadData();
      Alert.alert(
        'Refinery Batch Created',
        `Lot from "${lot.receivedFrom}" has been assigned to ${
          chosenSupplier?.name || 'Refinery'
        } in Batch #${batch.id.slice(0, 8).toUpperCase()}.`,
        [
          { text: 'Stay in Vault', style: 'cancel' },
          { text: 'View in Refinery Batches', onPress: () => router.push('/vault/refinery') },
        ]
      );
    } catch (err: unknown) {
      Alert.alert('Refinery Error', getUserFriendlyErrorMessage(err));
    } finally {
      setUpdating(false);
    }
  };

  const handleVoidLot = (lot: OldMetalInventoryLot) => {
    if (!activeFirmId) return;
    Alert.alert(
      'Void Scrap Lot',
      `Are you sure you want to mark lot "${lot.receivedFrom}" as VOIDED? This excludes it from active vault inventory.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Void Lot',
          style: 'destructive',
          onPress: async () => {
            setUpdating(true);
            try {
              await oldMetalLotService.updateOldMetalLotStatus(
                lot.id,
                activeFirmId,
                'VOIDED',
                'Manually marked voided by user'
              );
              setSelectedLot(null);
              await loadData();
            } catch (err: unknown) {
              Alert.alert('Error', getUserFriendlyErrorMessage(err));
            } finally {
              setUpdating(false);
            }
          },
        },
      ]
    );
  };

  const headerPills = (
    <View
      style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 4 }}
    >
      <HeaderPill
        icon={<Coins size={12} color={colors.vjBg} />}
        label={`${onHandCount} On Hand`}
      />
      <HeaderPill
        icon={<Scale size={12} color="#4ADE80" />}
        label={`Fine: ${formatWeight(onHandFineMg)}`}
        variant="success"
      />
    </View>
  );

  const canMeltSelectedLot =
    selectedLot?.status === 'RECEIVED' &&
    selectedLot?.metalSource !== 'MELT_OUTPUT' &&
    selectedLot?.metalSource !== 'REFINERY_OUTPUT';

  const canRefineSelectedLot =
    (selectedLot?.status === 'RECEIVED' || selectedLot?.status === 'PENDING') &&
    selectedLot?.metalSource !== 'REFINERY_OUTPUT';

  return (
    <TwoToneWrapper title="Old Metal" showBack headerContent={headerPills}>
      <View style={s.container}>
        {/* Phase 4 Metallurgy Shortcuts */}
        <View
          style={[
            s.shortcutBar,
            isTablet && { maxWidth: 780, alignSelf: 'center', width: '100%' },
          ]}
        >
          <TouchableOpacity
            style={[
              s.hubShortcutBtn,
              { borderColor: 'rgba(234, 88, 12, 0.35)', backgroundColor: 'rgba(234, 88, 12, 0.10)' },
            ]}
            onPress={() => {
              try {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              } catch {}
              router.push('/vault/melt');
            }}
            activeOpacity={0.8}
          >
            <Flame size={15} color="#EA580C" />
            <Text style={[s.hubShortcutText, { color: '#EA580C' }]}>Melt Batches</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              s.hubShortcutBtn,
              {
                borderColor: 'rgba(217, 119, 6, 0.35)',
                backgroundColor: 'rgba(217, 119, 6, 0.10)',
              },
            ]}
            onPress={() => {
              try {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              } catch {}
              router.push('/vault/refinery');
            }}
            activeOpacity={0.8}
          >
            <Factory size={15} color="#D97706" />
            <Text style={[s.hubShortcutText, { color: '#D97706' }]}>Refinery Batches</Text>
          </TouchableOpacity>
        </View>

        {/* STEP 12.6B + FIX-OLDMETAL-STAGES-1 (v2.55): View, Metal, and Stage Chip Rows */}
        <View
          style={[
            s.filterWrap,
            isTablet && { maxWidth: 780, alignSelf: 'center', width: '100%' },
          ]}
        >
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 6 }}>
            <View style={s.filterRow}>
              {(
                [
                  { id: 'ON_HAND', label: `On Hand (${onHandCount})` },
                  { id: 'IN_PROCESS', label: `In Process (${inProcessCount})` },
                  { id: 'ALL', label: `All (${lots.length})` },
                ] as const
              ).map((opt) => {
                const active = statusView === opt.id;
                return (
                  <TouchableOpacity
                    key={opt.id}
                    testID={`old-metal-view-filter-${opt.id.toLowerCase()}`}
                    onPress={() => setStatusView(opt.id)}
                    style={[
                      s.filterChip,
                      active
                        ? { backgroundColor: colors.vjText, borderColor: colors.vjText }
                        : { borderColor: `${colors.vjAccent}30` },
                    ]}
                  >
                    <Text
                      style={[
                        s.filterChipText,
                        { color: active ? colors.vjBg : colors.vjText },
                      ]}
                    >
                      {opt.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}

              <View style={[s.filterDivider, { backgroundColor: `${colors.vjAccent}25` }]} />

              {(
                [
                  { id: 'ALL', label: 'All Metals' },
                  { id: 'GOLD', label: 'Gold' },
                  { id: 'SILVER', label: 'Silver' },
                ] as const
              ).map((opt) => {
                const active = metalFilter === opt.id;
                return (
                  <TouchableOpacity
                    key={opt.id}
                    testID={`old-metal-metal-filter-${opt.id.toLowerCase()}`}
                    onPress={() => setMetalFilter(opt.id)}
                    style={[
                      s.filterChip,
                      active
                        ? { backgroundColor: colors.vjAccent, borderColor: colors.vjAccent }
                        : { borderColor: `${colors.vjAccent}30` },
                    ]}
                  >
                    <Text
                      style={[
                        s.filterChipText,
                        { color: active ? '#ffffff' : colors.vjText },
                      ]}
                    >
                      {opt.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </ScrollView>

          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <View style={s.filterRow}>
              {(
                [
                  { id: 'ALL', label: 'All Stages' },
                  { id: 'OLD', label: 'Old' },
                  { id: 'MELTED', label: 'Melted' },
                  { id: 'FINE', label: 'Fine' },
                ] as const
              ).map((opt) => {
                const active = stageFilter === opt.id;
                return (
                  <TouchableOpacity
                    key={opt.id}
                    testID={`old-metal-stage-filter-${opt.id.toLowerCase()}`}
                    onPress={() => setStageFilter(opt.id)}
                    style={[
                      s.filterChip,
                      active
                        ? { backgroundColor: colors.vjAccent, borderColor: colors.vjAccent }
                        : { borderColor: `${colors.vjAccent}30` },
                    ]}
                  >
                    <Text
                      style={[
                        s.filterChipText,
                        { color: active ? '#ffffff' : colors.vjText },
                      ]}
                    >
                      {opt.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </ScrollView>
        </View>

        {loading && lots.length === 0 ? (
          <View style={s.loadingContainer}>
            <ActivityIndicator size="large" color={colors.vjAccent} />
            <Text style={[s.loadingText, { color: colors.vjText }]}>Loading scrap lots...</Text>
          </View>
        ) : (
          <FlashList
            data={visibleLots}
            keyExtractor={(item) => item.lotId}
            renderItem={({ item }) => (
              <LotCard
                lot={item}
                batchId={lotBatchMap[item.id]}
                colors={colors}
                isTablet={isTablet}
                onOpenTransition={(l, bId) => {
                  setShowRefineryPicker(false);
                  setSelectedLot(l);
                  setSelectedBatchId(bId);
                }}
              />
            )}
            // @ts-ignore: estimatedItemSize required by FlashList
            estimatedItemSize={145}
            contentContainerStyle={{
              paddingHorizontal: 16,
              paddingTop: 8,
              paddingBottom: Math.max(insets.bottom + 60, 80),
              ...(isTablet ? { maxWidth: 780, alignSelf: 'center', width: '100%' } : {}),
            }}
            showsVerticalScrollIndicator={false}
            ListEmptyComponent={
              <View style={s.emptyContainer}>
                <Coins size={48} color={colors.vjAccent} style={{ opacity: 0.25 }} />
                <Text style={[s.emptyTitle, { color: colors.vjText }]}>No Matching Metal Lots</Text>
                <Text style={[s.emptySubtitle, { color: colors.vjText, opacity: 0.5 }]}>
                  {statusView !== 'ALL' && lots.length > 0
                    ? 'No lots match this view or filter. Switch to "All" to view historical lots.'
                    : 'Customer exchange scrap, URD purchases, melt bars, and refined lots will appear here.'}
                </Text>
              </View>
            }
          />
        )}
      </View>

      {/* Lot Management Modal (Phase 4 v1.38 Metallurgy Workflows) */}
      <Modal
        visible={!!selectedLot}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!updating) setSelectedLot(null);
        }}
      >
        <TouchableOpacity
          style={s.modalOverlay}
          activeOpacity={1}
          onPress={() => !updating && setSelectedLot(null)}
        >
          <TouchableOpacity
            activeOpacity={1}
            style={[
              s.modalCard,
              {
                backgroundColor: isDark ? '#1C1418' : colors.vjBg,
                borderColor: isDark ? 'rgba(212,175,55,0.3)' : `${colors.vjAccent}35`,
              },
            ]}
          >
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: 12,
              }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
                <JewelryMonogramEmblem metal={selectedLot?.metal} size={38} />
                <View style={{ flex: 1 }}>
                  <Text
                    style={[s.modalTitle, { color: colors.vjText, marginBottom: 2 }]}
                    numberOfLines={1}
                  >
                    {selectedLot?.receivedFrom}
                  </Text>
                  <Text style={[s.modalSub, { color: colors.vjText, opacity: 0.7 }]}>
                    {selectedLot?.sourceLabel} ·{' '}
                    <Text style={{ fontWeight: '800', color: colors.vjAccent }}>
                      {selectedLot?.status}
                    </Text>
                  </Text>
                </View>
              </View>
              <TouchableOpacity
                onPress={() => !updating && setSelectedLot(null)}
                style={{ padding: 4 }}
              >
                <X size={20} color={colors.vjText} />
              </TouchableOpacity>
            </View>

            <View
              style={[
                s.lotDetailBanner,
                { backgroundColor: `${colors.vjAccent}08`, borderColor: `${colors.vjAccent}20` },
              ]}
            >
              <View style={s.detailCol}>
                <Text style={[s.detailLabel, { color: colors.vjText }]}>Net Wt</Text>
                <Text style={[s.detailValue, { color: colors.vjText }]}>
                  {formatWeight(selectedLot?.grossWeightMg || 0)}
                </Text>
              </View>
              <View style={s.detailCol}>
                <Text style={[s.detailLabel, { color: colors.vjText }]}>Purity</Text>
                <Text style={[s.detailValue, { color: colors.vjAccent }]}>
                  {selectedLot?.purityPercent}%
                </Text>
              </View>
              <View style={s.detailCol}>
                <Text style={[s.detailLabel, { color: colors.vjText }]}>Fine Weight</Text>
                <Text style={[s.detailValue, { color: '#10B981' }]}>
                  {formatWeight(selectedLot?.fineWeightMg || 0)}
                </Text>
              </View>
            </View>

            {selectedLot?.status === 'RECEIVED' || selectedLot?.status === 'PENDING' ? (
              <View style={{ width: '100%', gap: 10, marginTop: 14 }}>
                <Text
                  style={{
                    fontSize: 11,
                    fontWeight: '800',
                    color: colors.vjAccent,
                    textTransform: 'uppercase',
                    letterSpacing: 0.5,
                  }}
                >
                  Choose Metallurgy Workflow:
                </Text>

                {canMeltSelectedLot && (
                  <TouchableOpacity
                    style={[
                      s.workflowBtn,
                      {
                        borderColor: 'rgba(234, 88, 12, 0.4)',
                        backgroundColor: 'rgba(234, 88, 12, 0.08)',
                      },
                    ]}
                    onPress={() => selectedLot && handleSendToMelt(selectedLot)}
                    disabled={updating}
                    activeOpacity={0.8}
                  >
                    <View
                      style={[s.workflowIconBox, { backgroundColor: 'rgba(234, 88, 12, 0.15)' }]}
                    >
                      <Flame size={18} color="#EA580C" />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={[s.workflowBtnTitle, { color: colors.vjText }]}>
                        Send to Furnace (Melt Run)
                      </Text>
                      <Text style={[s.workflowBtnSub, { color: colors.vjText, opacity: 0.65 }]}>
                        Consolidates raw scrap into an unassayed MELT_OUTPUT lot with pooled cost for refining
                      </Text>
                    </View>
                  </TouchableOpacity>
                )}

                {canRefineSelectedLot &&
                  (showRefineryPicker ? (
                    <View
                      style={[
                        s.refineryPickerBox,
                        {
                          borderColor: `${colors.vjAccent}35`,
                          backgroundColor: `${colors.vjAccent}06`,
                        },
                      ]}
                    >
                      <Text
                        style={{
                          fontSize: 12,
                          fontWeight: '800',
                          color: colors.vjText,
                          marginBottom: 8,
                        }}
                      >
                        Select Refinery House Vendor:
                      </Text>
                      {refinerySuppliers.length === 0 ? (
                        <Text
                          style={{
                            fontSize: 12,
                            color: colors.vjText,
                            opacity: 0.6,
                            marginBottom: 8,
                          }}
                        >
                          No REFINERY suppliers registered. Add a REFINERY supplier in Suppliers first.
                        </Text>
                      ) : (
                        <ScrollView
                          horizontal
                          showsHorizontalScrollIndicator={false}
                          style={{ marginBottom: 10 }}
                        >
                          {refinerySuppliers.map((supp) => {
                            const isSel = selectedSupplierId === supp.id;
                            return (
                              <TouchableOpacity
                                key={supp.id}
                                onPress={() => setSelectedSupplierId(supp.id)}
                                style={[
                                  s.suppChip,
                                  {
                                    backgroundColor: isSel
                                      ? colors.vjAccent
                                      : isDark
                                        ? 'rgba(255,255,255,0.06)'
                                        : 'rgba(0,0,0,0.05)',
                                    borderColor: isSel
                                      ? colors.vjAccent
                                      : isDark
                                        ? 'rgba(255,255,255,0.1)'
                                        : 'rgba(0,0,0,0.1)',
                                  },
                                ]}
                              >
                                <Text
                                  style={[
                                    s.suppChipText,
                                    { color: isSel ? colors.vjBg : colors.vjText },
                                  ]}
                                >
                                  {supp.name}
                                </Text>
                              </TouchableOpacity>
                            );
                          })}
                        </ScrollView>
                      )}
                      <View style={{ flexDirection: 'row', gap: 8 }}>
                        <TouchableOpacity
                          style={[s.cancelMiniBtn, { borderColor: colors.border }]}
                          onPress={() => setShowRefineryPicker(false)}
                        >
                          <Text style={{ fontSize: 12, fontWeight: '700', color: colors.vjText }}>
                            Cancel
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={[
                            s.confirmMiniBtn,
                            {
                              backgroundColor: colors.vjAccent,
                              opacity: !selectedSupplierId ? 0.5 : 1,
                            },
                          ]}
                          onPress={() =>
                            selectedLot &&
                            selectedSupplierId &&
                            handleSendToRefinery(selectedLot, selectedSupplierId)
                          }
                          disabled={!selectedSupplierId || updating}
                        >
                          <Send size={12} color={colors.vjBg} style={{ marginRight: 4 }} />
                          <Text style={{ fontSize: 12, fontWeight: '800', color: colors.vjBg }}>
                            Confirm Dispatch
                          </Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  ) : (
                    <TouchableOpacity
                      style={[
                        s.workflowBtn,
                        {
                          borderColor: 'rgba(217, 119, 6, 0.4)',
                          backgroundColor: 'rgba(217, 119, 6, 0.08)',
                        },
                      ]}
                      onPress={() => setShowRefineryPicker(true)}
                      disabled={updating}
                      activeOpacity={0.8}
                    >
                      <View
                        style={[s.workflowIconBox, { backgroundColor: 'rgba(217, 119, 6, 0.15)' }]}
                      >
                        <Factory size={18} color="#D97706" />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={[s.workflowBtnTitle, { color: colors.vjText }]}>
                          Dispatch to Refinery
                        </Text>
                        <Text style={[s.workflowBtnSub, { color: colors.vjText, opacity: 0.65 }]}>
                          Creates a tracked Refinery Batch for assay &amp; CASH / METAL / BOTH settlement
                        </Text>
                      </View>
                    </TouchableOpacity>
                  ))}

                <TouchableOpacity
                  style={[
                    s.voidBtn,
                    {
                      borderColor: 'rgba(239, 68, 68, 0.25)',
                      backgroundColor: 'rgba(239, 68, 68, 0.06)',
                    },
                  ]}
                  onPress={() => selectedLot && handleVoidLot(selectedLot)}
                  disabled={updating}
                  activeOpacity={0.8}
                >
                  <Ban size={14} color="#DC2626" />
                  <Text style={{ fontSize: 12.5, fontWeight: '700', color: '#DC2626' }}>
                    Mark as Voided
                  </Text>
                </TouchableOpacity>
              </View>
            ) : selectedLot?.status === 'SENT_TO_MELT' ? (
              <View style={{ width: '100%', gap: 12, marginTop: 14 }}>
                <View
                  style={[
                    s.statusInfoBox,
                    {
                      backgroundColor: 'rgba(234, 88, 12, 0.08)',
                      borderColor: 'rgba(234, 88, 12, 0.3)',
                    },
                  ]}
                >
                  <Flame size={20} color="#EA580C" />
                  <Text style={[s.statusInfoText, { color: colors.vjText }]}>
                    {selectedBatchId
                      ? `This lot is melting in Melt Batch #${selectedBatchId
                          .slice(0, 8)
                          .toUpperCase()}.`
                      : 'This lot is currently in an active Melt Batch.'}
                  </Text>
                </View>
                <GlassButton
                  title={
                    selectedBatchId
                      ? `Open Melt Batch #${selectedBatchId.slice(0, 8).toUpperCase()}`
                      : 'Open Melt Batches'
                  }
                  icon={<Flame size={16} color="#fff" />}
                  onPress={() => {
                    setSelectedLot(null);
                    router.push('/vault/melt');
                  }}
                />
              </View>
            ) : selectedLot?.status === 'SENT_TO_REFINERY' ? (
              <View style={{ width: '100%', gap: 12, marginTop: 14 }}>
                <View
                  style={[
                    s.statusInfoBox,
                    {
                      backgroundColor: 'rgba(217, 119, 6, 0.08)',
                      borderColor: 'rgba(217, 119, 6, 0.3)',
                    },
                  ]}
                >
                  <Factory size={20} color="#D97706" />
                  <Text style={[s.statusInfoText, { color: colors.vjText }]}>
                    {selectedBatchId
                      ? `This lot is dispatched in Refinery Batch #${selectedBatchId
                          .slice(0, 8)
                          .toUpperCase()}.`
                      : 'This lot is dispatched to a refinery vendor.'}
                  </Text>
                </View>
                <GlassButton
                  title={
                    selectedBatchId
                      ? `Open Refinery Batch #${selectedBatchId.slice(0, 8).toUpperCase()}`
                      : 'Open Refinery Batches'
                  }
                  icon={<Factory size={16} color="#fff" />}
                  onPress={() => {
                    setSelectedLot(null);
                    router.push('/vault/refinery');
                  }}
                />
              </View>
            ) : selectedLot?.status === 'ISSUED_TO_KARIGAR' ? (
              <View style={{ width: '100%', gap: 12, marginTop: 14 }}>
                <View
                  style={[
                    s.statusInfoBox,
                    {
                      backgroundColor: 'rgba(2, 132, 199, 0.08)',
                      borderColor: 'rgba(2, 132, 199, 0.3)',
                    },
                  ]}
                >
                  <Hammer size={20} color="#0284C7" />
                  <Text style={[s.statusInfoText, { color: colors.vjText }]}>
                    This lot has been issued to an artisan/karigar for manufacture.
                  </Text>
                </View>
                <GlassButton
                  title="Open Karigar Ledger"
                  icon={<Hammer size={16} color="#fff" />}
                  onPress={() => {
                    setSelectedLot(null);
                    router.push('/billing/karigars');
                  }}
                />
              </View>
            ) : selectedLot?.status === 'SETTLED' ? (
              <View style={{ width: '100%', gap: 12, marginTop: 14 }}>
                <View
                  style={[
                    s.statusInfoBox,
                    {
                      backgroundColor: 'rgba(16, 185, 129, 0.08)',
                      borderColor: 'rgba(16, 185, 129, 0.3)',
                    },
                  ]}
                >
                  <CheckCircle2 size={20} color="#10B981" />
                  <Text style={[s.statusInfoText, { color: colors.vjText }]}>
                    This lot has been purified and settled by the refinery house.
                  </Text>
                </View>
                <GlassButton
                  title="View in Refinery Batches"
                  icon={<Factory size={16} color="#fff" />}
                  onPress={() => {
                    setSelectedLot(null);
                    router.push('/vault/refinery');
                  }}
                />
              </View>
            ) : (
              <View style={{ paddingVertical: 14 }}>
                <Text
                  style={{ textAlign: 'center', fontSize: 13, color: colors.vjText, opacity: 0.6 }}
                >
                  This lot is in status {selectedLot?.status} and excluded from active on-hand
                  vault totals.
                </Text>
              </View>
            )}

            <View style={{ width: '100%', marginTop: 16 }}>
              <GlassButton
                title="Close"
                onPress={() => setSelectedLot(null)}
                variant="secondary"
                disabled={updating}
              />
            </View>
          </TouchableOpacity>
        </TouchableOpacity>
      </Modal>
    </TwoToneWrapper>
  );
}

const s = StyleSheet.create({
  container: { flex: 1 },
  shortcutBar: {
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 16,
    marginTop: 10,
    marginBottom: 6,
  },
  hubShortcutBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    borderRadius: 12,
    borderWidth: 1.2,
  },
  hubShortcutText: {
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 0.2,
  },
  filterWrap: {
    paddingHorizontal: 16,
    paddingVertical: 6,
  },
  filterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  filterChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.72)',
  },
  filterChipText: {
    fontSize: 11.5,
    fontWeight: '800',
  },
  filterDivider: {
    width: 1,
    height: 18,
    marginHorizontal: 2,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 12,
    marginTop: 60,
  },
  loadingText: { fontSize: 14, fontWeight: '600' },
  emptyContainer: { alignItems: 'center', marginTop: 60, gap: 8, paddingHorizontal: 24 },
  emptyTitle: { fontSize: 18, fontWeight: '800' },
  emptySubtitle: { fontSize: 13, textAlign: 'center' },
  card: { padding: 16, borderRadius: 18, borderWidth: 1 },
  cardTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 12,
  },
  lotCustomer: { fontSize: 16, fontWeight: '900' },
  struckText: { textDecorationLine: 'line-through', opacity: 0.65 },
  metalPill: { paddingHorizontal: 7, paddingVertical: 2.5, borderRadius: 6, borderWidth: 1 },
  metalPillText: { fontSize: 10, fontWeight: '800' },
  stageChip: { paddingHorizontal: 7, paddingVertical: 2.5, borderRadius: 6 },
  stageChipText: { fontSize: 10, fontWeight: '800' },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
  },
  statusText: { fontSize: 10, fontWeight: '900', letterSpacing: 0.5 },
  cardMiddle: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 11,
    borderRadius: 12,
    marginBottom: 10,
  },
  detailCol: { gap: 3 },
  detailLabel: { fontSize: 10, fontWeight: '700', textTransform: 'uppercase', opacity: 0.6 },
  detailValue: { fontSize: 13, fontWeight: '800', fontFamily: 'monospace' },
  cardFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderTopWidth: 1,
    paddingTop: 8,
  },
  footerHint: { fontSize: 11, fontWeight: '600' },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  modalCard: { width: '100%', maxWidth: 420, borderRadius: 24, padding: 22, borderWidth: 1 },
  modalTitle: { fontSize: 18, fontWeight: '800' },
  modalSub: { fontSize: 13 },
  lotDetailBanner: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
    marginVertical: 4,
  },
  workflowBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: 14,
    borderWidth: 1.2,
  },
  workflowIconBox: {
    width: 36,
    height: 36,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
  },
  workflowBtnTitle: { fontSize: 14, fontWeight: '800', marginBottom: 2 },
  workflowBtnSub: { fontSize: 11, lineHeight: 15 },
  refineryPickerBox: { padding: 12, borderRadius: 14, borderWidth: 1 },
  suppChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
    marginRight: 8,
  },
  suppChipText: { fontSize: 12, fontWeight: '700' },
  cancelMiniBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  confirmMiniBtn: {
    flex: 1,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    paddingVertical: 8,
    borderRadius: 8,
  },
  voidBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    borderRadius: 10,
    borderWidth: 1,
    marginTop: 4,
  },
  statusInfoBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
  },
  statusInfoText: { flex: 1, fontSize: 12.5, lineHeight: 17, fontWeight: '600' },
});
