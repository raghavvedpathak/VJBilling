// app/billing/select-item.tsx — Phase 3 Serialized Item Search, Barcode Scanner & Loose Stock Entry Screen
// Replaces inline ItemSearchSection & LooseStockEntrySection (and scanner modal) in New Sale Invoice
// with a dedicated TwoToneWrapper screen, keeping sale.tsx mounted so draft state is never lost.
// Preserves STEP 7A (max 5 results, 300ms debounce, [PHANTOM] badge), FEAT-LOOSE-STOCK-SALE-1, and FIX-P3-MGINPUT-1.

import React, { useState, useEffect, useCallback, useMemo, useRef, memo } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  ActivityIndicator,
  StyleSheet,
  useWindowDimensions,
} from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-aware-scroll-view';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Haptics from 'expo-haptics';
import {
  Search,
  ScanLine,
  X,
  Sparkles,
  Layers,
  Plus,
  AlertCircle,
  CheckCircle2,
  Package,
} from 'lucide-react-native';

import { TwoToneWrapper } from '@/components/common/TwoToneWrapper';
import { HeaderPill } from '@/components/ui/Glass';
import { FixedGlassBar } from '@/components/ui/FixedGlassBar';
import { inventorySearchService } from '@/services/phase2/inventorySearchService';
import { designRepository } from '@/repositories/phase2/designRepository';
import { looseStockLotRepository } from '@/repositories/phase2/looseStockLotRepository';
import type { Design, ItemSearchResult, LooseStockLot } from '@/types/phase2/phase2.types';
import { appSettingsStore } from '@/store/phase1/appSettingsStore';
import { useFirmStore } from '@/store/phase1/useFirmStore';
import { useItemPickerStore } from '@/store/phase3/itemPickerStore';
import { COLORS, getThemeColors } from '@/constants/theme';

type PickerMode = 'SERIALIZED' | 'LOOSE';

const GOLD_PURITIES = [
  { label: '22K (91.6%)', value: 91.6 },
  { label: '18K (75.0%)', value: 75.0 },
  { label: '24K (99.9%)', value: 99.9 },
  { label: '14K (58.5%)', value: 58.5 },
];

const SILVER_PURITIES = [
  { label: 'Silver 99.9%', value: 99.9 },
  { label: 'Silver 92.5%', value: 92.5 },
  { label: 'Silver 80.0%', value: 80.0 },
];

const INTEGER_REGEX = /^\d+$/;

function getHighlightedSegments(text: string, query: string): { part: string; isMatch: boolean }[] {
  const trimmed = query.trim();
  if (!trimmed) return [{ part: text, isMatch: false }];

  const tokens = trimmed.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [{ part: text, isMatch: false }];

  try {
    const escapedTokens = tokens.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const pattern = new RegExp(`(${escapedTokens.join('|')})`, 'gi');
    const parts = text.split(pattern);
    return parts.map((part) => ({
      part,
      isMatch: tokens.some((t) => t.toLowerCase() === part.toLowerCase()),
    }));
  } catch {
    return [{ part: text, isMatch: false }];
  }
}

const HighlightedText = memo(
  ({ text, query, style }: { text: string | null | undefined; query: string; style: any }) => {
    if (!text) return null;
    const segments = getHighlightedSegments(text, query);

    return (
      <Text style={style}>
        {segments.map((seg, i) =>
          seg.isMatch ? (
            <Text key={`${seg.part}-${i}`} style={[style, s.highlight]}>
              {seg.part}
            </Text>
          ) : (
            <Text key={`${seg.part}-${i}`} style={style}>
              {seg.part}
            </Text>
          )
        )}
      </Text>
    );
  }
);
HighlightedText.displayName = 'HighlightedText';

