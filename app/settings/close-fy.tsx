// app/settings/close-fy.tsx — Phase 1 v8.1 & Phase 2 v2.59 Canonical Screen
// Implements STEP 5.5 CLOSE-FY-FLOW, FIX-BANNER-SETSTATE-1 (v1.83), FIX-P2-MIRROR-DIALOG-1 (v2.02),
// FIX-CLOSEFY-PURGECALL-1 (v2.43: purge runs inside closeFY() only), FIX-FYCLOSE-BACKUP-ARGS-1 (v2.50),
// FIX-FYCLOSE-DRAFTURD-1 (v2.58).

import React, { useState, useEffect } from 'react';
import { View, Text, StyleSheet, ActivityIndicator, Alert, TextInput } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-aware-scroll-view';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { TwoToneWrapper } from '@/components/common/TwoToneWrapper';
import { GlassCard, GlassButton, HeaderPill } from '@/components/ui/Glass';
import { useFirmStore } from '@/store/phase1/useFirmStore';
import { appSettingsStore } from '@/store/phase1/appSettingsStore';
import { useSession } from '@/hooks/useSession';
import { useFyBannerStore } from '@/store/phase1/fyBannerStore';
import { fyInventoryService } from '@/services/phase2/fyInventoryService';
import { backupService } from '@/services/phase1/backupService';
import { getUserFriendlyErrorMessage } from '@/constants/errorMessageMap';
import { formatDate } from '@/utils/formatDate';
import '@/services/phase2/inventoryBackupService';
import '@/services/phase3/billingBackupService';
import '@/services/phase4/goldIntelligenceBackupService';
import {
  Lock,
  ShieldAlert,
  ShieldCheck,
  HardDriveDownload,
  AlertTriangle,
  CheckCircle2,
} from 'lucide-react-native';
import type { VerifyIssue } from '@/types/phase2/phase2.types';
import { getThemeColors } from '@/constants/theme';

