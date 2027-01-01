// app/masters/index.tsx — Phase 2 v2.34 Canonical Screen
// Inventory Master Catalog: Categories, Designs & Stone Master

import React, { useState, useCallback, useEffect } from 'react';
import { View, Text, ScrollView, TouchableOpacity, StyleSheet, useWindowDimensions } from 'react-native';
import { useRouter, useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { TwoToneWrapper } from '@/components/common/TwoToneWrapper';
import { GlassCard, HeaderPill } from '@/components/ui/Glass';
import { ChevronRight, ShieldCheck, LayoutGrid, FolderTree, Tag, Gem } from 'lucide-react-native';
import { appSettingsStore } from '@/store/phase1/appSettingsStore';
import { useFirmStore } from '@/store/phase1/useFirmStore';
import { useMastersSyncStore } from '@/store/phase2/mastersSyncStore';
import { categoryRepository } from '@/repositories/phase2/categoryRepository';
import { designRepository } from '@/repositories/phase2/designRepository';
import { stoneRepository } from '@/repositories/phase2/stoneRepository';
import { getThemeColors } from '@/constants/theme';

export default function MastersIndexScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const isTablet = width >= 768;

  const { activeFirmId } = useFirmStore();
  const activeTheme = appSettingsStore((s: any) => s.theme);
  const colors = getThemeColors(activeTheme);
  const isDark = activeTheme === 'dark';

  const [categoryCount, setCategoryCount] = useState<number>(0);
  const [designCount, setDesignCount] = useState<number>(0);
  const [stoneCount, setStoneCount] = useState<number>(0);

  const categoryVersion = useMastersSyncStore((s) => s.categoryVersion);
  const designVersion = useMastersSyncStore((s) => s.designVersion);
  const stoneVersion = useMastersSyncStore((s) => s.stoneVersion);

  const loadCounts = useCallback(async () => {
    if (!activeFirmId) return;
    try {
      const [cats, des, stns] = await Promise.all([
        categoryRepository.findByFirmId(activeFirmId),
        designRepository.findByFirmId(activeFirmId),
        stoneRepository.findByFirmId(activeFirmId),
      ]);
      setCategoryCount((cats || []).filter((c) => c.isActive === 1).length);
      setDesignCount((des || []).filter((d) => d.isActive === 1).length);
      setStoneCount((stns || []).filter((s) => s.isActive !== 0).length);
    } catch (e) {
      console.error('[MastersIndexScreen] Failed to load catalog counts:', e);
    }
  }, [activeFirmId]);

  useEffect(() => {
    loadCounts();
  }, [loadCounts, categoryVersion, designVersion, stoneVersion]);

  useFocusEffect(
    useCallback(() => {
      loadCounts();
    }, [loadCounts])
  );

  const mastersHeaderPills = (
    <View style={s.headerPillsContainer}>
      <HeaderPill icon={<LayoutGrid size={12} color={colors.vjBg} />} label="Catalog Masters" />
      <HeaderPill icon={<ShieldCheck size={12} color="#4ADE80" />} label="Firm Scoped" variant="success" />
    </View>
  );

  return (
    <TwoToneWrapper title="Master Catalog" showBack headerContent={mastersHeaderPills}>
      <ScrollView 
        style={{ flex: 1 }} 
        showsVerticalScrollIndicator={false} 
        contentContainerStyle={{ 
          paddingTop: 20, 
          paddingBottom: Math.max(insets.bottom + 24, 40),
          alignItems: isTablet ? 'center' : undefined,
        }}
      >
        <View style={[{ width: '100%' }, isTablet && { maxWidth: 760 }]}>
          <Text style={[s.sectionHeader, { color: colors.vjText, opacity: 0.6 }]}>
            Inventory Structure
          </Text>

          {/* Categories Master Tile */}
          <TouchableOpacity 
            testID="masters-categories-tile"
            activeOpacity={0.8} 
            onPress={() => {
              try { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); } catch {}
              router.push('/inventory/masters/categories');
            }} 
            style={{ marginBottom: 16 }}
          >
            <GlassCard style={{ padding: 0, borderColor: isDark ? 'rgba(5, 150, 105, 0.4)' : 'rgba(5, 150, 105, 0.25)' }}>
              <View style={[s.cardInner, isTablet && { padding: 20 }]}>
                <View 
                  style={[
                    s.iconBox, 
                    { 
                      backgroundColor: isDark ? 'rgba(5, 150, 105, 0.22)' : 'rgba(5, 150, 105, 0.12)', 
                      borderColor: isDark ? 'rgba(5, 150, 105, 0.45)' : 'rgba(5, 150, 105, 0.25)' 
                    }
                  ]}
                >
                  <FolderTree size={isTablet ? 26 : 24} color="#059669" />
                </View>
                <View style={{ flex: 1 }}>
                  <View style={s.titleRow}>
                    <Text style={[s.cardTitle, { color: colors.vjText }]}>Categories</Text>
                    <View style={[s.badgeEmerald, isDark && { backgroundColor: 'rgba(16, 185, 129, 0.2)', borderColor: 'rgba(16, 185, 129, 0.4)' }]}>
                      <Text style={[s.badgeEmeraldText, isDark && { color: '#34D399' }]}>
                        {categoryCount} {categoryCount === 1 ? 'CATEGORY' : 'CATEGORIES'}
                      </Text>
                    </View>
                  </View>
                  <Text style={[s.cardSubtitle, { color: colors.vjText, opacity: 0.65 }]}>
                    Manage gold and silver product categories
                  </Text>
                </View>
                <View style={[s.chevronBox, { backgroundColor: `${colors.vjAccent}10`, borderColor: `${colors.vjAccent}25` }]}>
                  <ChevronRight size={18} color={colors.vjText} />
                </View>
              </View>
            </GlassCard>
          </TouchableOpacity>

          {/* Designs Master Tile */}
          <TouchableOpacity 
            testID="masters-designs-tile"
            activeOpacity={0.8} 
            onPress={() => {
              try { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); } catch {}
              router.push('/inventory/masters/designs');
            }} 
            style={{ marginBottom: 16 }}
          >
            <GlassCard style={{ padding: 0, borderColor: isDark ? 'rgba(124, 58, 237, 0.4)' : 'rgba(124, 58, 237, 0.25)' }}>
              <View style={[s.cardInner, isTablet && { padding: 20 }]}>
                <View 
                  style={[
                    s.iconBox, 
                    { 
                      backgroundColor: isDark ? 'rgba(124, 58, 237, 0.22)' : 'rgba(124, 58, 237, 0.12)', 
                      borderColor: isDark ? 'rgba(124, 58, 237, 0.45)' : 'rgba(124, 58, 237, 0.25)' 
                    }
                  ]}
                >
                  <Tag size={isTablet ? 26 : 24} color="#7C3AED" />
                </View>
                <View style={{ flex: 1 }}>
                  <View style={s.titleRow}>
                    <Text style={[s.cardTitle, { color: colors.vjText }]}>Designs</Text>
                    <View style={[s.badgePurple, isDark && { backgroundColor: 'rgba(124, 58, 237, 0.2)', borderColor: 'rgba(124, 58, 237, 0.4)' }]}>
                      <Text style={[s.badgePurpleText, isDark && { color: '#A78BFA' }]}>
                        {designCount} {designCount === 1 ? 'DESIGN' : 'DESIGNS'}
                      </Text>
                    </View>
                  </View>
                  <Text style={[s.cardSubtitle, { color: colors.vjText, opacity: 0.65 }]}>
                    Manage design patterns under each category
                  </Text>
                </View>
                <View style={[s.chevronBox, { backgroundColor: `${colors.vjAccent}10`, borderColor: `${colors.vjAccent}25` }]}>
                  <ChevronRight size={18} color={colors.vjText} />
                </View>
              </View>
            </GlassCard>
          </TouchableOpacity>

          <Text style={[s.sectionHeader, { color: colors.vjText, opacity: 0.6, marginTop: 8 }]}>
            Gemstones & Materials
          </Text>

          {/* Stone Master Tile */}
          <TouchableOpacity 
            testID="masters-stones-tile"
            activeOpacity={0.8} 
            onPress={() => {
              try { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); } catch {}
              router.push('/inventory/masters/stones');
            }} 
            style={{ marginBottom: 16 }}
          >
            <GlassCard style={{ padding: 0, borderColor: isDark ? 'rgba(8, 145, 178, 0.4)' : 'rgba(8, 145, 178, 0.25)' }}>
              <View style={[s.cardInner, isTablet && { padding: 20 }]}>
                <View 
                  style={[
                    s.iconBox, 
                    { 
                      backgroundColor: isDark ? 'rgba(8, 145, 178, 0.22)' : 'rgba(8, 145, 178, 0.12)', 
                      borderColor: isDark ? 'rgba(8, 145, 178, 0.45)' : 'rgba(8, 145, 178, 0.25)' 
                    }
                  ]}
                >
                  <Gem size={isTablet ? 26 : 24} color="#0891B2" />
                </View>
                <View style={{ flex: 1 }}>
                  <View style={s.titleRow}>
                    <Text style={[s.cardTitle, { color: colors.vjText }]}>Stone Master</Text>
                    <View style={[s.badgeCyan, isDark && { backgroundColor: 'rgba(8, 145, 178, 0.2)', borderColor: 'rgba(8, 145, 178, 0.4)' }]}>
                      <Text style={[s.badgeCyanText, isDark && { color: '#38BDF8' }]}>
                        {stoneCount} {stoneCount === 1 ? 'MATERIAL' : 'MATERIALS'}
                      </Text>
                    </View>
                  </View>
                  <Text style={[s.cardSubtitle, { color: colors.vjText, opacity: 0.65 }]}>
                    Define diamond and precious stone types
                  </Text>
                </View>
                <View style={[s.chevronBox, { backgroundColor: `${colors.vjAccent}10`, borderColor: `${colors.vjAccent}25` }]}>
                  <ChevronRight size={18} color={colors.vjText} />
                </View>
              </View>
            </GlassCard>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </TwoToneWrapper>
  );
}

