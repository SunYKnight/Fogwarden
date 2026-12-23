import { describe, expect, it } from 'vitest';
import { noPlayerFeatures } from '@/core/model';
import { featureSummary, PLAYER_FEATURES } from './playerFeatureList';

describe('PLAYER_FEATURES', () => {
  it('has one line per campaign switch', () => {
    expect(PLAYER_FEATURES.map((line) => line.key).sort()).toEqual(Object.keys(noPlayerFeatures()).sort());
  });
});

describe('featureSummary', () => {
  it('is empty while every switch is off', () => {
    expect(featureSummary(noPlayerFeatures())).toEqual([]);
  });

  it('names the switches that are on in list order and marks the ones the DM accepts', () => {
    const features = { ...noPlayerFeatures(), chat: true, sheets: true, sheetEdits: 'approve' as const };
    expect(featureSummary(features)).toEqual([
      'Full character sheet',
      'Change HP, slots and items (you accept)',
      'Chat',
    ]);
    expect(featureSummary({ ...features, sheetEdits: 'auto' })).toContain('Change HP, slots and items');
  });
});
