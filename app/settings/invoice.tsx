// app/settings/invoice.tsx — Phase 3 Invoice & Print Settings Screen (v5.80)
// STEP 4: FIX-INVOICE-PRINT-1 (A4/A5, Portrait/Landscape, T&C toggle + empty-text guard)
// & FIX-NUMBERING-PREFIX-1 (all 8 docTypes with 1–4 char editable prefixes via setDocPrefix()).

import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  Switch,
  Alert,
  ActivityIndicator,
  StyleSheet,
} from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-aware-scroll-view';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { TwoToneWrapper } from '@/components/common/TwoToneWrapper';
import { GlassCard, HeaderPill } from '@/components/ui/Glass';
import { useFirmStore } from '@/store/phase1/useFirmStore';
import { appSettingsStore } from '@/store/phase1/appSettingsStore';
import { getThemeColors } from '@/constants/theme';
import { getUserFriendlyErrorMessage } from '@/constants/errorMessageMap';
import { invoicePrintSettingsService } from '@/services/phase3/invoicePrintSettingsService';
import { invoiceNumberService } from '@/services/phase3/invoiceNumberService';
import { fyService } from '@/services/phase1/fyService';
import { PaperSize, PageOrientation, DocType } from '@/types/phase3/phase3.types';
import {
  FileText,
  Printer,
  Sliders,
  CheckCircle2,
  AlertTriangle,
  FileSpreadsheet,
  ArrowLeft,
} from 'lucide-react-native';

const CANVAS_HINTS: Record<string, string> = {
  A5_LANDSCAPE: 'A5 Landscape — 210mm × 148mm (Default Jeweller Book Layout)',
  A5_PORTRAIT: 'A5 Portrait — 148mm × 210mm (Narrow Receipt Layout)',
  A4_PORTRAIT: 'A4 Portrait — 210mm × 297mm (Standard Full Page Layout)',
  A4_LANDSCAPE: 'A4 Landscape — 297mm × 210mm (Wide Multi-Item Table Layout)',
};

const DOC_TYPES: readonly DocType[] = [
  'SALE',
  'PURCHASE',
  'REC',
  'CN',
  'DN',
  'EST',
  'BKG',
  'RFV',
];

const DEFAULT_PREFIXES: Record<DocType, string> = {
  SALE: 'SALE',
  PURCHASE: 'PUR',
  REC: 'REC',
  CN: 'CN',
  DN: 'DN',
  EST: 'EST',
  BKG: 'BKG',
  RFV: 'RFV',
};