export default function CloseFYScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const activeTheme = appSettingsStore((s: any) => s.theme);
  const colors = getThemeColors(activeTheme);

  const { activeFirmId } = useFirmStore();
  const { activeFY, refreshSession } = useSession();

  const [step, setStep] = useState<number>(1);
  const [loading, setLoading] = useState<boolean>(true);
  const [issues, setIssues] = useState<VerifyIssue[]>([]);
  const [canClose, setCanClose] = useState<boolean>(false);

  const [isBackingUp, setIsBackingUp] = useState<boolean>(false);
  const [backupPathInfo, setBackupPathInfo] = useState<string | null>(null);

  const [confirmText, setConfirmText] = useState<string>('');
  const [isClosing, setIsClosing] = useState<boolean>(false);

  useEffect(() => {
    let mounted = true;
    const runPreChecks = async () => {
      if (!activeFirmId || !activeFY) {
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        const result = await fyInventoryService.preCloseChecks(activeFY.id, activeFirmId);
        if (mounted) {
          setIssues(result.issues);
          setCanClose(result.canClose);
        }
      } catch (e: unknown) {
        if (mounted) {
          Alert.alert('Verification Error', getUserFriendlyErrorMessage(e));
        }
      } finally {
        if (mounted) setLoading(false);
      }
    };

    void runPreChecks();
    return () => {
      mounted = false;
    };
  }, [activeFirmId, activeFY]);

  const handleBackup = async () => {
    try {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    } catch {}
    setIsBackingUp(true);
    try {
      const result = await backupService.createBackup(undefined, {
        share: false,
        kind: 'FYCLOSE',
        trigger: 'NOW',
      });
      const sizeText =
        result.fileSizeBytes >= 1024 * 1024
          ? `${(result.fileSizeBytes / (1024 * 1024)).toFixed(1)} MB`
          : `${Math.round(result.fileSizeBytes / 1024)} KB`;

      // FIX-P2-MIRROR-DIALOG-1 (v2.02): show mirror line ONLY when mirroredToPublicStorage === true;
      // show zero mirror-related text or warning when false.
      const mirrorLine = result.mirroredToPublicStorage
        ? '\nAlso copied to Documents/VJ Billing/backups/'
        : '';
      setBackupPathInfo(`${result.filePath} · ${sizeText}${mirrorLine}`);
      setStep(3);
    } catch (e: unknown) {
      Alert.alert(
        'Backup Failed',
        `Backup failed. FY close has been cancelled for safety. Please retry or check available storage.\n\n${getUserFriendlyErrorMessage(e)}`
      );
    } finally {
      setIsBackingUp(false);
    }
  };

  const handleCloseFY = async () => {
    try {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    } catch {}
    if (confirmText.trim() !== 'CLOSE') {
      Alert.alert('Validation Error', 'Please type CLOSE exactly as shown to proceed.');
      return;
    }
    if (!activeFirmId || !activeFY) return;

    setIsClosing(true);
    try {
      // closeFY() executes the single post-commit purgeExpiredAuditLogs() call internally (FIX-CLOSEFY-PURGECALL-1)
      await fyInventoryService.closeFY(activeFY.id, activeFirmId);

      // FIX-BANNER-SETSTATE-1 (v1.83): strictly after awaited closeFY() resolves
      useFyBannerStore.getState().setBannerVisible(false);

      await refreshSession();
      setStep(4);
    } catch (e: unknown) {
      Alert.alert('Close Operation Failed', getUserFriendlyErrorMessage(e));
      setIsClosing(false);
    }
  };

  const headerPills = (
    <View style={s.headerPillRow}>
      <HeaderPill
        icon={<Lock size={12} color={colors.vjBg} />}
        label={activeFY?.label || 'Financial Year'}
      />
      <HeaderPill
        icon={<ShieldCheck size={12} color="#4ADE80" />}
        label="Constitutional Guard"
        variant="success"
      />
    </View>
  );

  // STEP 5.5 STEP 1 Count = 0 path
  if (!activeFY) {
    return (
      <TwoToneWrapper title="Close Financial Year" showBack headerContent={headerPills}>
        <View style={s.centerBox}>
          <ShieldAlert size={48} color="#ef4444" style={{ marginBottom: 12 }} />
          <Text style={[s.emptyTitle, { color: colors.vjText }]}>No Active Financial Year</Text>
          <Text style={[s.emptySub, { color: colors.vjText, marginBottom: 24 }]}>
            No active financial year found. Run Verify My Data to diagnose.
          </Text>
          <GlassButton title="Run Verify My Data" onPress={() => router.push('/settings/verify')} />
        </View>
      </TwoToneWrapper>
    );
  }

  const renderStep1 = () => (
    <View>
      <View style={s.headerBox}>
        <View style={[s.stepIconCircle, { backgroundColor: `${colors.vjAccent}15` }]}>
          <ShieldCheck size={32} color={colors.vjAccent} />
        </View>
        <Text style={[s.headerTitle, { color: colors.vjText }]}>Step 1: Database Integrity</Text>
        <Text style={[s.headerDesc, { color: colors.vjText }]}>
          Running constitutional pre-close checks for {activeFY.label} (
          {formatDate(activeFY.startDate)} — {formatDate(activeFY.endDate)})
        </Text>
      </View>

      <GlassCard style={[s.stepCard, { borderColor: `${colors.vjAccent}25` }]}>
        {loading ? (
          <View style={s.loadingBox}>
            <ActivityIndicator size="small" color={colors.vjAccent} />
            <Text style={[s.loadingText, { color: colors.vjText }]}>
              Validating ledger and inventory truth...
            </Text>
          </View>
        ) : issues.length === 0 ? (
          <View style={s.successBox}>
            <CheckCircle2 size={24} color="#15803d" />
            <Text style={s.successText}>All checks passed. Ready to proceed with backup.</Text>
          </View>
        ) : (
          <View>
            <Text style={[s.issueWarningTitle, { color: colors.vjText }]}>
              {canClose
                ? 'Advisory warnings (closing permitted):'
                : 'Please resolve these blocking items first:'}
            </Text>
            {issues.map((i, idx) => (
              <View
                key={`${i.code}-${idx}`}
                style={[s.issueRow, { borderBottomColor: `${colors.vjAccent}15` }]}
              >
                {i.severity === 'CRITICAL' ? (
                  <ShieldAlert size={18} color="#ef4444" style={{ marginTop: 2 }} />
                ) : (
                  <AlertTriangle size={18} color="#D97706" style={{ marginTop: 2 }} />
                )}
                <View style={{ flex: 1 }}>
                  <Text
                    style={[
                      s.issueSeverityLabel,
                      { color: i.severity === 'CRITICAL' ? '#ef4444' : '#B45309' },
                    ]}
                  >
                    {i.severity === 'CRITICAL' ? 'Blocking Issue' : 'Warning'}
                  </Text>
                  <Text style={[s.issueMessage, { color: colors.vjText }]}>
                    {i.message || getUserFriendlyErrorMessage(i.code)}
                  </Text>
                </View>
              </View>
            ))}
          </View>
        )}
      </GlassCard>

      <GlassButton
        title={canClose ? 'Continue to Backup' : 'Cannot Proceed'}
        onPress={() => setStep(2)}
        disabled={!canClose || loading}
      />
    </View>
  );

  const renderStep2 = () => (
    <View>
      <View style={s.headerBox}>
        <View style={[s.stepIconCircle, { backgroundColor: `${colors.vjAccent}15` }]}>
          <HardDriveDownload size={32} color={colors.vjAccent} />
        </View>
        <Text style={[s.headerTitle, { color: colors.vjText }]}>
          Step 2: Mandatory Safety Snapshot
        </Text>
        <Text style={[s.headerDesc, { color: colors.vjText }]}>
          A complete, verifiable backup is required before final financial year closure.
        </Text>
      </View>

      <GlassCard style={[s.stepCard, { borderColor: `${colors.vjAccent}25` }]}>
        <Text style={[s.infoCardText, { color: colors.vjText }]}>
          Closing a financial year is a permanent, non-reversible operation. Closing balances will
          roll over into new opening balance lots. A full database snapshot guarantees your data
          can always be reconstructed.
        </Text>
        <GlassButton
          title={isBackingUp ? 'Creating safety backup...' : 'Create Snapshot & Continue'}
          onPress={handleBackup}
          loading={isBackingUp}
        />
      </GlassCard>
    </View>
  );

  const renderStep3 = () => (
    <View>
      <View style={s.headerBox}>
        <View style={[s.stepIconCircle, { backgroundColor: '#fee2e2' }]}>
          <ShieldAlert size={32} color="#ef4444" />
        </View>
        <Text style={[s.headerTitle, { color: '#ef4444' }]}>Step 3: Point of No Return</Text>
        <Text style={[s.headerDesc, { color: colors.vjText }]}>
          {activeFY.label} is about to be permanently closed. This cannot be undone. Type CLOSE
          below to proceed.
        </Text>
      </View>

      <GlassCard style={[s.stepCard, { borderColor: 'rgba(239,68,68,0.3)' }]}>
        {backupPathInfo && (
          <View style={{ marginBottom: 14 }}>
            <Text
              style={{
                fontSize: 11,
                fontWeight: '800',
                textTransform: 'uppercase',
                color: colors.vjText,
                opacity: 0.5,
                marginBottom: 4,
              }}
            >
              Backup Saved:
            </Text>
            <Text
              style={{
                fontSize: 12,
                fontWeight: '700',
                color: '#15803d',
                fontFamily: 'monospace',
              }}
            >
              {backupPathInfo}
            </Text>
          </View>
        )}

        <Text style={s.confirmLabel}>Type &quot;CLOSE&quot; to Confirm:</Text>
        <TextInput
          value={confirmText}
          onChangeText={setConfirmText}
          placeholder="CLOSE"
          placeholderTextColor="rgba(239,68,68,0.4)"
          autoCapitalize="characters"
          autoCorrect={false}
          style={s.confirmInput}
        />

        <View style={{ marginTop: 24 }}>
          <GlassButton
            title={isClosing ? 'Locking Financial Year...' : 'Close FY'}
            onPress={handleCloseFY}
            disabled={confirmText.trim() !== 'CLOSE' || isClosing}
            loading={isClosing}
          />
        </View>
      </GlassCard>
    </View>
  );

  const renderStep4 = () => (
    <View style={s.centerBox}>
      <CheckCircle2 size={56} color="#15803d" style={{ marginBottom: 16 }} />
      <Text style={[s.emptyTitle, { color: colors.vjText }]}>Financial Year Closed</Text>
      <Text style={[s.emptySub, { color: colors.vjText, marginBottom: 32 }]}>
        {activeFY.label} has been closed successfully. Your data is safe.
      </Text>
      <GlassButton title="Return to Dashboard" onPress={() => router.replace('/dashboard')} />
    </View>
  );

  return (
    <TwoToneWrapper title="Close Financial Year" showBack headerContent={headerPills}>
      <KeyboardAwareScrollView
        contentContainerStyle={{
          paddingTop: 24,
          paddingHorizontal: 16,
          paddingBottom: Math.max(insets.bottom + 40, 80),
        }}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        enableOnAndroid={true}
        enableAutomaticScroll={true}
        extraScrollHeight={120}
        extraHeight={140}
      >
        <View style={s.stepper}>
          {[1, 2, 3].map((num) => (
            <View
              key={num}
              style={[
                s.stepDot,
                { backgroundColor: `${colors.vjAccent}15` },
                step >= num && [s.stepDotActive, { backgroundColor: colors.vjAccent }],
                step === 4 && s.stepDotSuccess,
              ]}
            >
              <Text
                style={[s.stepText, { color: colors.vjText }, step >= num && s.stepTextActive]}
              >
                {num}
              </Text>
            </View>
          ))}
        </View>

        {step === 1 && renderStep1()}
        {step === 2 && renderStep2()}
        {step === 3 && renderStep3()}
        {step === 4 && renderStep4()}
      </KeyboardAwareScrollView>
    </TwoToneWrapper>
  );
}

