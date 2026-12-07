// app/inventory/loose-lot-detail.tsx — Phase 2 v2.59 Canonical Screen (Screen E — STEP 16.5)
// Read-only Loose Lot Detail + append-only loose_stock_events timeline (FIX-DRILLDOWN-LOOSE-1 v2.38).
// Compliant with RULE-1A-WEIGHT-DISPLAY, G67 currency formatting, dateFormatToken, and FlashList + React.memo.

import React, { useState, useCallback, memo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ActivityIndicator,
  TouchableOpacity,
  useWindowDimensions,
} from 'react-native';
import { FlashList } from '@shopify/flash-list';
import { useRouter, useLocalSearchParams, useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { format, parseISO } from 'date-fns';
import * as Haptics from 'expo-haptics';
import { TwoToneWrapper } from '@/components/common/TwoToneWrapper';
import { GlassCard, HeaderPill } from '@/components/ui/Glass';
import { useFirmStore } from '@/store/phase1/useFirmStore';
import { appSettingsStore } from '@/store/phase1/appSettingsStore';
import {
  inventoryDrillDownService,
  type LooseLotDetail,
} from '@/services/phase2/inventoryDrillDownService';
import {
  formatWeightMg,
  formatRupees,
  getDisplayPurity,
} from '@/utils/calculations';
import { getThemeColors } from '@/constants/theme';
import {
  Boxes,
  Scale,
  Plus,
  ArrowDownLeft,
  ArrowUpRight,
  RotateCcw,
  AlertCircle,
  Tag,
  Clock,
} from 'lucide-react-native';
import type { LooseStockEvent, LooseStockEventType } from '@/types/phase2/phase2.types';

const EVENT_META: Record<
  LooseStockEventType,
  { label: string; color: string; bg: string }
> = {
  STOCK_ADDED: { label: 'Stock Added', color: '#047857', bg: 'rgba(16, 185, 129, 0.14)' },
  STOCK_SOLD: { label: 'Stock Sold', color: '#B45309', bg: 'rgba(217, 119, 6, 0.14)' },
  LOT_DEPLETED: { label: 'Lot Depleted', color: '#DC2626', bg: 'rgba(239, 68, 68, 0.14)' },
  STOCK_RESTORED: { label: 'Stock Restored', color: '#2563EB', bg: 'rgba(37, 99, 235, 0.14)' },
};

const formatEventTime = (iso: string, token: string): string => {
  try {
    return format(parseISO(iso), `${token}, hh:mm a`);
  } catch {
    return iso;
  }
};

type EventRowProps = {
  event: LooseStockEvent;
  dateFormatToken: string;
  colors: ReturnType<typeof getThemeColors>;
};

const LooseEventRow = memo(({ event, dateFormatToken, colors }: EventRowProps) => {
  const meta = EVENT_META[event.eventType as LooseStockEventType] ?? {
    label: event.eventType,
    color: colors.vjText,
    bg: `${colors.vjAccent}14`,
  };
  const isPositive = event.pieceCountDelta >= 0;
  const pieceSign = isPositive ? '+' : '';
  const weightSign = event.weightMgDelta >= 0 ? '+' : '-';

  const renderIcon = () => {
    if (event.eventType === 'STOCK_ADDED') return <ArrowDownLeft size={15} color={meta.color} />;
    if (event.eventType === 'STOCK_RESTORED') return <RotateCcw size={15} color={meta.color} />;
    if (event.eventType === 'LOT_DEPLETED') return <AlertCircle size={15} color={meta.color} />;
    return <ArrowUpRight size={15} color={meta.color} />;
  };

  return (
    <GlassCard style={[s.eventCard, { borderColor: `${colors.vjAccent}22` }]}>
      <View style={s.eventTopRow}>
        <View style={[s.eventIconCircle, { backgroundColor: meta.bg }]}>{renderIcon()}</View>

        <View style={{ flex: 1 }}>
          <Text style={[s.eventLabel, { color: colors.vjText }]}>{meta.label}</Text>
          <View style={s.eventTimeRow}>
            <Clock size={10.5} color={colors.vjText} style={{ opacity: 0.5 }} />
            <Text style={[s.eventTime, { color: colors.vjText }]}>
              {formatEventTime(event.timestamp, dateFormatToken)}
            </Text>
          </View>
        </View>

        <View style={{ alignItems: 'flex-end' }}>
          <Text style={[s.deltaPrimary, { color: meta.color }]}>
            {pieceSign}
            {event.pieceCountDelta} pcs
          </Text>
          <Text style={[s.deltaWeight, { color: colors.vjText }]}>
            {weightSign}
            {formatWeightMg(Math.abs(event.weightMgDelta))}
          </Text>
        </View>
      </View>

      {(event.purchaseRatePaise != null ||
        event.wastagePercent != null ||
        event.saleInvoiceId ||
        event.creditNoteId) && (
        <View style={[s.eventMetaStrip, { borderTopColor: `${colors.vjAccent}14` }]}>
          {event.purchaseRatePaise != null && (
            <Text style={[s.eventMetaChip, { color: colors.vjText }]}>
              Rate: {formatRupees(event.purchaseRatePaise)}/g
            </Text>
          )}
          {event.wastagePercent != null && (
            <Text style={[s.eventMetaChip, { color: colors.vjText }]}>
              Wastage: {event.wastagePercent}%
            </Text>
          )}
          {event.saleInvoiceId && (
            <Text style={[s.eventMetaChip, { color: colors.vjAccent }]}>
              Sale Ref: {event.saleInvoiceId.slice(0, 8).toUpperCase()}
            </Text>
          )}
          {event.creditNoteId && (
            <Text style={[s.eventMetaChip, { color: '#2563EB' }]}>
              Credit Note: {event.creditNoteId.slice(0, 8).toUpperCase()}
            </Text>
          )}
        </View>
      )}
    </GlassCard>
  );
});

export default function LooseLotDetailScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const isTablet = width >= 768;

  const params = useLocalSearchParams<{ lotId: string }>();
  const lotId = Array.isArray(params.lotId) ? params.lotId[0] : params.lotId;

  const { activeFirmId } = useFirmStore();
  const activeTheme = appSettingsStore((s: any) => s.theme);
  const dateFormatToken = appSettingsStore((s: any) => s.dateFormatToken) || 'dd/MM/yyyy';
  const colors = getThemeColors(activeTheme);

  const [detail, setDetail] = useState<LooseLotDetail | null>(null);
  const [loading, setLoading] = useState(true);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      const fetchDetail = async () => {
        if (!activeFirmId || !lotId) {
          if (active) setLoading(false);
          return;
        }
        try {
          const result = await inventoryDrillDownService.getLooseLotDetail(activeFirmId, lotId);
          if (active) setDetail(result);
        } catch (e) {
          console.error('[LooseLotDetail] Failed to load lot detail:', e);
          if (active) setDetail(null);
        } finally {
          if (active) setLoading(false);
        }
      };

      void fetchDetail();
      return () => {
        active = false;
      };
    }, [activeFirmId, lotId])
  );

  const purityDisplay = detail
    ? getDisplayPurity(detail.purityPercent, detail.purityKarat, detail.metal)
    : '';
  const avgWeightMg =
    detail && detail.pieceCount > 0 ? Math.round(detail.totalWeightMg / detail.pieceCount) : 0;

  const headerContent = detail ? (
    <View style={s.headerPillRow}>
      <HeaderPill icon={<Boxes size={12} color={colors.vjBg} />} label="LOOSE POOL" />
      <HeaderPill
        icon={<Tag size={12} color={colors.vjBg} />}
        label={`${detail.metal} · ${purityDisplay}`}
      />
      <HeaderPill
        icon={<Scale size={12} color="#4ADE80" />}
        label={detail.status}
        variant={detail.status === 'ACTIVE' ? 'success' : 'default'}
      />
    </View>
  ) : null;

  const listHeader = detail ? (
    <View style={{ marginBottom: 14 }}>
      <GlassCard style={[s.summaryCard, { borderColor: `${colors.vjAccent}28` }]}>
        <View style={s.summaryHeaderRow}>
          <View style={{ flex: 1 }}>
            <Text style={[s.designTitle, { color: colors.vjText }]}>{detail.designName}</Text>
            <Text style={[s.categorySub, { color: colors.vjText }]}>
              Category: {detail.categoryName} · HSN: {detail.hsnCode}
            </Text>
          </View>
          <View
            style={[
              s.statusPill,
              {
                backgroundColor:
                  detail.status === 'ACTIVE'
                    ? 'rgba(16, 185, 129, 0.14)'
                    : 'rgba(239, 68, 68, 0.14)',
              },
            ]}
          >
            <Text
              style={[
                s.statusPillText,
                { color: detail.status === 'ACTIVE' ? '#047857' : '#DC2626' },
              ]}
            >
              {detail.status}
            </Text>
          </View>
        </View>

        <View style={[s.metricsGrid, { borderTopColor: `${colors.vjAccent}18` }]}>
          <View style={s.metricBox}>
            <Text style={[s.metricLabel, { color: colors.vjText }]}>On Hand Pieces</Text>
            <Text style={[s.metricValue, { color: colors.vjText }]}>{detail.pieceCount} pcs</Text>
          </View>

          <View style={s.metricBox}>
            <Text style={[s.metricLabel, { color: colors.vjText }]}>Total Weight</Text>
            <Text style={[s.metricValue, { color: colors.vjAccent }]}>
              {formatWeightMg(detail.totalWeightMg)}
            </Text>
          </View>

          <View style={s.metricBox}>
            <Text style={[s.metricLabel, { color: colors.vjText }]}>Avg / Piece</Text>
            <Text style={[s.metricValue, { color: colors.vjText }]}>
              {formatWeightMg(avgWeightMg)}
            </Text>
          </View>
        </View>
      </GlassCard>

      <Text style={[s.timelineHeading, { color: colors.vjText }]}>
        Pool Movement History ({detail.events.length})
      </Text>
    </View>
  ) : null;

  return (
    <TwoToneWrapper
      title={detail?.designName || 'Loose Lot Detail'}
      showBack
      headerContent={headerContent}
    >
      <View
        style={[s.container, isTablet && { maxWidth: 780, width: '100%', alignSelf: 'center' }]}
      >
        {loading ? (
          <View style={s.centerBox}>
            <ActivityIndicator size="large" color={colors.vjAccent} />
            <Text style={[s.loadingText, { color: colors.vjText }]}>Loading loose lot...</Text>
          </View>
        ) : !detail ? (
          <View style={s.centerBox}>
            <Boxes size={48} color={colors.vjAccent} style={{ opacity: 0.3 }} />
            <Text style={[s.emptyTitle, { color: colors.vjText }]}>Loose Lot Not Found</Text>
          </View>
        ) : (
          <FlashList
            data={detail.events}
            keyExtractor={(item) => item.id}
            ListHeaderComponent={listHeader}
            renderItem={({ item }) => (
              <LooseEventRow event={item} dateFormatToken={dateFormatToken} colors={colors} />
            )}
            // @ts-ignore: estimatedItemSize required by FlashList
            estimatedItemSize={86}
            contentContainerStyle={{
              paddingHorizontal: 16,
              paddingTop: 16,
              paddingBottom: Math.max(insets.bottom + 110, 120),
            }}
            showsVerticalScrollIndicator={false}
            ListEmptyComponent={
              <View style={s.emptyEventsBox}>
                <Text style={[s.emptySubtitle, { color: colors.vjText }]}>
                  No stock movement events recorded for this lot yet.
                </Text>
              </View>
            }
          />
        )}
      </View>

      {detail && (
        <TouchableOpacity
          testID="loose-lot-detail-add-more-fab"
          style={[
            s.fab,
            { backgroundColor: colors.vjAccent, bottom: Math.max(insets.bottom + 24, 40) },
          ]}
          onPress={() => {
            try {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            } catch {}
            router.push('/inventory/add-loose-stock');
          }}
          activeOpacity={0.85}
        >
          <Plus size={26} color="#ffffff" />
        </TouchableOpacity>
      )}
    </TwoToneWrapper>
  );
}

