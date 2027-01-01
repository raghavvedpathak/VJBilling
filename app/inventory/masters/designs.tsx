// app/masters/designs.tsx — Phase 2 v2.59 Canonical Screen
// Aligned with STEP 3, FEAT-LOOSE-STOCK-1 (v2.24), STEP EC error mapping, and MastersSyncStore.

import React, { useState, useCallback, useEffect, useMemo, useDeferredValue } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  Modal,
  ActivityIndicator,
  useWindowDimensions,
  TextInput,
} from 'react-native';
import { useRouter, useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { storageInstance } from '@/utils/storage';
import * as Haptics from 'expo-haptics';
import { TwoToneWrapper } from '@/components/common/TwoToneWrapper';
import { HeaderPill, GlassCard, GlassButton, GlassMetalBadge, FixedGlassBar, fixedBarStyles } from '@/components/ui/Glass';
import { appSettingsStore } from '@/store/phase1/appSettingsStore';
import {
  Tag,
  Plus,
  Edit2,
  Trash2,
  LayoutGrid,
  List as ListIcon,
  CheckCircle,
  ShieldCheck,
  Search,
  X,
  Sparkles,
  Boxes,
} from 'lucide-react-native';
import { useFirmStore } from '@/store/phase1/useFirmStore';
import { useMastersSyncStore } from '@/store/phase2/mastersSyncStore';
import { designRepository } from '@/repositories/phase2/designRepository';
import { categoryRepository } from '@/repositories/phase2/categoryRepository';
import { designCategoryMapRepository } from '@/repositories/phase2/designCategoryMapRepository';
import { designService } from '@/services/phase2/designService';
import { getUserFriendlyErrorMessage } from '@/constants/errorMessageMap';
import type { Design, Category } from '@/types/phase2/phase2.types';
import { getThemeColors } from '@/constants/theme';
import { JewelryMonogramEmblem } from '@/utils/jewelryIcons';

type DesignWithCategory = Design & { categoryName: string | null };

export default function DesignsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();

  const isTablet = width >= 768;
  const contentWidth = isTablet ? Math.min(width, 920) : width;
  const availableWidth = contentWidth - 32;
  const numColumns = 2;
  const gap = 12;
  const gridItemWidth = Math.floor((availableWidth - gap) / numColumns);

  const { activeFirmId } = useFirmStore();
  const activeTheme = appSettingsStore((s: any) => s.theme);
  const colors = getThemeColors(activeTheme);
  const isDark = activeTheme === 'dark';

  const [designs, setDesigns] = useState<DesignWithCategory[]>([]);
  const [loading, setLoading] = useState(true);
  const [isDeleting, setIsDeleting] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [viewMode, setViewModeState] = useState<'list' | 'grid'>('list');

  useEffect(() => {
    Promise.resolve(storageInstance.getItem('designViewMode')).then((mode) => {
      if (mode === 'grid' || mode === 'list') {
        setViewModeState(mode);
      }
    });
  }, []);

  const setViewMode = (mode: 'list' | 'grid') => {
    try {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    } catch {}
    setViewModeState(mode);
    storageInstance.setItem('designViewMode', mode);
  };

  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Design | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const designVersion = useMastersSyncStore((s) => s.designVersion);
  const categoryVersion = useMastersSyncStore((s) => s.categoryVersion);

  const loadData = useCallback(async () => {
    if (!activeFirmId) return;
    try {
      const [rawDesigns, cRes] = await Promise.all([
        designRepository.findByFirmId(activeFirmId),
        categoryRepository.findByFirmId(activeFirmId),
      ]);

      const activeCategories = (cRes || []).filter((c) => c.isActive === 1);
      const activeDesigns = (rawDesigns || []).filter((d) => d.isActive === 1);

      const formattedDesigns: DesignWithCategory[] = await Promise.all(
        activeDesigns.map(async (d: Design) => {
          let categoryName: string | null = null;
          try {
            const maps = await designCategoryMapRepository.findByDesignId(d.id, activeFirmId);
            if (maps.length > 0) {
              maps.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
              const cat = activeCategories.find((c: Category) => c.id === maps[0].categoryId);
              if (cat) categoryName = cat.name;
            }
          } catch {}
          return { ...d, categoryName };
        })
      );

      setDesigns(formattedDesigns);
    } catch (e) {
      console.error('[DesignsScreen] loadData failed:', e);
    } finally {
      setLoading(false);
    }
  }, [activeFirmId]);

  useEffect(() => {
    void loadData();
  }, [loadData, designVersion, categoryVersion]);

  useFocusEffect(
    useCallback(() => {
      void loadData();
    }, [loadData])
  );

  const handleDelete = (d: Design) => {
    try {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    } catch {}
    setConfirmDelete(d);
  };

  const handleConfirmDelete = async () => {
    if (!confirmDelete || !activeFirmId) return;
    const designId = confirmDelete.id;

    setIsDeleting(true);
    try {
      await designService.softDeleteDesign(designId, activeFirmId);
      setConfirmDelete(null);
      setSuccessMessage('Design pattern deleted successfully.');
      await loadData();
    } catch (error: unknown) {
      setConfirmDelete(null);
      setErrorMessage(getUserFriendlyErrorMessage(error));
    } finally {
      setIsDeleting(false);
    }
  };

  const openEdit = (d: DesignWithCategory) => {
    try {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    } catch {}
    router.push({
      pathname: '/inventory/masters/edit-design',
      params: {
        id: d.id,
        initialName: d.name,
        initialCode: d.code || '',
        initialMetal: d.metal,
        initialStockType: d.stockType || 'SERIALIZED',
        initialDefaultHsn: d.defaultHsn || '',
      },
    });
  };

  const deferredQuery = useDeferredValue(searchQuery);

  const filteredDesigns = useMemo(() => {
    const q = deferredQuery.toLowerCase().trim();
    let list = designs;
    if (q) {
      list = designs.filter(
        (d) =>
          d.name.toLowerCase().includes(q) ||
          (d.code && d.code.toLowerCase().includes(q)) ||
          (d.metal && d.metal.toLowerCase().includes(q)) ||
          (d.categoryName && d.categoryName.toLowerCase().includes(q)) ||
          (d.stockType && d.stockType.toLowerCase().includes(q))
      );
    }
    return [...list].sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true })
    );
  }, [designs, deferredQuery]);

  const designHeaderPills = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
      <HeaderPill
        icon={<Tag size={12} color={colors.vjBg} />}
        label={`${designs.length} Product Patterns`}
      />
      <HeaderPill icon={<ShieldCheck size={12} color="#4ADE80" />} label="A → Z Sorted" variant="success" />
    </View>
  );

  return (
    <TwoToneWrapper title="Design Master" showBack headerContent={designHeaderPills}>
      <View style={s.container}>
        <View style={[{ flex: 1, width: '100%' }, isTablet && { maxWidth: 920, alignSelf: 'center' }]}>
          {/* Top Search & View Switcher */}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 12 }}>
            <View
              style={[
                s.searchBarContainer,
                {
                  flex: 1,
                  backgroundColor: isDark ? 'rgba(255, 255, 255, 0.06)' : '#fff',
                  borderColor: `${colors.vjAccent}35`,
                  marginBottom: 0,
                },
              ]}
            >
              <Search size={16} color={colors.vjAccent} style={{ marginRight: 8, opacity: 0.8 }} />
              <TextInput
                testID="design-search-input"
                value={searchQuery}
                onChangeText={setSearchQuery}
                placeholder="Search design, code, metal, category, or stock type..."
                placeholderTextColor={isDark ? 'rgba(255, 255, 255, 0.38)' : 'rgba(92, 22, 35, 0.38)'}
                style={[s.searchInput, { color: colors.vjText }]}
                autoCorrect={false}
                autoCapitalize="none"
                spellCheck={false}
                returnKeyType="search"
              />
              {Boolean(searchQuery) && (
                <TouchableOpacity 
                  testID="design-search-clear-btn"
                  onPress={() => setSearchQuery('')} 
                  style={{ padding: 4 }}
                >
                  <X size={16} color={colors.vjText} style={{ opacity: 0.5 }} />
                </TouchableOpacity>
              )}
            </View>

            <View style={[s.toggleContainer, { backgroundColor: `${colors.vjAccent}14` }]}>
              <TouchableOpacity
                testID="view-mode-list-btn"
                onPress={() => setViewMode('list')}
                activeOpacity={0.8}
                style={[
                  s.toggleIconBtn,
                  viewMode === 'list' && [
                    s.toggleIconActive,
                    isDark && { backgroundColor: 'rgba(212, 175, 55, 0.25)' },
                  ],
                ]}
              >
                <ListIcon
                  size={20}
                  color={viewMode === 'list' ? colors.vjAccent : colors.vjText}
                  style={{ opacity: viewMode === 'list' ? 1 : 0.6 }}
                />
              </TouchableOpacity>
              <TouchableOpacity
                testID="view-mode-grid-btn"
                onPress={() => setViewMode('grid')}
                activeOpacity={0.8}
                style={[
                  s.toggleIconBtn,
                  viewMode === 'grid' && [
                    s.toggleIconActive,
                    isDark && { backgroundColor: 'rgba(212, 175, 55, 0.25)' },
                  ],
                ]}
              >
                <LayoutGrid
                  size={20}
                  color={viewMode === 'grid' ? colors.vjAccent : colors.vjText}
                  style={{ opacity: viewMode === 'grid' ? 1 : 0.6 }}
                />
              </TouchableOpacity>
            </View>
          </View>

          {loading && designs.length === 0 ? (
            <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', marginTop: 60 }}>
              <ActivityIndicator size="large" color={colors.vjAccent} />
              <Text style={{ marginTop: 12, fontSize: 13, color: colors.vjText, opacity: 0.6, fontWeight: '600' }}>
                Loading Designs...
              </Text>
            </View>
          ) : filteredDesigns.length === 0 ? (
            <View style={s.emptyContainer}>
              <View style={[s.emptyIconCircle, { backgroundColor: `${colors.vjAccent}14`, borderColor: `${colors.vjAccent}35` }]}>
                <Sparkles size={40} color={colors.vjAccent} />
              </View>
              <Text style={[s.emptyTitle, { color: colors.vjText }]}>
                {searchQuery ? 'No Matching Designs' : 'No Designs Created Yet'}
              </Text>
              <Text style={[s.emptySubtitle, { color: colors.vjText }]}>
                {searchQuery
                  ? `No design patterns match "${searchQuery}". Clear your search query to see all items.`
                  : 'Create your gold and silver jewelry patterns to organize items with low-stock alerts. Tap the button below to get started.'}
              </Text>
            </View>
          ) : (
            <ScrollView
              style={{ flex: 1, marginTop: 8 }}
              showsVerticalScrollIndicator={false}
              contentContainerStyle={[
                { paddingBottom: Math.max(insets.bottom + 120, 140) },
                viewMode === 'grid' && {
                  flexDirection: 'row',
                  flexWrap: 'wrap',
                  gap,
                },
              ]}
            >
              {filteredDesigns.map((d) => {
                const isLoose = d.stockType === 'LOOSE';

                if (viewMode === 'grid') {
                  return (
                    <GlassCard
                      testID={`design-card-${d.id}`}
                      key={d.id}
                      contentPadding={12}
                      style={{
                        width: gridItemWidth,
                        marginBottom: gap,
                        borderColor: `${colors.vjAccent}25`,
                      }}
                    >
                      <View style={s.gridCardInner}>
                        <View style={s.gridHeaderRow}>
                          <JewelryMonogramEmblem designName={d.name} metal={d.metal} categoryName={d.categoryName || undefined} size={32} />
                          <View style={[s.codeBadge, { backgroundColor: `${colors.vjAccent}10`, borderColor: `${colors.vjAccent}20` }]}>
                            <Text style={[s.codeBadgeText, { color: colors.vjText }]} numberOfLines={1}>
                              {d.code}
                            </Text>
                          </View>
                        </View>

                        <Text style={[s.gridTitle, { color: colors.vjText }]} numberOfLines={2}>
                          {d.name}
                        </Text>

                        <View style={s.gridBadgeRow}>
                          <GlassMetalBadge metal={d.metal} compact />
                          {isLoose && (
                            <View style={[s.looseBadge, { backgroundColor: 'rgba(217, 119, 6, 0.15)', borderColor: 'rgba(217, 119, 6, 0.35)' }]}>
                              <Boxes size={9} color="#D97706" />
                              <Text style={s.looseBadgeText}>LOOSE</Text>
                            </View>
                          )}
                          <View style={[s.categoryScopeBadge, { backgroundColor: `${colors.vjAccent}14`, borderColor: `${colors.vjAccent}30` }]}>
                            <Text style={[s.categoryScopeText, { color: colors.vjAccent }]} numberOfLines={1}>
                              {d.categoryName ? `Cat: ${d.categoryName}` : 'Unassigned'}
                            </Text>
                          </View>
                        </View>

                        <View style={[s.gridActionRow, { borderTopColor: `${colors.vjAccent}15` }]}>
                          <TouchableOpacity
                            testID={`edit-design-btn-${d.id}`}
                            onPress={() => openEdit(d)}
                            style={[s.actionBtnEdit, { backgroundColor: `${colors.vjAccent}14`, borderColor: `${colors.vjAccent}30` }]}
                            activeOpacity={0.7}
                          >
                            <Edit2 size={13} color={colors.vjAccent} />
                            <Text style={[s.actionBtnEditText, { color: colors.vjAccent }]}>Edit</Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            testID={`delete-design-btn-${d.id}`}
                            onPress={() => handleDelete(d)}
                            style={s.actionBtnDelete}
                            activeOpacity={0.7}
                          >
                            <Trash2 size={13} color="#DC2626" />
                          </TouchableOpacity>
                        </View>
                      </View>
                    </GlassCard>
                  );
                }

                return (
                  <GlassCard 
                    testID={`design-card-${d.id}`}
                    key={d.id} 
                    style={{ marginBottom: 10, width: '100%', borderColor: `${colors.vjAccent}25` }}
                  >
                    <View style={s.listCardInner}>
                      <View style={{ marginRight: 12 }}>
                        <JewelryMonogramEmblem designName={d.name} metal={d.metal} categoryName={d.categoryName || undefined} size={isTablet ? 42 : 38} />
                      </View>

                      <View style={s.listTextContainer}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                          <Text style={[s.listTitle, { color: colors.vjText, flex: 1 }]} numberOfLines={1}>
                            {d.name}
                          </Text>
                          <GlassMetalBadge metal={d.metal} />
                          {isLoose && (
                            <View style={[s.looseBadge, { backgroundColor: 'rgba(217, 119, 6, 0.15)', borderColor: 'rgba(217, 119, 6, 0.35)' }]}>
                              <Boxes size={9} color="#D97706" />
                              <Text style={s.looseBadgeText}>LOOSE</Text>
                            </View>
                          )}
                        </View>
                        <View style={s.listSubRow}>
                          <View style={[s.codeBadge, { backgroundColor: `${colors.vjAccent}10`, borderColor: `${colors.vjAccent}20` }]}>
                            <Text style={[s.codeBadgeText, { color: colors.vjText }]}>{d.code}</Text>
                          </View>
                          <Text style={[s.listCategoryText, { color: colors.vjText }]} numberOfLines={1}>
                            {d.categoryName || 'Unlinked'}
                          </Text>
                        </View>
                      </View>

                      <View style={s.listActionRow}>
                        <TouchableOpacity
                          testID={`edit-design-btn-${d.id}`}
                          onPress={() => openEdit(d)}
                          style={[s.actionBtnEditCircle, { backgroundColor: `${colors.vjAccent}14`, borderColor: `${colors.vjAccent}30` }]}
                          activeOpacity={0.7}
                        >
                          <Edit2 size={16} color={colors.vjAccent} />
                        </TouchableOpacity>
                        <TouchableOpacity
                          testID={`delete-design-btn-${d.id}`}
                          onPress={() => handleDelete(d)}
                          style={s.actionBtnDeleteCircle}
                          activeOpacity={0.7}
                        >
                          <Trash2 size={16} color="#DC2626" />
                        </TouchableOpacity>
                      </View>
                    </View>
                  </GlassCard>
                );
              })}
            </ScrollView>
          )}
        </View>

        <FixedGlassBar>
          <TouchableOpacity
            testID="create-design-bottom-btn"
            style={[fixedBarStyles.pillPrimaryBtn, { backgroundColor: colors.vjAccent }]}
            onPress={() => {
              try { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); } catch {}
              router.push('/inventory/masters/create-design');
            }}
            activeOpacity={0.8}
          >
            <Plus size={18} color="#fff" />
            <Text style={fixedBarStyles.pillPrimaryText}>Create Design</Text>
          </TouchableOpacity>
        </FixedGlassBar>
      </View>

      {/* Success Modal */}
      <Modal visible={!!successMessage} transparent animationType="fade" onRequestClose={() => setSuccessMessage(null)}>
        <TouchableOpacity 
          style={s.modalOverlayCenter}
          activeOpacity={1}
          onPress={() => setSuccessMessage(null)}
        >
          <TouchableOpacity 
            activeOpacity={1} 
            style={[
              s.successModalContent, 
              { 
                backgroundColor: isDark ? '#1C1418' : colors.vjBg, 
                borderColor: isDark ? 'rgba(212, 175, 55, 0.35)' : colors.border 
              }
            ]}
          >
            <View style={s.successIconContainer}>
              <CheckCircle size={56} color="#10B981" />
            </View>
            <Text style={[s.successTitle, { color: colors.vjText }]}>Success!</Text>
            <Text style={[s.successSubtitle, { color: colors.vjText }]}>{successMessage}</Text>
            <View style={{ width: '100%', marginTop: 16 }}>
              <GlassButton title="Done" onPress={() => setSuccessMessage(null)} />
            </View>
          </TouchableOpacity>
        </TouchableOpacity>
      </Modal>

      {/* Confirm Delete Modal */}
      <Modal visible={!!confirmDelete} transparent animationType="fade" onRequestClose={() => { if (!isDeleting) setConfirmDelete(null); }}>
        <TouchableOpacity 
          style={s.modalOverlayCenter}
          activeOpacity={1}
          onPress={() => !isDeleting && setConfirmDelete(null)}
        >
          <TouchableOpacity 
            activeOpacity={1} 
            style={[
              s.successModalContent, 
              { 
                backgroundColor: isDark ? '#1C1418' : colors.vjBg, 
                borderColor: isDark ? 'rgba(212, 175, 55, 0.35)' : colors.border 
              }
            ]}
          >
            <View style={[s.successIconContainer, { backgroundColor: 'rgba(239, 68, 68, 0.1)' }]}>
              <Trash2 size={36} color="#DC2626" />
            </View>
            <Text style={[s.successTitle, { color: colors.vjText }]}>Confirm Delete</Text>
            <Text style={[s.successSubtitle, { color: colors.vjText }]}>
              Are you sure you want to delete design pattern &quot;{confirmDelete?.name}&quot;?
            </Text>
            <View style={{ width: '100%', marginTop: 16, flexDirection: 'row', gap: 12 }}>
              <View style={{ flex: 1 }}>
                <GlassButton 
                  title="Cancel" 
                  onPress={() => setConfirmDelete(null)} 
                  variant="secondary" 
                  disabled={isDeleting}
                />
              </View>
              <View style={{ flex: 1 }}>
                <GlassButton
                  title={isDeleting ? 'Deleting...' : 'Delete'}
                  onPress={handleConfirmDelete}
                  variant="danger"
                  disabled={isDeleting}
                />
              </View>
            </View>
          </TouchableOpacity>
        </TouchableOpacity>
      </Modal>

      {/* Error Modal */}
      <Modal visible={!!errorMessage} transparent animationType="fade" onRequestClose={() => setErrorMessage(null)}>
        <TouchableOpacity 
          style={s.modalOverlayCenter}
          activeOpacity={1}
          onPress={() => setErrorMessage(null)}
        >
          <TouchableOpacity 
            activeOpacity={1} 
            style={[
              s.successModalContent, 
              { 
                backgroundColor: isDark ? '#1C1418' : colors.vjBg, 
                borderColor: isDark ? 'rgba(212, 175, 55, 0.35)' : colors.border 
              }
            ]}
          >
            <View style={[s.successIconContainer, { backgroundColor: 'rgba(239, 68, 68, 0.1)' }]}>
              <Text style={{ fontSize: 40 }}>⚠️</Text>
            </View>
            <Text style={[s.successTitle, { color: colors.vjText }]}>Delete Failed</Text>
            <Text style={[s.successSubtitle, { color: colors.vjText }]}>{errorMessage}</Text>
            <View style={{ width: '100%', marginTop: 16 }}>
              <GlassButton title="Dismiss" onPress={() => setErrorMessage(null)} />
            </View>
          </TouchableOpacity>
        </TouchableOpacity>
      </Modal>
    </TwoToneWrapper>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, paddingTop: 6 },
  toggleContainer: {
    flexDirection: 'row',
    borderRadius: 14,
    padding: 3,
  },
  toggleIconBtn: {
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 11,
  },
  toggleIconActive: {
    backgroundColor: '#fff',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 2,
  },
  searchBarContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    fontWeight: '600',
    paddingVertical: 0,
  },
  gridCardInner: {
    width: '100%',
  },
  gridHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  codeBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
  },
  codeBadgeText: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  looseBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
  },
  looseBadgeText: {
    fontSize: 9,
    fontWeight: '900',
    color: '#D97706',
    letterSpacing: 0.5,
  },
  gridTitle: {
    fontSize: 14,
    fontWeight: '800',
    lineHeight: 18,
    minHeight: 36,
    marginBottom: 6,
  },
  gridBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 5,
    minHeight: 24,
    marginBottom: 10,
  },
  categoryScopeBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: 6,
    borderWidth: 1,
    alignSelf: 'flex-start',
  },
  categoryScopeText: {
    fontSize: 10,
    fontWeight: '700',
  },
  gridActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 8,
    borderTopWidth: 1,
    gap: 8,
  },
  actionBtnEdit: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    borderWidth: 1,
    paddingVertical: 6,
    borderRadius: 8,
  },
  actionBtnEditText: {
    fontSize: 12,
    fontWeight: '700',
  },
  actionBtnDelete: {
    width: 32,
    height: 32,
    backgroundColor: 'rgba(239, 68, 68, 0.1)',
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.2)',
    borderRadius: 8,
    justifyContent: 'center',
    alignItems: 'center',
  },
  listCardInner: {
    flexDirection: 'row',
    alignItems: 'center',
    width: '100%',
  },
  listTextContainer: {
    flex: 1,
    paddingRight: 8,
  },
  listTitle: {
    fontSize: 16,
    fontWeight: '800',
    marginBottom: 4,
  },
  listSubRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  listCategoryText: {
    fontSize: 12,
    fontWeight: '600',
    opacity: 0.65,
    flex: 1,
  },
  listActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  actionBtnEditCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  actionBtnDeleteCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(239, 68, 68, 0.1)',
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.2)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  emptyContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 32,
    marginTop: 40,
  },
  emptyIconCircle: {
    width: 80,
    height: 80,
    borderRadius: 40,
    borderWidth: 1.5,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 16,
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: '800',
    textAlign: 'center',
    marginBottom: 8,
  },
  emptySubtitle: {
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 18,
    maxWidth: 280,
    opacity: 0.65,
  },
  modalOverlayCenter: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  successModalContent: {
    width: '100%',
    maxWidth: 400,
    borderRadius: 24,
    padding: 32,
    alignItems: 'center',
    borderWidth: 1,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.25,
    shadowRadius: 20,
    elevation: 10,
  },
  successIconContainer: {
    marginBottom: 16,
    padding: 16,
    borderRadius: 50,
    backgroundColor: 'rgba(16, 185, 129, 0.1)',
  },
  successTitle: {
    fontSize: 24,
    fontWeight: '800',
    marginBottom: 8,
  },
  successSubtitle: {
    fontSize: 14,
    textAlign: 'center',
    marginBottom: 24,
    opacity: 0.7,
  },
});