export default function InvoiceSettingsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { activeFirmId } = useFirmStore();
  const activeTheme = appSettingsStore((s: any) => s.theme);
  const rawColors = getThemeColors(activeTheme);

  const colors = {
    surface: '#FFFFFF',
    text: rawColors.vjText,
    textSecondary: '#64748B',
    background: rawColors.vjBg,
    primary: rawColors.vjAccent,
    border: rawColors.border,
  };

  const [paperSize, setPaperSize] = useState<PaperSize>('A5');
  const [orientation, setOrientation] = useState<PageOrientation>('LANDSCAPE');
  const [showTerms, setShowTerms] = useState(false);
  const [termsText, setTermsText] = useState('');
  const [showEmptyWarning, setShowEmptyWarning] = useState(false);

  // Prefix Management (all 8 Phase 3 v5.80 DocTypes)
  const [activeFyId, setActiveFyId] = useState<string>('');
  const [fyCodeLabel, setFyCodeLabel] = useState<string>('25-26');
  const [savedPrefixes, setSavedPrefixes] = useState<Record<DocType, string>>({
    ...DEFAULT_PREFIXES,
  });
  const [draftPrefixes, setDraftPrefixes] = useState<Record<DocType, string>>({
    ...DEFAULT_PREFIXES,
  });
  const [savingPrefixType, setSavingPrefixType] = useState<DocType | null>(null);

  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const loadSettings = useCallback(async () => {
    if (!activeFirmId) return;
    setIsLoading(true);
    try {
      const settings = await invoicePrintSettingsService.getPrintSettings(activeFirmId);
      setPaperSize(settings.paperSize || 'A5');
      setOrientation(settings.orientation || 'LANDSCAPE');
      setShowTerms(Boolean(settings.showTermsAndConditions));
      setTermsText(settings.termsAndConditionsText || '');

      const fy = await fyService.getActiveFY(activeFirmId);
      const nextPrefixes: Record<DocType, string> = { ...DEFAULT_PREFIXES };
      if (fy) {
        setActiveFyId(fy.id);
        setFyCodeLabel(invoiceNumberService.fyShortCode(fy.id));
        const configs = invoiceNumberService.getConfigs(activeFirmId, fy.id);
        for (const c of configs) {
          nextPrefixes[c.docType] = c.prefix;
        }
      }
      setSavedPrefixes(nextPrefixes);
      setDraftPrefixes(nextPrefixes);
    } catch (err) {
      console.warn('[InvoiceSettings] Failed to load settings:', err);
    } finally {
      setIsLoading(false);
    }
  }, [activeFirmId]);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const handleTermsToggle = (val: boolean) => {
    try {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    } catch {}

    if (val && termsText.trim().length === 0) {
      setShowEmptyWarning(true);
      setShowTerms(false);
      return;
    }

    setShowEmptyWarning(false);
    setShowTerms(val);
  };

  const handleTermsTextChange = (text: string) => {
    setTermsText(text);
    if (text.trim().length > 0 && showEmptyWarning) {
      setShowEmptyWarning(false);
    }
    if (text.trim().length === 0 && showTerms) {
      setShowTerms(false);
    }
  };

  const handleSavePrintSettings = async () => {
    if (!activeFirmId) return;

    if (showTerms && termsText.trim().length === 0) {
      setShowEmptyWarning(true);
      setShowTerms(false);
      return;
    }

    setIsSaving(true);
    try {
      await invoicePrintSettingsService.savePrintSettings(
        {
          paperSize,
          orientation,
          showTermsAndConditions: showTerms,
          termsAndConditionsText: termsText,
        },
        activeFirmId
      );

      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      Alert.alert('Saved', 'Invoice print settings updated successfully.');
    } catch (err) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      Alert.alert('Save Failed', getUserFriendlyErrorMessage(err));
    } finally {
      setIsSaving(false);
    }
  };

  const handleSavePrefix = async (docType: DocType) => {
    if (!activeFirmId) return;
    const candidate = draftPrefixes[docType].trim().toUpperCase();
    if (candidate === savedPrefixes[docType]) return;

    setSavingPrefixType(docType);
    try {
      const updated = await invoiceNumberService.setDocPrefix(
        activeFirmId,
        docType,
        candidate,
        activeFyId || undefined
      );
      setSavedPrefixes((prev) => ({ ...prev, [docType]: updated.prefix }));
      setDraftPrefixes((prev) => ({ ...prev, [docType]: updated.prefix }));
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      Alert.alert('Prefix Updated', `${docType} prefix updated to ${updated.prefix}.`);
    } catch (err) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      setDraftPrefixes((prev) => ({ ...prev, [docType]: savedPrefixes[docType] }));
      Alert.alert('Cannot Update Prefix', getUserFriendlyErrorMessage(err));
    } finally {
      setSavingPrefixType(null);
    }
  };

  const canvasHint = CANVAS_HINTS[`${paperSize}_${orientation}`] || 'Custom Layout';
  const charCount = termsText.length;

  return (
    <TwoToneWrapper>
      <KeyboardAwareScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingTop: insets.top + 16, paddingBottom: insets.bottom + 40 },
        ]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        enableOnAndroid={true}
        enableAutomaticScroll={true}
        extraScrollHeight={120}
        extraHeight={140}
      >
          {/* Header */}
          <View style={styles.headerRow}>
            <TouchableOpacity
              onPress={() => router.back()}
              style={[styles.backBtn, { borderColor: colors.border }]}
            >
              <ArrowLeft size={20} color={colors.text} />
            </TouchableOpacity>
            <View style={{ flex: 1, marginLeft: 12 }}>
              <HeaderPill
                label="PRINT & INVOICE"
                icon={<Printer size={12} color={colors.primary} />}
              />
              <Text style={[styles.screenTitle, { color: colors.text }]}>Invoice Settings</Text>
            </View>
          </View>

          {isLoading ? (
            <View style={styles.loadingBox}>
              <ActivityIndicator size="large" color={colors.primary} />
            </View>
          ) : (
            <>
              {/* SECTION: Canvas & Paper Size */}
              <GlassCard style={styles.sectionCard}>
                <View style={styles.sectionHeader}>
                  <Printer size={20} color={colors.primary} style={{ marginRight: 8 }} />
                  <Text style={[styles.sectionTitle, { color: colors.text }]}>
                    Paper Size &amp; Orientation
                  </Text>
                </View>

                <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>Paper Size</Text>
                <View style={[styles.segmentedRow, { borderColor: colors.border }]}>
                  <TouchableOpacity
                    onPress={() => setPaperSize('A5')}
                    style={[
                      styles.segmentBtn,
                      paperSize === 'A5' && { backgroundColor: colors.primary },
                    ]}
                  >
                    <Text
                      style={[
                        styles.segmentText,
                        { color: paperSize === 'A5' ? '#FFFFFF' : colors.text },
                      ]}
                    >
                      A5 (Default)
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => setPaperSize('A4')}
                    style={[
                      styles.segmentBtn,
                      paperSize === 'A4' && { backgroundColor: colors.primary },
                    ]}
                  >
                    <Text
                      style={[
                        styles.segmentText,
                        { color: paperSize === 'A4' ? '#FFFFFF' : colors.text },
                      ]}
                    >
                      A4 (Standard)
                    </Text>
                  </TouchableOpacity>
                </View>

                <Text style={[styles.inputLabel, { color: colors.textSecondary, marginTop: 14 }]}>
                  Orientation
                </Text>
                <View style={[styles.segmentedRow, { borderColor: colors.border }]}>
                  <TouchableOpacity
                    onPress={() => setOrientation('LANDSCAPE')}
                    style={[
                      styles.segmentBtn,
                      orientation === 'LANDSCAPE' && { backgroundColor: colors.primary },
                    ]}
                  >
                    <Text
                      style={[
                        styles.segmentText,
                        { color: orientation === 'LANDSCAPE' ? '#FFFFFF' : colors.text },
                      ]}
                    >
                      Landscape
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => setOrientation('PORTRAIT')}
                    style={[
                      styles.segmentBtn,
                      orientation === 'PORTRAIT' && { backgroundColor: colors.primary },
                    ]}
                  >
                    <Text
                      style={[
                        styles.segmentText,
                        { color: orientation === 'PORTRAIT' ? '#FFFFFF' : colors.text },
                      ]}
                    >
                      Portrait
                    </Text>
                  </TouchableOpacity>
                </View>

                <View style={[styles.hintBox, { backgroundColor: `${colors.primary}10` }]}>
                  <FileSpreadsheet size={16} color={colors.primary} style={{ marginRight: 8 }} />
                  <Text style={[styles.hintText, { color: colors.text }]}>{canvasHint}</Text>
                </View>
              </GlassCard>

              {/* SECTION: Terms & Conditions */}
              <GlassCard style={styles.sectionCard}>
                <View style={styles.sectionHeader}>
                  <FileText size={20} color={colors.primary} style={{ marginRight: 8 }} />
                  <Text style={[styles.sectionTitle, { color: colors.text }]}>
                    Terms &amp; Conditions
                  </Text>
                </View>

                <View style={styles.toggleRow}>
                  <View style={{ flex: 1, paddingRight: 12 }}>
                    <Text style={[styles.toggleTitle, { color: colors.text }]}>
                      Print Terms &amp; Conditions on invoice
                    </Text>
                    <Text style={[styles.toggleSubtitle, { color: colors.textSecondary }]}>
                      Appears in Section 12 after the signature row
                    </Text>
                  </View>
                  <Switch
                    value={showTerms}
                    onValueChange={handleTermsToggle}
                    trackColor={{ false: '#D1D5DB', true: colors.primary }}
                    thumbColor="#FFFFFF"
                  />
                </View>

                {showEmptyWarning && (
                  <View style={styles.warningBox}>
                    <AlertTriangle size={16} color="#DC2626" style={{ marginRight: 8 }} />
                    <Text style={styles.warningText}>
                      Please enter your Terms and Conditions text before enabling this option.
                    </Text>
                  </View>
                )}

                <Text style={[styles.inputLabel, { color: colors.textSecondary, marginTop: 14 }]}>
                  Custom Terms Text
                </Text>
                <View
                  style={[
                    styles.textAreaContainer,
                    { backgroundColor: colors.background, borderColor: colors.border },
                  ]}
                >
                  <TextInput
                    style={[styles.textArea, { color: colors.text }]}
                    placeholder="Enter your terms and conditions here..."
                    placeholderTextColor={colors.textSecondary}
                    multiline
                    value={termsText}
                    onChangeText={handleTermsTextChange}
                  />
                </View>
                <Text
                  style={[
                    styles.counterText,
                    { color: charCount > 500 ? '#DC2626' : colors.textSecondary },
                  ]}
                >
                  {charCount} / 500 characters (recommended for A5)
                </Text>
              </GlassCard>

              <TouchableOpacity
                onPress={handleSavePrintSettings}
                disabled={isSaving}
                style={[
                  styles.saveBtn,
                  { backgroundColor: colors.primary },
                  isSaving && { opacity: 0.6 },
                ]}
              >
                {isSaving ? (
                  <ActivityIndicator color="#FFFFFF" size="small" />
                ) : (
                  <>
                    <CheckCircle2 size={18} color="#FFFFFF" style={{ marginRight: 8 }} />
                    <Text style={styles.saveBtnText}>Save Print Settings</Text>
                  </>
                )}
              </TouchableOpacity>

              {/* SECTION: Document Prefixes (All 8 DocTypes — FIX-NUMBERING-PREFIX-1) */}
              <GlassCard style={[styles.sectionCard, { marginTop: 16 }]}>
                <View style={styles.sectionHeader}>
                  <Sliders size={20} color={colors.primary} style={{ marginRight: 8 }} />
                  <Text style={[styles.sectionTitle, { color: colors.text }]}>
                    Document Number Prefixes
                  </Text>
                </View>
                <Text style={[styles.prefixInfo, { color: colors.textSecondary }]}>
                  Format: [PREFIX]/[FY]/[SEQUENCE] (max 16 chars per GST Rule 46). Prefixes must be
                  1–4 letters/digits and lock automatically once the first document of that type is
                  created.
                </Text>

                <View style={styles.prefixTable}>
                  <View style={[styles.prefixRow, { borderBottomColor: colors.border }]}>
                    <Text style={[styles.prefixColType, { color: colors.textSecondary }]}>
                      Type
                    </Text>
                    <Text style={[styles.prefixColPrefix, { color: colors.textSecondary }]}>
                      Prefix
                    </Text>
                    <Text style={[styles.prefixColExample, { color: colors.textSecondary }]}>
                      Preview
                    </Text>
                    <Text style={[styles.prefixColAction, { color: colors.textSecondary }]}>
                      Save
                    </Text>
                  </View>

                  {DOC_TYPES.map((dt, idx) => {
                    const draft = draftPrefixes[dt];
                    const isDirty = draft.trim().toUpperCase() !== savedPrefixes[dt];
                    const isUpdating = savingPrefixType === dt;
                    return (
                      <View
                        key={dt}
                        style={[
                          styles.prefixRow,
                          idx < DOC_TYPES.length - 1 && { borderBottomColor: colors.border },
                          idx === DOC_TYPES.length - 1 && { borderBottomWidth: 0 },
                        ]}
                      >
                        <Text style={[styles.prefixColType, { color: colors.text, fontWeight: '700' }]}>
                          {dt}
                        </Text>
                        <View style={styles.prefixColPrefix}>
                          <TextInput
                            value={draft}
                            onChangeText={(t) =>
                              setDraftPrefixes((prev) => ({
                                ...prev,
                                [dt]: t.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4),
                              }))
                            }
                            maxLength={4}
                            autoCapitalize="characters"
                            style={[
                              styles.prefixInput,
                              {
                                color: colors.primary,
                                borderColor: isDirty ? colors.primary : colors.border,
                                backgroundColor: colors.background,
                              },
                            ]}
                          />
                        </View>
                        <Text
                          style={[styles.prefixColExample, { color: colors.text }]}
                          numberOfLines={1}
                        >
                          {(draft || DEFAULT_PREFIXES[dt])}/{fyCodeLabel}/0001
                        </Text>
                        <TouchableOpacity
                          onPress={() => handleSavePrefix(dt)}
                          disabled={!isDirty || isUpdating}
                          style={[
                            styles.prefixSaveBtn,
                            {
                              backgroundColor: isDirty ? colors.primary : `${colors.border}`,
                              opacity: isDirty ? 1 : 0.45,
                            },
                          ]}
                        >
                          {isUpdating ? (
                            <ActivityIndicator size="small" color="#FFFFFF" />
                          ) : (
                            <Text style={styles.prefixSaveText}>Set</Text>
                          )}
                        </TouchableOpacity>
                      </View>
                    );
                  })}
                </View>
              </GlassCard>
            </>
          )}
      </KeyboardAwareScrollView>
    </TwoToneWrapper>
  );
}