const s = StyleSheet.create({
  container: { flex: 1 },
  headerPillRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
    marginTop: 4,
  },
  centerBox: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 24,
  },
  loadingText: { fontSize: 14, fontWeight: '600', opacity: 0.7 },
  emptyTitle: { fontSize: 18, fontWeight: '800' },
  emptySubtitle: { fontSize: 13, opacity: 0.6, textAlign: 'center' },
  summaryCard: {
    padding: 16,
    borderRadius: 18,
    borderWidth: 1.2,
    marginBottom: 16,
  },
  summaryHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
    marginBottom: 14,
  },
  designTitle: { fontSize: 18, fontWeight: '900', marginBottom: 3 },
  categorySub: { fontSize: 12, fontWeight: '600', opacity: 0.65 },
  statusPill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
  },
  statusPillText: {
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 0.6,
  },
  metricsGrid: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingTop: 12,
    borderTopWidth: 1,
    gap: 8,
  },
  metricBox: { flex: 1, gap: 3 },
  metricLabel: {
    fontSize: 10,
    fontWeight: '800',
    textTransform: 'uppercase',
    opacity: 0.55,
  },
  metricValue: {
    fontSize: 14.5,
    fontWeight: '900',
    fontFamily: 'monospace',
  },
  timelineHeading: {
    fontSize: 12.5,
    fontWeight: '900',
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    opacity: 0.7,
    marginLeft: 4,
  },
  eventCard: {
    padding: 14,
    borderRadius: 16,
    borderWidth: 1,
    marginBottom: 10,
  },
  eventTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  eventIconCircle: {
    width: 36,
    height: 36,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
  },
  eventLabel: { fontSize: 14, fontWeight: '800', marginBottom: 2 },
  eventTimeRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  eventTime: { fontSize: 11, fontWeight: '600', opacity: 0.6 },
  deltaPrimary: { fontSize: 14, fontWeight: '900', fontFamily: 'monospace' },
  deltaWeight: { fontSize: 11.5, fontWeight: '700', fontFamily: 'monospace', opacity: 0.75 },
  eventMetaStrip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginTop: 10,
    paddingTop: 8,
    borderTopWidth: 1,
  },
  eventMetaChip: {
    fontSize: 11,
    fontWeight: '700',
    opacity: 0.75,
  },
  emptyEventsBox: {
    paddingVertical: 28,
    alignItems: 'center',
  },
  fab: {
    position: 'absolute',
    right: 24,
    width: 56,
    height: 56,
    borderRadius: 28,
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 6,
    elevation: 8,
  },
});