const s = StyleSheet.create({
  headerPillsContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
    marginTop: 4,
  },
  sectionHeader: {
    fontSize: 12,
    fontWeight: '900',
    textTransform: 'uppercase',
    letterSpacing: 1.5,
    marginBottom: 14,
    marginLeft: 4,
  },
  cardInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    padding: 16,
  },
  iconBox: {
    width: 48,
    height: 48,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 2,
    flexWrap: 'wrap',
  },
  cardTitle: {
    fontWeight: '900',
    fontSize: 18,
  },
  cardSubtitle: {
    fontSize: 12,
    fontWeight: '600',
  },
  chevronBox: {
    padding: 8,
    borderRadius: 999,
    borderWidth: 1,
  },
  badgeEmerald: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: 'rgba(16, 185, 129, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(16, 185, 129, 0.25)',
  },
  badgeEmeraldText: {
    fontSize: 8,
    fontWeight: '900',
    color: '#047857',
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
  badgePurple: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: 'rgba(124, 58, 237, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(124, 58, 237, 0.25)',
  },
  badgePurpleText: {
    fontSize: 8,
    fontWeight: '900',
    color: '#6D28D9',
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
  badgeCyan: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: 'rgba(8, 145, 178, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(8, 145, 178, 0.25)',
  },
  badgeCyanText: {
    fontSize: 8,
    fontWeight: '900',
    color: '#0E7490',
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
});