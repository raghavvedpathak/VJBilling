// app/inventory/fine-stock.tsx — Phase 2 v2.62 Canonical Screen (STEP 12.16)
// Displays Fine Gold / Fine Silver perpetual movement ledger (newest first with running balance),
// plus Owner Opening Fine Stock entry (recordOpeningFineStock) and reversal (reverseOpeningFineStock).

import React, { useState, useCallback, useMemo, memo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ActivityIndicator,
  Modal,
  TextInput,
  Alert,
  useWindowDimensions,
} from 'react-native';
import { FlashList } from '@shopify/flash-list';
import { useLocalSearchParams, useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { TwoToneWrapper } from '@/components/common/TwoToneWrapper';
import {
  GlassCard,
  GlassButton,
  GlassInput,
  GlassPickerInput,
  HeaderPill,
} from '@/components/ui/Glass';
import { GlassDatePickerModal } from '@/components/ui/GlassDatePickerModal';
import { useFirmStore } from '@/store/phase1/useFirmStore';
import { appSettingsStore } from '@/store/phase1/appSettingsStore';
import { fineStockService } from '@/services/phase2/fineStockService';
import { getUserFriendlyErrorMessage } from '@/constants/errorMessageMap';
import { formatWeightMg, gramsToMg, parseCleanFloat } from '@/utils/calculations';
import { formatDate } from '@/utils/formatDate';
import { COLORS, getThemeColors } from '@/constants/theme';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Calendar as CalendarIcon,
  Plus,
  RotateCcw,
  Scale,
  Sparkles,
  X,
} from 'lucide-react-native';
import type {
  FineStockMovementType,
  FineStockMovementWithBalance,
  Metal,
} from '@/types/phase2/phase2.types';

const MOVEMENT_LABELS: Record<FineStockMovementType, string> = {
  REFINERY_RECEIPT: 'Refinery Receipt',
  SUPPLIER_PAYMENT_REVERSAL: 'Supplier Payment Reversed',
  KARIGAR_RETURN: 'Karigar Fine Return',
  KARIGAR_ISSUE_REVERSAL: 'Karigar Issue Reversed',
  OPENING: 'Opening Fine Stock',
  PURCHASE_RECEIPT: 'Bullion Purchase Receipt',
  KARIGAR_PAYMENT_REVERSAL: 'Karigar Payment Reversed',
  ISSUED_TO_KARIGAR: 'Issued to Karigar',
  GIVEN_TO_SUPPLIER: 'Given to Supplier',
  OPENING_REVERSAL: 'Opening Entry Reversed',
  PAID_TO_KARIGAR: 'Paid to Karigar',
};

type MovementRowProps = {
  item: FineStockMovementWithBalance;
  isReversed: boolean;
  colors: ReturnType<typeof getThemeColors>;
  onReverseOpening: (movement: FineStockMovementWithBalance) => void;
};