const s = StyleSheet.create({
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
    marginTop: 60,
    paddingHorizontal: 20,
  },
  emptyTitle: { fontSize: 22, fontWeight: '800', marginBottom: 8, textAlign: 'center' },
  emptySub: { fontSize: 14, textAlign: 'center', lineHeight: 22, opacity: 0.65 },
  stepper: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 16,
    marginBottom: 28,
    marginTop: 8,
  },
  stepDot: {
    width: 32,
    height: 32,
    borderRadius: 16,
    justifyContent: 'center',
    alignItems: 'center',
  },
  stepDotActive: {},
  stepDotSuccess: { backgroundColor: '#15803d' },
  stepText: { fontWeight: '800', fontSize: 13, opacity: 0.5 },
  stepTextActive: { color: '#ffffff', opacity: 1 },
  headerBox: { alignItems: 'center', marginBottom: 20, paddingHorizontal: 16 },
  stepIconCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 12,
  },
  headerTitle: { fontSize: 20, fontWeight: '800', marginBottom: 6, textAlign: 'center' },
  headerDesc: { fontSize: 13, textAlign: 'center', lineHeight: 19, opacity: 0.65 },
  stepCard: { padding: 18, marginBottom: 24, borderRadius: 18, borderWidth: 1 },
  loadingBox: { paddingVertical: 24, alignItems: 'center', gap: 10 },
  loadingText: { fontSize: 13, fontWeight: '600', opacity: 0.7 },
  successBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 14,
    backgroundColor: 'rgba(16,185,129,0.1)',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(16,185,129,0.2)',
  },
  successText: { fontSize: 13.5, fontWeight: '700', color: '#15803d', flex: 1 },
  issueWarningTitle: {
    fontSize: 12.5,
    fontWeight: '800',
    marginBottom: 14,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  issueRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 12,
    borderBottomWidth: 1,
    paddingBottom: 12,
  },
  issueSeverityLabel: {
    fontSize: 11,
    fontWeight: '800',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
    marginBottom: 2,
  },
  issueMessage: { fontSize: 12.5, lineHeight: 18, opacity: 0.8 },
  infoCardText: {
    textAlign: 'center',
    marginBottom: 20,
    lineHeight: 22,
    fontSize: 13.5,
    opacity: 0.7,
  },
  confirmLabel: {
    fontSize: 12.5,
    fontWeight: '800',
    color: '#ef4444',
    textTransform: 'uppercase',
    marginBottom: 12,
    letterSpacing: 0.5,
  },
  confirmInput: {
    backgroundColor: '#ffffff',
    borderRadius: 12,
    padding: 16,
    fontSize: 18,
    fontWeight: '800',
    color: '#ef4444',
    borderWidth: 1,
    borderColor: 'rgba(239,68,68,0.25)',
    textAlign: 'center',
    letterSpacing: 2,
  },
});
