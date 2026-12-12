import type { ReactElement } from 'react';
import { Pressable, View } from 'react-native';

import { BuildingIcon, ProfileIcon } from '../ui/icons';
import { Typography } from '../ui/Typography';

export type LeadFormTab = 'person' | 'company';

interface Props {
  tab: LeadFormTab;
  onChange: (tab: LeadFormTab) => void;
}

/**
 * Person info / Company info, as two cards the rep picks between.
 *
 * The two groups used to be stacked, one long scroll with a heading notched
 * into each panel. That put the company's landline four screens below the
 * person's name and made the form feel like a questionnaire. Splitting them
 * means the rep only ever sees the half they are filling.
 *
 * Deliberately the same control as `components/auth/AuthTabs.tsx` — a pill
 * track with the selected tab filled in gold — because the app already teaches
 * that shape on the very first screen anyone sees. The colours differ only
 * because this one sits on a light background and that one sits on navy.
 *
 * Each tab carries its own glyph rather than a count of filled fields. A number
 * on a tab reads as a quantity the rep has to act on; the head and the building
 * just say which half of the form this is.
 */
export function FormTabs({ tab, onChange }: Props) {
  const isPerson = tab === 'person';

  return (
    <View className="flex-row gap-[3px] bg-surface rounded-full p-[4px]">
      <Tab
        label="Person info"
        Icon={ProfileIcon}
        active={isPerson}
        onPress={() => onChange('person')}
      />
      <Tab
        label="Company info"
        Icon={BuildingIcon}
        active={!isPerson}
        onPress={() => onChange('company')}
      />
    </View>
  );
}

function Tab({
  label,
  Icon,
  active,
  onPress,
}: {
  label: string;
  Icon: (props: { size?: number; color?: string; strokeWidth?: number }) => ReactElement;
  active: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="tab"
      accessibilityState={{ selected: active }}
      accessibilityLabel={label}
      // Only the background and text colours change between the two states.
      // No shadow, no transform, no pseudo-class appearing on one branch only:
      // this control re-renders on every tap, and a class list that gains its
      // first variable-backed utility mid-life is what makes NativeWind throw
      // the bogus "Couldn't find a navigation context" screen — see AGENTS.md.
      className={`flex-1 flex-row items-center justify-center gap-[6px] py-[11px] rounded-full ${
        active ? 'bg-gold' : 'bg-surface'
      }`}
    >
      {/* The icon takes its colour from a prop, not a class, which keeps the
          two branches' class lists identical — see the note above. */}
      <Icon size={15} color={active ? '#0B132B' : '#5A6B87'} strokeWidth={1.9} />
      <Typography className={`text-[13px] font-bold ${active ? 'text-navy' : 'text-slate'}`}>
        {label}
      </Typography>
    </Pressable>
  );
}