const FineStockMovementRow = memo(
  ({ item, isReversed, colors, onReverseOpening }: MovementRowProps) => {
    const isIn = item.direction === 'IN';
    const accent = isIn ? '#047857' : '#DC2626';
    const bg = isIn ? 'rgba(16, 185, 129, 0.14)' : 'rgba(239, 68, 68, 0.12)';
    const label = MOVEMENT_LABELS[item.movementType as FineStockMovementType] ?? item.movementType;
    const canReverse = item.movementType === 'OPENING' && !isReversed;

    return (
      <GlassCard
        testID={`fine-stock-movement-${item.id}`}
        style={[s.rowCard, { borderColor: `${colors.vjAccent}22` }]}
      >
        <View style={s.rowTop}>
          <View style={[s.dirIcon, { backgroundColor: bg }]}>
            {isIn ? (
              <ArrowDownLeft size={16} color={accent} />
            ) : (
              <ArrowUpRight size={16} color={accent} />
            )}
          </View>

          <View style={{ flex: 1 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <Text style={[s.rowTitle, { color: colors.vjText }]}>{label}</Text>
              {isReversed && (
                <View style={s.reversedBadge}>
                  <Text style={s.reversedBadgeText}>REVERSED</Text>
                </View>
              )}
            </View>
            <Text style={[s.rowDate, { color: colors.vjText }]}>
              {formatDate(item.movementDate)}
              {item.refType ? ` · ${item.refType.replace(/_/g, ' ')}` : ''}
            </Text>
          </View>

          <View style={{ alignItems: 'flex-end' }}>
            <Text style={[s.rowDelta, { color: accent }]}>
              {isIn ? '+' : '-'}
              {formatWeightMg(item.fineWeightMg)}
            </Text>
            <Text style={[s.rowBal, { color: colors.vjText }]}>
              Bal: {formatWeightMg(item.runningBalanceMg)}
            </Text>
          </View>
        </View>

        {(item.notes || canReverse) && (
          <View style={[s.rowFooter, { borderTopColor: `${colors.vjAccent}14` }]}>
            <Text style={[s.rowNotes, { color: colors.vjText }]} numberOfLines={2}>
              {item.notes || 'Owner opening stock entry'}
            </Text>
            {canReverse && (
              <TouchableOpacity
                testID={`reverse-opening-btn-${item.id}`}
                onPress={() => onReverseOpening(item)}
                style={s.reverseBtn}
                activeOpacity={0.75}
              >
                <RotateCcw size={12} color="#DC2626" />
                <Text style={s.reverseBtnText}>Reverse</Text>
              </TouchableOpacity>
            )}
          </View>
        )}
      </GlassCard>
    );
  }
);

FineStockMovementRow.displayName = 'FineStockMovementRow';

export default function FineStockScreen() {
  const params = useLocalSearchParams<{ metal?: string }>();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const isTablet = width >= 768;

  const { activeFirmId } = useFirmStore();
  const activeTheme = appSettingsStore((st: any) => st.theme);
  const isDark = activeTheme === 'dark';
  const colors = getThemeColors(activeTheme);

  const initialMetal: Metal = params.metal === 'SILVER' ? 'SILVER' : 'GOLD';
  const [metal, setMetal] = useState<Metal>(initialMetal);
  const [movements, setMovements] = useState<FineStockMovementWithBalance[]>([]);
  const [loading, setLoading] = useState(true);

  const todayIso = useMemo(() => {
    const t = new Date();
    const y = t.getFullYear();
    const m = String(t.getMonth() + 1).padStart(2, '0');
    const d = String(t.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }, []);

  // Opening Fine Stock modal state
  const [showOpeningModal, setShowOpeningModal] = useState(false);
  const [openingGrams, setOpeningGrams] = useState('');
  const [openingDate, setOpeningDate] = useState(todayIso);
  const [openingNotes, setOpeningNotes] = useState('');
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Reverse Opening modal state
  const [reversingMovement, setReversingMovement] = useState<FineStockMovementWithBalance | null>(
    null
  );
  const [reverseReason, setReverseReason] = useState('');

  const loadMovements = useCallback(async () => {
    if (!activeFirmId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const rows = await fineStockService.listMovements(activeFirmId, metal);
      setMovements(rows);
    } catch (e) {
      console.error('[FineStockScreen] listMovements failed:', e);
    } finally {
      setLoading(false);
    }
  }, [activeFirmId, metal]);

  useFocusEffect(
    useCallback(() => {
      if (params.metal === 'GOLD' || params.metal === 'SILVER') {
        setMetal(params.metal);
      }
      void loadMovements();
    }, [loadMovements, params.metal])
  );

  const currentBalanceMg = movements.length > 0 ? movements[0].runningBalanceMg : 0;

  const reversedOpeningIds = useMemo(() => {
    const set = new Set<string>();
    for (const m of movements) {
      if (m.movementType === 'OPENING_REVERSAL' && m.refId) {
        set.add(m.refId);
      }
    }
    return set;
  }, [movements]);

  const handleSaveOpening = async () => {
    if (!activeFirmId) return;
    const grams = parseCleanFloat(openingGrams);
    if (isNaN(grams) || grams <= 0) {
      Alert.alert('Invalid Weight', 'Please enter a fine weight greater than 0.');
      return;
    }
    if (openingDate > todayIso) {
      Alert.alert('Invalid Date', 'Entry date cannot be in the future.');
      return;
    }

    const fineWeightMg = gramsToMg(grams);
    const trimmedNotes = openingNotes.trim();

    setIsSubmitting(true);
    try {
      try {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      } catch {}
      await fineStockService.recordOpeningFineStock(
        {
          metal,
          fineWeightMg,
          entryDate: openingDate,
          ...(trimmedNotes ? { notes: trimmedNotes } : {}),
        },
        activeFirmId
      );
      setShowOpeningModal(false);
      setOpeningGrams('');
      setOpeningNotes('');
      setOpeningDate(todayIso);
      await loadMovements();
    } catch (e: unknown) {
      Alert.alert('Error', getUserFriendlyErrorMessage(e));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConfirmReverse = async () => {
    if (!activeFirmId || !reversingMovement) return;
    const trimmed = reverseReason.trim();
    if (!trimmed) {
      Alert.alert('Reason Required', 'Please enter a reason for reversing this opening entry.');
      return;
    }

    setIsSubmitting(true);
    try {
      try {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      } catch {}
      await fineStockService.reverseOpeningFineStock(reversingMovement.id, trimmed, activeFirmId);
      setReversingMovement(null);
      setReverseReason('');
      await loadMovements();
    } catch (e: unknown) {
      Alert.alert('Reversal Failed', getUserFriendlyErrorMessage(e));
    } finally {
      setIsSubmitting(false);
    }
  };

  const headerPills = (
    <View style={s.headerPills}>
      <HeaderPill
        icon={<Sparkles size={12} color={colors.vjBg} />}
        label={metal === 'GOLD' ? 'Fine Gold (100%)' : 'Fine Silver (100%)'}
      />
      <HeaderPill
        icon={<Scale size={12} color="#4ADE80" />}
        label={`On Hand: ${formatWeightMg(currentBalanceMg)}`}
        variant="success"
      />
    </View>
  );

  return (
    <TwoToneWrapper title="Fine Metal Stock" showBack headerContent={headerPills}>
      <View
        style={[s.container, isTablet && { maxWidth: 780, width: '100%', alignSelf: 'center' }]}
      >
        {/* Metal Switcher + Add Opening Entry */}
        <View style={s.toolbar}>
          <View style={s.tabRow}>
            {(['GOLD', 'SILVER'] as const).map((m) => {
              const active = metal === m;
              return (
                <TouchableOpacity
                  key={m}
                  testID={`fine-stock-tab-${m.toLowerCase()}`}
                  onPress={() => {
                    try {
                      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                    } catch {}
                    setMetal(m);
                  }}
                  style={[
                    s.tabChip,
                    active
                      ? { backgroundColor: colors.vjAccent, borderColor: colors.vjAccent }
                      : { borderColor: `${colors.vjAccent}35` },
                  ]}
                >
                  <Text style={[s.tabText, { color: active ? '#FFFFFF' : colors.vjText }]}>
                    {m === 'GOLD' ? 'Fine Gold' : 'Fine Silver'}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <TouchableOpacity
            testID="record-opening-fine-stock-btn"
            style={[s.addBtn, { backgroundColor: colors.vjAccent }]}
            onPress={() => {
              setOpeningGrams('');
              setOpeningNotes('');
              setOpeningDate(todayIso);
              setShowOpeningModal(true);
            }}
            activeOpacity={0.85}
          >
            <Plus size={15} color="#FFFFFF" />
            <Text style={s.addBtnText}>Opening</Text>
          </TouchableOpacity>
        </View>

        {loading && movements.length === 0 ? (
          <View style={s.centerBox}>
            <ActivityIndicator size="large" color={colors.vjAccent} />
            <Text style={[s.loadingText, { color: colors.vjText }]}>
              Loading fine stock ledger...
            </Text>
          </View>
        ) : (
          <FlashList
            data={movements}
            keyExtractor={(item) => item.id}
            renderItem={({ item }) => (
              <FineStockMovementRow
                item={item}
                isReversed={reversedOpeningIds.has(item.id)}
                colors={colors}
                onReverseOpening={(m) => {
                  setReverseReason('');
                  setReversingMovement(m);
                }}
              />
            )}
            // @ts-ignore: estimatedItemSize required by FlashList
            estimatedItemSize={94}
            contentContainerStyle={{
              paddingHorizontal: 16,
              paddingTop: 8,
              paddingBottom: Math.max(insets.bottom + 80, 100),
            }}
            showsVerticalScrollIndicator={false}
            ListEmptyComponent={
              <View style={s.emptyBox}>
                <Sparkles size={44} color={colors.vjAccent} style={{ opacity: 0.25 }} />
                <Text style={[s.emptyTitle, { color: colors.vjText }]}>
                  No Fine {metal === 'GOLD' ? 'Gold' : 'Silver'} Movements
                </Text>
                <Text style={[s.emptySub, { color: colors.vjText }]}>
                  Refinery receipts, bullion purchases, karigar issues, supplier payments, and
                  opening fine stock entries appear here.
                </Text>
              </View>
            }
          />
        )}
      </View>

      {/* Record Opening Fine Stock Modal */}
      <Modal
        visible={showOpeningModal}
        transparent
        animationType="fade"
        onRequestClose={() => { if (!isSubmitting) setShowOpeningModal(false); }}
      >
        <TouchableOpacity
          style={s.modalOverlay}
          activeOpacity={1}
          onPress={() => !isSubmitting && setShowOpeningModal(false)}
        >
          <TouchableOpacity
            activeOpacity={1}
            style={[
              s.modalCard,
              {
                backgroundColor: isDark ? '#1C1418' : colors.vjBg,
                borderColor: `${colors.vjAccent}35`,
              },
            ]}
          >
            <View style={s.modalHeader}>
              <Text style={[s.modalTitle, { color: colors.vjText }]}>
                Record Opening Fine {metal === 'GOLD' ? 'Gold' : 'Silver'}
              </Text>
              <TouchableOpacity onPress={() => !isSubmitting && setShowOpeningModal(false)}>
                <X size={20} color={colors.vjText} />
              </TouchableOpacity>
            </View>

            <View style={{ marginBottom: 12 }}>
              <GlassPickerInput
                label="Entry Date *"
                placeholder="Select date..."
                selectedLabel={formatDate(openingDate)}
                selectedSublabel={openingDate === todayIso ? 'Today' : undefined}
                onPress={() => setShowDatePicker(true)}
                icon={<CalendarIcon size={16} color={COLORS.goldAccent} />}
              />
            </View>

            <GlassInput
              label="Fine Weight (100% Pure Grams) *"
              placeholder="0.000"
              keyboardType="decimal-pad"
              unit="g"
              value={openingGrams}
              onChangeText={setOpeningGrams}
            />

            <GlassInput
              label="Notes (Optional)"
              placeholder="e.g. Opening fine bullion bar in vault"
              value={openingNotes}
              onChangeText={setOpeningNotes}
            />

            <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
              <View style={{ flex: 1 }}>
                <GlassButton
                  title="Cancel"
                  variant="secondary"
                  onPress={() => setShowOpeningModal(false)}
                  disabled={isSubmitting}
                />
              </View>
              <View style={{ flex: 1 }}>
                <GlassButton
                  title={isSubmitting ? 'Saving...' : 'Save Entry'}
                  onPress={handleSaveOpening}
                  disabled={isSubmitting}
                />
              </View>
            </View>
          </TouchableOpacity>
        </TouchableOpacity>
      </Modal>

      {/* Reverse Opening Modal */}
      <Modal
        visible={!!reversingMovement}
        transparent
        animationType="fade"
        onRequestClose={() => { if (!isSubmitting) setReversingMovement(null); }}
      >
        <TouchableOpacity
          style={s.modalOverlay}
          activeOpacity={1}
          onPress={() => !isSubmitting && setReversingMovement(null)}
        >
          <TouchableOpacity
            activeOpacity={1}
            style={[
              s.modalCard,
              {
                backgroundColor: isDark ? '#1C1418' : colors.vjBg,
                borderColor: 'rgba(239, 68, 68, 0.35)',
              },
            ]}
          >
            <Text style={[s.modalTitle, { color: '#DC2626', marginBottom: 6 }]}>
              Reverse Opening Entry
            </Text>
            <Text style={[s.modalSub, { color: colors.vjText }]}>
              This records an append-only OUT reversal of{' '}
              {formatWeightMg(reversingMovement?.fineWeightMg || 0)} fine{' '}
              {metal === 'GOLD' ? 'gold' : 'silver'}.
            </Text>

            <TextInput
              testID="reverse-opening-reason-input"
              value={reverseReason}
              onChangeText={setReverseReason}
              placeholder="Enter reason for reversal..."
              placeholderTextColor={`${colors.vjText}55`}
              maxLength={200}
              multiline
              style={[
                s.reasonInput,
                {
                  color: colors.vjText,
                  borderColor: `${colors.vjAccent}35`,
                  backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : '#ffffff',
                },
              ]}
            />

            <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
              <View style={{ flex: 1 }}>
                <GlassButton
                  title="Cancel"
                  variant="secondary"
                  onPress={() => setReversingMovement(null)}
                  disabled={isSubmitting}
                />
              </View>
              <View style={{ flex: 1 }}>
                <GlassButton
                  title={isSubmitting ? 'Reversing...' : 'Reverse'}
                  variant="danger"
                  onPress={handleConfirmReverse}
                  disabled={isSubmitting || reverseReason.trim().length === 0}
                />
              </View>
            </View>
          </TouchableOpacity>
        </TouchableOpacity>
      </Modal>

      <GlassDatePickerModal
        visible={showDatePicker}
        title="Opening Entry Date"
        value={openingDate}
        maxDate={todayIso}
        onClose={() => setShowDatePicker(false)}
        onSelect={(d) => setOpeningDate(d)}
      />
    </TwoToneWrapper>
  );
}

const s = StyleSheet.create({
  container: { flex: 1 },
  headerPills: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
    marginTop: 4,
  },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 8,
    gap: 10,
  },
  tabRow: { flexDirection: 'row', gap: 8 },
  tabChip: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
  },
  tabText: { fontSize: 12.5, fontWeight: '800' },
  addBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 10,
  },
  addBtnText: { color: '#FFFFFF', fontSize: 12.5, fontWeight: '800' },
  centerBox: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 10 },
  loadingText: { fontSize: 13.5, fontWeight: '600', opacity: 0.65 },
  emptyBox: { alignItems: 'center', marginTop: 64, paddingHorizontal: 28, gap: 8 },
  emptyTitle: { fontSize: 17, fontWeight: '800' },
  emptySub: { fontSize: 13, textAlign: 'center', opacity: 0.6, lineHeight: 18 },
  rowCard: { padding: 14, borderRadius: 16, borderWidth: 1, marginBottom: 10 },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  dirIcon: {
    width: 36,
    height: 36,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
  },
  rowTitle: { fontSize: 14, fontWeight: '800' },
  rowDate: { fontSize: 11.5, fontWeight: '600', opacity: 0.6, marginTop: 2 },
  rowDelta: { fontSize: 14, fontWeight: '900', fontFamily: 'monospace' },
  rowBal: { fontSize: 11, fontWeight: '700', fontFamily: 'monospace', opacity: 0.65, marginTop: 2 },
  rowFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginTop: 10,
    paddingTop: 8,
    borderTopWidth: 1,
  },
  rowNotes: { flex: 1, fontSize: 11.5, fontWeight: '500', opacity: 0.7 },
  reversedBadge: {
    backgroundColor: 'rgba(239, 68, 68, 0.12)',
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 5,
  },
  reversedBadgeText: { fontSize: 9, fontWeight: '900', color: '#DC2626' },
  reverseBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: 'rgba(239, 68, 68, 0.10)',
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.28)',
  },
  reverseBtnText: { fontSize: 11, fontWeight: '800', color: '#DC2626' },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalCard: { width: '100%', maxWidth: 420, borderRadius: 22, padding: 20, borderWidth: 1 },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  modalTitle: { fontSize: 17, fontWeight: '800' },
  modalSub: { fontSize: 13, opacity: 0.75, marginBottom: 12, lineHeight: 18 },
  reasonInput: {
    width: '100%',
    minHeight: 72,
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    fontSize: 13.5,
    textAlignVertical: 'top',
  },
});
