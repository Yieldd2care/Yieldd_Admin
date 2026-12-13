import { View } from 'react-native';

/**
 * How much of the free trial is used, as a thin bar under "40 of 50 free leads
 * left". Decided 2026-12-13 as the trial's one visual, in the two places the
 * trial is described: the Settings plan card and the plans screen.
 *
 * Widths and colours are plain `style`, not classes. The fill changes width as
 * leads are saved, and a class list that changes after the first render is the
 * NativeWind trap in AGENTS.md.
 */
export function TrialBar({ used, tone }: { used: number; tone: 'onDark' | 'onLight' }) {
  const pct = Math.round(Math.min(Math.max(used, 0), 1) * 100);
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: 100, now: pct }}
      style={{
        height: 6,
        borderRadius: 3,
        overflow: 'hidden',
        backgroundColor: tone === 'onDark' ? 'rgba(255,255,255,0.16)' : '#EEF1F7',
      }}
    >
      <View style={{ width: `${pct}%`, height: 6, borderRadius: 3, backgroundColor: '#F4B000' }} />
    </View>
  );
}