export default function SelectItemScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const isTablet = width >= 768 || Math.min(width, height) >= 600;

  const { firmId: paramFirmId, mode: paramMode } = useLocalSearchParams<{
    firmId?: string;
    mode?: string;
  }>();
  const { activeFirmId } = useFirmStore();
  const firmId = (typeof paramFirmId === 'string' && paramFirmId) || activeFirmId || '';

  const setPickedItem = useItemPickerStore((st) => st.setPickedItem);
  const clearPickedItem = useItemPickerStore((st) => st.clearPickedItem);

  const activeTheme = appSettingsStore((st: any) => st.theme);
  const isDark = activeTheme === 'dark';
  const rawColors = getThemeColors(activeTheme);
  const colors = {
    ...rawColors,
    surfaceCard: isDark ? 'rgba(30, 41, 59, 0.72)' : '#FFFFFF',
    border: isDark ? 'rgba(255, 255, 255, 0.12)' : '#E2E8F0',
    text: rawColors.vjText,
    textSecondary: isDark ? 'rgba(255, 255, 255, 0.65)' : '#64748B',
    inputBg: isDark ? 'rgba(30, 41, 59, 0.85)' : '#FFFFFF',
  };

  const [activeMode, setActiveMode] = useState<PickerMode>(
    paramMode === 'LOOSE' ? 'LOOSE' : 'SERIALIZED'
  );

  // Serialized search & scanner state
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<ItemSearchResult[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [isSearching, setIsSearching] = useState(false);
  const [scannerVisible, setScannerVisible] = useState(false);
  const [barcodeNotFoundMessage, setBarcodeNotFoundMessage] = useState<string | null>(null);
  const [permission, requestPermission] = useCameraPermissions();

  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const skipNextDebounceRef = useRef(false);
  const scanLockRef = useRef(false);

  // Loose stock entry state
  const [looseDesigns, setLooseDesigns] = useState<Design[]>([]);
  const [selectedDesignId, setSelectedDesignId] = useState<string>('');
  const [selectedPurity, setSelectedPurity] = useState<number>(91.6);
  const [activeLot, setActiveLot] = useState<LooseStockLot | null>(null);
  const [loadingLot, setLoadingLot] = useState(false);
  const [qtySoldText, setQtySoldText] = useState('');
  const [weightGramsText, setWeightGramsText] = useState('');
  const [qtyError, setQtyError] = useState<string | null>(null);
  const [weightError, setWeightError] = useState<string | null>(null);
  const [lotError, setLotError] = useState<string | null>(null);

  useEffect(() => {
    clearPickedItem();
  }, [clearPickedItem]);

  // Strictly routes through Phase 2 inventorySearchService.searchItems()
  const performSearch = useCallback(
    async (searchQuery: string, isBarcode = false) => {
      if (!firmId) return;
      const trimmed = searchQuery.trim();
      if (!isBarcode && trimmed.length < 2) {
        setResults([]);
        setTotalCount(0);
        setBarcodeNotFoundMessage(null);
        return;
      }

      setIsSearching(true);
      setBarcodeNotFoundMessage(null);

      try {
        const found = await inventorySearchService.searchItems(firmId, trimmed);
        setTotalCount(found.length);
        // LOCKED CONTRACT: Maximum 5 results shown. No pagination.
        setResults(found.slice(0, 5));

        if (isBarcode && found.length === 0) {
          setBarcodeNotFoundMessage('Item not found. Check barcode or search by name.');
        }
      } catch {
        setResults([]);
        setTotalCount(0);
        if (isBarcode) {
          setBarcodeNotFoundMessage('Item not found. Check barcode or search by name.');
        }
      } finally {
        setIsSearching(false);
      }
    },
    [firmId]
  );

  // 300ms debounced typeahead (skipped once when triggered directly by barcode scan)
  useEffect(() => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }

    if (skipNextDebounceRef.current) {
      skipNextDebounceRef.current = false;
      return;
    }

    if (query.trim().length >= 2) {
      debounceTimerRef.current = setTimeout(() => {
        void performSearch(query, false);
      }, 300);
    } else {
      setResults([]);
      setTotalCount(0);
      setBarcodeNotFoundMessage(null);
    }

    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, [query, performSearch]);

  const handleBarcodeScanned = async ({ data }: { data: string }) => {
    if (scanLockRef.current) return;
    scanLockRef.current = true;
    setScannerVisible(false);
    setActiveMode('SERIALIZED');
    skipNextDebounceRef.current = true;
    setQuery(data);
    await performSearch(data, true);
  };

  const openScanner = async () => {
    if (!permission?.granted) {
      const res = await requestPermission();
      if (!res.granted) return;
    }
    scanLockRef.current = false;
    setScannerVisible(true);
  };

  const handleSelectSerialized = (item: ItemSearchResult) => {
    try {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    } catch {}
    setPickedItem({ kind: 'SERIALIZED', item });
    router.back();
  };

  const handleClearQuery = () => {
    setQuery('');
    setResults([]);
    setTotalCount(0);
    setBarcodeNotFoundMessage(null);
  };

  // Load loose-stock designs for firm
  useEffect(() => {
    let isMounted = true;
    async function loadDesigns() {
      try {
        const allDesigns = await designRepository.findByFirmId(firmId);
        const loose = allDesigns.filter(
          (d) => d.stockType === 'LOOSE' && (d as any).isActive !== 0
        );
        if (!isMounted) return;
        setLooseDesigns(loose);
        if (loose.length > 0 && !selectedDesignId) {
          setSelectedDesignId(loose[0].id);
          setSelectedPurity(loose[0].metal === 'SILVER' ? 92.5 : 91.6);
        }
      } catch {
        if (isMounted) setLooseDesigns([]);
      }
    }
    if (firmId) {
      void loadDesigns();
    }
    return () => {
      isMounted = false;
    };
  }, [firmId]);

  const selectedDesign = useMemo(
    () => looseDesigns.find((d) => d.id === selectedDesignId) ?? null,
    [looseDesigns, selectedDesignId]
  );

  const purityOptions =
    selectedDesign?.metal === 'SILVER' ? SILVER_PURITIES : GOLD_PURITIES;

  const handleSelectDesign = (design: Design) => {
    setSelectedDesignId(design.id);
    const nextOptions = design.metal === 'SILVER' ? SILVER_PURITIES : GOLD_PURITIES;
    if (!nextOptions.some((p) => p.value === selectedPurity)) {
      setSelectedPurity(nextOptions[0].value);
    }
  };

  const resolveLot = useCallback(async () => {
    if (!firmId || !selectedDesignId || !selectedPurity) {
      setActiveLot(null);
      return;
    }
    setLoadingLot(true);
    setLotError(null);
    try {
      const lot = await looseStockLotRepository.getByDesignAndPurity(
        selectedDesignId,
        selectedPurity,
        firmId
      );
      if (lot && lot.status === 'ACTIVE' && lot.pieceCount > 0) {
        setActiveLot(lot);
        setLotError(null);
      } else {
        setActiveLot(null);
        setLotError('No available loose stock lot for this design & purity.');
      }
    } catch {
      setActiveLot(null);
      setLotError('Failed to resolve loose lot.');
    } finally {
      setLoadingLot(false);
    }
  }, [selectedDesignId, selectedPurity, firmId]);

  useEffect(() => {
    if (activeMode === 'LOOSE') {
      void resolveLot();
    }
  }, [activeMode, resolveLot]);

  const handleAddLoose = () => {
    setQtyError(null);
    setWeightError(null);

    const trimmedQty = qtySoldText.trim();
    const qty = INTEGER_REGEX.test(trimmedQty) ? Number(trimmedQty) : NaN;
    const weightGrams = parseFloat(weightGramsText.trim());
    const weightSoldMg = Number.isFinite(weightGrams) ? Math.round(weightGrams * 1000) : 0;

    let hasError = false;

    if (!activeLot) {
      setLotError('Please select a valid design and purity with available stock.');
      hasError = true;
    }

    if (!Number.isInteger(qty) || qty <= 0) {
      setQtyError('Quantity sold must be a whole number of at least 1 piece.');
      hasError = true;
    } else if (activeLot && qty > activeLot.pieceCount) {
      setQtyError(`Cannot exceed available stock (${activeLot.pieceCount} pcs).`);
      hasError = true;
    }

    if (!Number.isFinite(weightGrams) || weightSoldMg <= 0) {
      setWeightError('Enter a valid weight in grams (> 0.000 g).');
      hasError = true;
    } else if (activeLot) {
      if (weightSoldMg > activeLot.totalWeightMg) {
        setWeightError(
          `Cannot exceed available weight (${(activeLot.totalWeightMg / 1000).toFixed(3)} g).`
        );
        hasError = true;
      } else if (qty === activeLot.pieceCount && weightSoldMg !== activeLot.totalWeightMg) {
        setWeightError(
          `Selling all ${activeLot.pieceCount} pcs must sell the full remaining weight (${(
            activeLot.totalWeightMg / 1000
          ).toFixed(3)} g).`
        );
        hasError = true;
      } else if (qty < activeLot.pieceCount && weightSoldMg >= activeLot.totalWeightMg) {
        setWeightError('Remaining pieces cannot have zero weight.');
        hasError = true;
      }
    }

    if (hasError || !activeLot) return;

    try {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch {}

    setPickedItem({
      kind: 'LOOSE',
      payload: {
        looseLotId: activeLot.id,
        designId: activeLot.designId,
        designName: selectedDesign?.name || 'Loose Jewellery Item',
        purityPercent: activeLot.purityPercent,
        qtySold: qty,
        weightSoldMg,
        metal: activeLot.metal,
        hsnCode: activeLot.hsnCode || selectedDesign?.defaultHsn || '7113',
      },
    });
    router.back();
  };

  if (scannerVisible) {
    return (
      <View style={s.scannerContainer}>
        <View style={[s.scannerHeader, { paddingTop: Math.max(insets.top + 12, 40) }]}>
          <Text style={s.scannerTitle}>Scan Item Barcode</Text>
          <TouchableOpacity
            onPress={() => setScannerVisible(false)}
            style={s.scannerCloseBtn}
          >
            <X size={24} color="#FFF" />
          </TouchableOpacity>
        </View>
        <CameraView
          style={StyleSheet.absoluteFill}
          facing="back"
          barcodeScannerSettings={{
            barcodeTypes: ['qr', 'code128', 'code39', 'ean13', 'upc_a'],
          }}
          onBarcodeScanned={handleBarcodeScanned}
        />
        <View style={s.overlayCenter} pointerEvents="none">
          <View style={s.scanTargetBox} />
          <Text style={s.scanGuideText}>Align barcode within square</Text>
        </View>
      </View>
    );
  }

  const headerPills = (
    <HeaderPill
      label={activeMode === 'SERIALIZED' ? 'Serialized / Barcode' : 'Loose Stock'}
      icon={
        activeMode === 'SERIALIZED' ? (
          <Sparkles size={12} color={COLORS.bullionGold} />
        ) : (
          <Layers size={12} color="#F59E0B" />
        )
      }
      variant="warning"
    />
  );

  return (
    <TwoToneWrapper
      title="Add Invoice Item"
      showBack
      headerContent={headerPills}
    >
      <View
        style={[
          s.screenContainer,
          isTablet && { maxWidth: 740, alignSelf: 'center', width: '100%' },
        ]}
      >
        {/* Mode Switcher */}
        <View
          style={[
            s.modeSwitcher,
            {
              backgroundColor: isDark ? 'rgba(30, 41, 59, 0.7)' : '#F1F5F9',
              borderColor: colors.border,
            },
          ]}
        >
          <TouchableOpacity
            style={[
              s.modeTab,
              activeMode === 'SERIALIZED' && { backgroundColor: COLORS.bullionGold },
            ]}
            onPress={() => setActiveMode('SERIALIZED')}
          >
            <Package
              size={15}
              color={activeMode === 'SERIALIZED' ? '#FFFFFF' : colors.textSecondary}
            />
            <Text
              style={[
                s.modeTabText,
                { color: activeMode === 'SERIALIZED' ? '#FFFFFF' : colors.textSecondary },
              ]}
            >
              Serialized / Scan
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              s.modeTab,
              activeMode === 'LOOSE' && { backgroundColor: '#D97706' },
            ]}
            onPress={() => setActiveMode('LOOSE')}
          >
            <Layers
              size={15}
              color={activeMode === 'LOOSE' ? '#FFFFFF' : colors.textSecondary}
            />
            <Text
              style={[
                s.modeTabText,
                { color: activeMode === 'LOOSE' ? '#FFFFFF' : colors.textSecondary },
              ]}
            >
              Loose Stock
            </Text>
          </TouchableOpacity>
        </View>

        {activeMode === 'SERIALIZED' ? (
          <View style={s.bodyContainer}>
            <Text style={[s.sectionLabel, { color: colors.textSecondary }]}>
              SEARCH BY NAME, SKU, HUID OR BARCODE
            </Text>

            <View style={s.inputRow}>
              <View
                style={[
                  s.searchBox,
                  { backgroundColor: colors.inputBg, borderColor: colors.border },
                ]}
              >
                <Search size={18} color={colors.textSecondary} style={s.searchIcon} />
                <TextInput
                  style={[s.input, { color: colors.text }]}
                  placeholder="Search by Item Name, SKU, or HUID (min 2 chars)..."
                  placeholderTextColor={colors.textSecondary}
                  value={query}
                  onChangeText={setQuery}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
                {isSearching && (
                  <ActivityIndicator
                    size="small"
                    color={COLORS.bullionGold}
                    style={s.actionIcon}
                  />
                )}
                {query.length > 0 && !isSearching && (
                  <TouchableOpacity onPress={handleClearQuery} style={s.actionIcon}>
                    <X size={16} color={colors.textSecondary} />
                  </TouchableOpacity>
                )}
              </View>

              <TouchableOpacity
                style={[
                  s.scanButton,
                  { backgroundColor: colors.surfaceCard, borderColor: colors.border },
                ]}
                onPress={openScanner}
                activeOpacity={0.7}
              >
                <ScanLine size={20} color={colors.text} />
              </TouchableOpacity>
            </View>

            {barcodeNotFoundMessage && (
              <Text style={s.inlineWarning}>{barcodeNotFoundMessage}</Text>
            )}

            <ScrollView
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              contentContainerStyle={{ paddingBottom: Math.max(insets.bottom + 28, 48) }}
            >
              {results.length > 0 ? (
                <View
                  style={[
                    s.resultsCard,
                    { backgroundColor: colors.surfaceCard, borderColor: colors.border },
                  ]}
                >
                  {results.map((item) => {
                    const availableWeightGrams = (
                      (item.netWeightMg ?? item.grossWeightMg ?? 0) / 1000
                    ).toFixed(3);
                    const isPhantom = item.status === 'PHANTOM_AVAILABLE';
                    const displayIdentifier = item.huid || item.sku;

                    return (
                      <TouchableOpacity
                        key={item.itemId}
                        style={[s.resultRow, { borderBottomColor: colors.border }]}
                        onPress={() => handleSelectSerialized(item)}
                        activeOpacity={0.7}
                      >
                        <View style={s.rowMain}>
                          <View style={s.nameRow}>
                            <Sparkles
                              size={14}
                              color={COLORS.bullionGold}
                              style={{ marginRight: 4 }}
                            />
                            <HighlightedText
                              text={item.designName || 'Jewellery Item'}
                              query={query}
                              style={[s.itemName, { color: colors.text }]}
                            />
                            {isPhantom && (
                              <View style={s.phantomBadge}>
                                <Text style={s.phantomText}>[PHANTOM]</Text>
                              </View>
                            )}
                          </View>

                          <View style={s.subRow}>
                            <Text style={[s.subTextLabel, { color: colors.textSecondary }]}>
                              ID:{' '}
                            </Text>
                            <HighlightedText
                              text={displayIdentifier}
                              query={query}
                              style={[s.subTextValue, { color: colors.textSecondary }]}
                            />
                          </View>
                        </View>

                        <View style={s.weightContainer}>
                          <Text style={[s.weightValue, { color: colors.text }]}>
                            {availableWeightGrams} g
                          </Text>
                          <Text style={[s.weightSub, { color: colors.textSecondary }]}>
                            available
                          </Text>
                        </View>
                      </TouchableOpacity>
                    );
                  })}

                  {totalCount > 5 && (
                    <View style={s.refinePrompt}>
                      <Text style={s.refineText}>
                        Showing 5 of {totalCount} items. Type more to refine.
                      </Text>
                    </View>
                  )}
                </View>
              ) : (
                <View style={s.emptyGuideBox}>
                  <View
                    style={[
                      s.emptyGuideIcon,
                      {
                        backgroundColor: isDark
                          ? 'rgba(217, 119, 6, 0.14)'
                          : 'rgba(245, 158, 11, 0.12)',
                      },
                    ]}
                  >
                    <Search size={24} color={COLORS.bullionGold} />
                  </View>
                  <Text style={[s.emptyGuideTitle, { color: colors.text }]}>
                    {query.trim().length >= 2 && !isSearching
                      ? 'No matching available items found'
                      : 'Search Stock or Scan Barcode'}
                  </Text>
                  <Text style={[s.emptyGuideSub, { color: colors.textSecondary }]}>
                    Enter at least 2 characters (Design Name, SKU, or HUID) or tap the barcode
                    scanner button above.
                  </Text>
                </View>
              )}
            </ScrollView>
          </View>
        ) : (
          <>
            <KeyboardAwareScrollView
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              enableOnAndroid={true}
              enableAutomaticScroll={true}
              extraScrollHeight={120}
              extraHeight={140}
              contentContainerStyle={{
                paddingTop: 6,
                paddingBottom: Math.max(insets.bottom + 140, 160),
              }}
            >
              <View
                style={[
                  s.looseCard,
                  {
                    backgroundColor: isDark ? 'rgba(120, 53, 15, 0.18)' : '#FFFBEB',
                    borderColor: isDark ? 'rgba(217, 119, 6, 0.35)' : '#FDE68A',
                  },
                ]}
              >
                <Text
                  style={[
                    s.looseSubtext,
                    { color: isDark ? 'rgba(255,255,255,0.75)' : '#92400E' },
                  ]}
                >
                  For non-barcoded bulk stock (e.g. nose pins, beads, loose findings). Select design,
                  purity, pieces, and scale-weighed weight.
                </Text>

                <Text
                  style={[
                    s.fieldLabel,
                    { color: isDark ? colors.text : '#78350F' },
                  ]}
                >
                  Select Loose Design
                </Text>
                {looseDesigns.length === 0 ? (
                  <Text style={s.inlineWarning}>No loose-stock designs configured.</Text>
                ) : (
                  <View style={s.chipsRow}>
                    {looseDesigns.map((d) => (
                      <TouchableOpacity
                        key={d.id}
                        style={[
                          s.chip,
                          {
                            backgroundColor:
                              selectedDesignId === d.id
                                ? '#D97706'
                                : isDark
                                  ? 'rgba(30, 41, 59, 0.85)'
                                  : '#FFFFFF',
                            borderColor:
                              selectedDesignId === d.id ? '#B45309' : colors.border,
                          },
                        ]}
                        onPress={() => handleSelectDesign(d)}
                      >
                        <Text
                          style={[
                            s.chipText,
                            {
                              color:
                                selectedDesignId === d.id ? '#FFFFFF' : colors.textSecondary,
                            },
                            selectedDesignId === d.id && { fontWeight: '700' },
                          ]}
                        >
                          {d.name}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                )}

                <Text
                  style={[
                    s.fieldLabel,
                    { color: isDark ? colors.text : '#78350F' },
                  ]}
                >
                  Purity
                </Text>
                <View style={s.chipsRow}>
                  {purityOptions.map((p) => (
                    <TouchableOpacity
                      key={p.value}
                      style={[
                        s.chip,
                        {
                          backgroundColor:
                            selectedPurity === p.value
                              ? '#D97706'
                              : isDark
                                ? 'rgba(30, 41, 59, 0.85)'
                                : '#FFFFFF',
                          borderColor:
                            selectedPurity === p.value ? '#B45309' : colors.border,
                        },
                      ]}
                      onPress={() => setSelectedPurity(p.value)}
                    >
                      <Text
                        style={[
                          s.chipText,
                          {
                            color:
                              selectedPurity === p.value ? '#FFFFFF' : colors.textSecondary,
                          },
                          selectedPurity === p.value && { fontWeight: '700' },
                        ]}
                      >
                        {p.label}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>

                {loadingLot ? (
                  <ActivityIndicator size="small" color="#D97706" style={{ marginVertical: 10 }} />
                ) : activeLot ? (
                  <View style={s.stockBanner}>
                    <CheckCircle2 size={16} color="#16A34A" style={{ marginRight: 6 }} />
                    <Text style={s.stockBannerText}>
                      In Stock: <Text style={{ fontWeight: '800' }}>{activeLot.pieceCount} pcs</Text>{' '}
                      |{' '}
                      <Text style={{ fontWeight: '800' }}>
                        {(activeLot.totalWeightMg / 1000).toFixed(3)} g
                      </Text>
                    </Text>
                  </View>
                ) : lotError ? (
                  <View style={s.errorBanner}>
                    <AlertCircle size={16} color="#DC2626" style={{ marginRight: 6 }} />
                    <Text style={s.errorBannerText}>{lotError}</Text>
                  </View>
                ) : null}

                <View style={s.inputsRow}>
                  <View style={s.inputCol}>
                    <Text
                      style={[
                        s.fieldLabel,
                        { color: isDark ? colors.text : '#78350F' },
                      ]}
                    >
                      Qty Sold (Pcs)
                    </Text>
                    <TextInput
                      style={[
                        s.looseInput,
                        {
                          backgroundColor: colors.inputBg,
                          borderColor: qtyError ? '#DC2626' : colors.border,
                          color: colors.text,
                        },
                      ]}
                      placeholder="e.g. 5"
                      placeholderTextColor={colors.textSecondary}
                      keyboardType="number-pad"
                      value={qtySoldText}
                      onChangeText={(t) => {
                        setQtySoldText(t);
                        setQtyError(null);
                      }}
                      editable={!!activeLot}
                    />
                    {qtyError && <Text style={s.inlineWarning}>{qtyError}</Text>}
                  </View>

                  <View style={s.inputCol}>
                    <Text
                      style={[
                        s.fieldLabel,
                        { color: isDark ? colors.text : '#78350F' },
                      ]}
                    >
                      Scale Weighed (Grams)
                    </Text>
                    <TextInput
                      style={[
                        s.looseInput,
                        {
                          backgroundColor: colors.inputBg,
                          borderColor: weightError ? '#DC2626' : colors.border,
                          color: colors.text,
                        },
                      ]}
                      placeholder="e.g. 1.250"
                      placeholderTextColor={colors.textSecondary}
                      keyboardType="decimal-pad"
                      value={weightGramsText}
                      onChangeText={(t) => {
                        setWeightGramsText(t);
                        setWeightError(null);
                      }}
                      editable={!!activeLot}
                    />
                    {weightError && <Text style={s.inlineWarning}>{weightError}</Text>}
                  </View>
                </View>
              </View>
            </KeyboardAwareScrollView>

            <FixedGlassBar>
              <TouchableOpacity
                style={[
                  s.addButton,
                  !activeLot && s.addButtonDisabled,
                ]}
                onPress={handleAddLoose}
                disabled={!activeLot}
                activeOpacity={0.75}
              >
                <Plus size={16} color="#FFFFFF" style={{ marginRight: 6 }} />
                <Text style={s.addButtonText}>Add Loose Stock Item</Text>
              </TouchableOpacity>
            </FixedGlassBar>
          </>
        )}
      </View>
    </TwoToneWrapper>
  );
}

const s = StyleSheet.create({
  screenContainer: {
    flex: 1,
  },
  modeSwitcher: {
    flexDirection: 'row',
    borderRadius: 12,
    borderWidth: 1,
    padding: 4,
    gap: 6,
    marginBottom: 14,
  },
  modeTab: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 38,
    borderRadius: 9,
  },
  modeTabText: {
    fontSize: 13,
    fontWeight: '700',
  },
  bodyContainer: {
    flex: 1,
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.8,
    marginBottom: 8,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  searchBox: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1.5,
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 48,
  },
  searchIcon: {
    marginRight: 8,
  },
  input: {
    flex: 1,
    fontSize: 14,
    fontWeight: '500',
  },
  actionIcon: {
    padding: 4,
    marginLeft: 4,
  },
  scanButton: {
    width: 48,
    height: 48,
    borderWidth: 1.5,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
  },
  inlineWarning: {
    color: '#DC2626',
    fontSize: 12,
    fontWeight: '600',
    marginTop: 6,
    marginLeft: 4,
  },
  resultsCard: {
    marginTop: 12,
    borderWidth: 1.5,
    borderRadius: 12,
    overflow: 'hidden',
  },
  resultRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderBottomWidth: 1,
  },
  rowMain: {
    flex: 1,
    paddingRight: 10,
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    marginBottom: 3,
  },
  itemName: {
    fontSize: 14,
    fontWeight: '700',
  },
  phantomBadge: {
    backgroundColor: '#F59E0B',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    marginLeft: 6,
    alignSelf: 'center',
  },
  phantomText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#FFFFFF',
    letterSpacing: 0.5,
  },
  subRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  subTextLabel: {
    fontSize: 12,
    fontWeight: '500',
  },
  subTextValue: {
    fontSize: 12,
    fontWeight: '600',
  },
  weightContainer: {
    alignItems: 'flex-end',
    minWidth: 80,
  },
  weightValue: {
    fontSize: 14,
    fontWeight: '800',
  },
  weightSub: {
    fontSize: 10,
    fontWeight: '600',
    textTransform: 'uppercase',
  },
  highlight: {
    backgroundColor: '#FEF08A',
    color: '#854D0E',
    fontWeight: '900',
  },
  refinePrompt: {
    backgroundColor: '#F8FAFC',
    paddingVertical: 8,
    paddingHorizontal: 12,
    alignItems: 'center',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
  refineText: {
    fontSize: 11,
    color: '#64748B',
    fontWeight: '600',
  },
  emptyGuideBox: {
    alignItems: 'center',
    paddingVertical: 42,
    paddingHorizontal: 24,
  },
  emptyGuideIcon: {
    width: 54,
    height: 54,
    borderRadius: 27,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  emptyGuideTitle: {
    fontSize: 15,
    fontWeight: '700',
    textAlign: 'center',
  },
  emptyGuideSub: {
    fontSize: 12.5,
    fontWeight: '500',
    textAlign: 'center',
    marginTop: 6,
    lineHeight: 18,
  },
  scannerContainer: {
    flex: 1,
    backgroundColor: '#000',
  },
  scannerHeader: {
    position: 'absolute',
    top: 0,
    left: 20,
    right: 20,
    zIndex: 10,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  scannerTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#FFF',
  },
  scannerCloseBtn: {
    backgroundColor: 'rgba(0,0,0,0.6)',
    padding: 8,
    borderRadius: 20,
  },
  overlayCenter: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  scanTargetBox: {
    width: 240,
    height: 240,
    borderWidth: 2,
    borderColor: '#FACC15',
    borderRadius: 16,
    backgroundColor: 'transparent',
  },
  scanGuideText: {
    marginTop: 16,
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
    backgroundColor: 'rgba(0,0,0,0.7)',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
  },
  looseCard: {
    borderWidth: 1.5,
    borderRadius: 14,
    padding: 14,
  },
  looseSubtext: {
    fontSize: 12,
    marginBottom: 10,
    lineHeight: 17,
  },
  fieldLabel: {
    fontSize: 11.5,
    fontWeight: '700',
    marginBottom: 6,
    marginTop: 8,
  },
  chipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 6,
  },
  chip: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  chipText: {
    fontSize: 12,
    fontWeight: '600',
  },
  stockBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#DCFCE7',
    borderWidth: 1,
    borderColor: '#BBF7D0',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginVertical: 8,
  },
  stockBannerText: {
    fontSize: 12,
    color: '#15803D',
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FEE2E2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginVertical: 8,
  },
  errorBannerText: {
    fontSize: 12,
    color: '#DC2626',
    fontWeight: '600',
  },
  inputsRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 6,
  },
  inputCol: {
    flex: 1,
  },
  looseInput: {
    borderWidth: 1.5,
    borderRadius: 10,
    paddingHorizontal: 12,
    height: 44,
    fontSize: 14,
    fontWeight: '600',
  },
  addButton: {
    backgroundColor: '#D97706',
    borderRadius: 12,
    height: 46,
    width: '100%',
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
  },
  addButtonDisabled: {
    backgroundColor: '#94A3B8',
    opacity: 0.6,
  },
  addButtonText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
    letterSpacing: 0.4,
  },
});
