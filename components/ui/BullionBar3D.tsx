// components/ui/BullionBar3D.tsx — Shared 3D Gold / Silver Bullion Bar Badge
// Used across Dashboard KPI cards and InventoryStockSummary without cross-phase imports.

import React from 'react';
import { View, Text } from 'react-native';

export interface BullionBar3DProps {
  isGold: boolean;
  compact?: boolean;
}

export function BullionBar3D({ isGold, compact = false }: BullionBar3DProps) {
  return (
    <View
      style={{
        width: compact ? 38 : 48,
        height: compact ? 19 : 26,
        borderRadius: compact ? 4 : 5,
        backgroundColor: isGold ? '#D4AF37' : '#9CA3AF',
        borderWidth: compact ? 1 : 1.5,
        borderColor: isGold ? '#FFE87C' : '#F3F4F6',
        borderBottomWidth: compact ? 2 : 3,
        borderBottomColor: isGold ? '#8B6508' : '#374151',
        borderRightWidth: compact ? 1.5 : 2.5,
        borderRightColor: isGold ? '#B8860B' : '#4B5563',
        justifyContent: 'center',
        alignItems: 'center',
        shadowColor: '#000',
        shadowOffset: { width: 0, height: compact ? 1 : 2 },
        shadowOpacity: 0.3,
        shadowRadius: compact ? 2 : 3,
        elevation: compact ? 2 : 4,
        overflow: 'hidden',
        position: 'relative',
      }}
    >
      <View
        style={{
          position: 'absolute',
          top: -2,
          left: -4,
          right: 0,
          height: compact ? 7 : 10,
          backgroundColor: 'rgba(255, 255, 255, 0.45)',
          transform: [{ skewY: '-15deg' }],
        }}
      />
      <View
        style={{
          width: compact ? 31 : 40,
          height: compact ? 13 : 18,
          borderRadius: compact ? 2 : 3,
          borderWidth: 1,
          borderColor: isGold ? 'rgba(255, 255, 255, 0.75)' : 'rgba(255, 255, 255, 0.85)',
          justifyContent: 'center',
          alignItems: 'center',
          backgroundColor: isGold ? 'rgba(184, 134, 11, 0.25)' : 'rgba(75, 85, 99, 0.25)',
        }}
      >
        <Text
          numberOfLines={1}
          style={{
            fontSize: compact ? 6.2 : 7.5,
            fontWeight: '900',
            color: isGold ? '#4A2E00' : '#111827',
            letterSpacing: compact ? 0.15 : 0.3,
          }}
        >
          {isGold ? 'GOLD' : 'SILVER'}
        </Text>
      </View>
    </View>
  );
}