const styles = StyleSheet.create({
  scrollContent: {
    paddingHorizontal: 16,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 16,
  },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.6)',
  },
  screenTitle: {
    fontSize: 22,
    fontWeight: '800',
    letterSpacing: -0.5,
    marginTop: 2,
  },
  loadingBox: {
    height: 300,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionCard: {
    padding: 16,
    borderRadius: 16,
    marginBottom: 14,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 12,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  inputLabel: {
    fontSize: 13,
    fontWeight: '600',
    marginBottom: 6,
  },
  segmentedRow: {
    flexDirection: 'row',
    borderWidth: 1,
    borderRadius: 10,
    overflow: 'hidden',
  },
  segmentBtn: {
    flex: 1,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentText: {
    fontSize: 13,
    fontWeight: '600',
  },
  hintBox: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 10,
    borderRadius: 8,
    marginTop: 12,
  },
  hintText: {
    fontSize: 12,
    fontWeight: '500',
    flex: 1,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 6,
  },
  toggleTitle: {
    fontSize: 14,
    fontWeight: '600',
  },
  toggleSubtitle: {
    fontSize: 12,
    marginTop: 2,
  },
  warningBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FEE2E2',
    padding: 10,
    borderRadius: 8,
    marginTop: 8,
  },
  warningText: {
    fontSize: 12,
    color: '#DC2626',
    fontWeight: '600',
    flex: 1,
  },
  textAreaContainer: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
    height: 110,
  },
  textArea: {
    fontSize: 14,
    height: 90,
    textAlignVertical: 'top',
  },
  counterText: {
    fontSize: 11,
    textAlign: 'right',
    marginTop: 4,
  },
  prefixInfo: {
    fontSize: 12,
    lineHeight: 16,
    marginBottom: 10,
  },
  prefixTable: {
    borderRadius: 8,
    overflow: 'hidden',
  },
  prefixRow: {
    flexDirection: 'row',
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
  },
  prefixColType: {
    width: 68,
    fontSize: 11.5,
  },
  prefixColPrefix: {
    width: 66,
    paddingRight: 6,
  },
  prefixInput: {
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 4,
    fontSize: 12,
    fontWeight: '700',
    textAlign: 'center',
  },
  prefixColExample: {
    flex: 1,
    fontSize: 11.5,
  },
  prefixColAction: {
    width: 44,
    fontSize: 11.5,
    textAlign: 'center',
  },
  prefixSaveBtn: {
    width: 44,
    height: 28,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  prefixSaveText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '800',
  },
  saveBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    borderRadius: 12,
    marginTop: 4,
  },
  saveBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
});
