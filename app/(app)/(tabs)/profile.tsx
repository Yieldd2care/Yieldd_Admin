import { useState, type ReactNode } from 'react';
import { Alert, Linking, Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import Constants from 'expo-constants';

import { Typography } from '../../../components/ui/Typography';
import { ProBadge } from '../../../components/app/ProLock';
import { Toggle } from '../../../components/ui/Toggle';
import { useSessionStore } from '../../../stores/useSessionStore';
import { useTeam } from '../../../hooks/useTeam';
import { useOrganization } from '../../../hooks/useOrganization';
import { useProGate } from '../../../hooks/usePlan';
import { useEntitlement } from '../../../hooks/useEntitlement';
import { describePlan } from '../../../lib/planText';
import { TrialBar } from '../../../components/app/TrialBar';
import { useTemplates } from '../../../hooks/useMessageTemplates';
import { SyncStatusRow } from '../../../components/shared/SyncIndicator';
import { TAB_BAR_HEIGHT } from '../../../components/app/TabBar';
import { openEmail } from '../../../lib/messaging';
import {
  BellIcon,
  ChevronRightIcon,
  DownloadIcon,
  FileIcon,
  LogoutIcon,
  MailIcon,
  RefreshIcon,
  StorageIcon,
  TagIcon,
  UsersIcon,
  WhatsAppIcon,
  InstagramIcon,
  FacebookIcon,
  LinkedInIcon,
} from '../../../components/ui/icons';
import { SOCIAL_ACCOUNTS } from '../../../lib/social';

const APP_VERSION = Constants.expoConfig?.version ?? '1.0.0';

/** The address already published on the website footer and the legal pages. */
const SUPPORT_EMAIL = 'care@yieldd.co';

/**
 * `locked` replaces the row's own `right` slot rather than sitting beside it.
 *
 * The right slot is always a count or a chevron — "3 members", "2 templates" —
 * and a count is a promise that the row will show you those things. On a plan
 * that cannot open it, the lock is the more truthful thing to put there, and
 * two marks competing for the same corner reads as clutter.
 */
function Row({
  icon,
  label,
  right,
  onPress,
  isLast,
  locked,
}: {
  icon: ReactNode;
  label: string;
  right?: ReactNode;
  onPress?: () => void;
  isLast?: boolean;
  locked?: boolean;
}) {
  return (
    <Pressable onPress={onPress} className={`flex-row items-center gap-3 py-[13px] ${isLast ? '' : 'border-b border-section'}`}>
      <View className={`w-8 h-8 rounded-[9px] bg-surface items-center justify-center ${locked ? 'opacity-60' : ''}`}>{icon}</View>
      {/* The label keeps its own width and the right slot gets what is left.
          It was the other way round: the label could shrink to nothing, so a
          long value ("Pharmaceuticals & Healthcare", "Synced 3 min ago · Sync
          now") stacked "Company category" one letter per line. A long value
          now ends in "…" instead. */}
      <Typography className={`text-[13.5px] font-semibold text-navy shrink-0 ${locked ? 'opacity-60' : ''}`}>{label}</Typography>
      <View className="flex-1 min-w-0 flex-row justify-end">{locked ? <ProBadge /> : right}</View>
    </Pressable>
  );
}

export default function ProfileScreen() {
  const user = useSessionStore((s) => s.user);
  const signOut = useSessionStore((s) => s.signOut);
  const updateProfile = useSessionStore((s) => s.updateProfile);
  const initial = user?.name?.trim()?.[0]?.toUpperCase() ?? 'Y';

  // The tab bar floats over this screen, so the list has to end above it.
  // 'Delete account' is the last row and was sitting underneath, unreachable.
  const insets = useSafeAreaInsets();

  const { data: organization } = useOrganization();
  // Was spelled out here, and was the only copy of the rule. Now that locks on
  // half a dozen screens ask the same question, it lives in one hook and this
  // screen reads it like everywhere else.
  const { lockedFor, gate } = useProGate();
  const { entitlement } = useEntitlement();
  const plan = entitlement ? describePlan(entitlement) : null;
  const seats = organization?.seats ?? 1;
  const companyCategory = organization?.category;

  const { data: whatsappTemplates } = useTemplates('whatsapp');
  const { data: emailTemplates } = useTemplates('email');
  const { data: teamMembers } = useTeam();
  const activeMemberCount = teamMembers?.filter((m) => m.status === 'active').length ?? 0;

  /**
   * The toggle shows what is actually stored, and writes it.
   *
   * It used to be `useState(true)` — it looked like a setting, turned off
   * happily, and forgot the moment the screen closed. The column
   * (`profiles.notifications_enabled`) had existed unused since 20260827130700.
   */
  const notifications = user?.notificationsEnabled ?? true;
  const [savingNotifications, setSavingNotifications] = useState(false);
  const toggleNotifications = async (next: boolean) => {
    if (savingNotifications) return;
    setSavingNotifications(true);
    const { error } = await updateProfile({ notificationsEnabled: next });
    setSavingNotifications(false);
    if (error) Alert.alert("Couldn't save that", error);
  };

  return (
    <SafeAreaView className="flex-1 bg-section" edges={['top']}>
      <View className="bg-white px-5 pt-[18px] pb-3">
        <Typography className="text-[26px] font-extrabold text-navy tracking-[-0.01em]">Settings</Typography>
      </View>

      <ScrollView
        contentContainerClassName="px-5 pt-[18px]"
        contentContainerStyle={{ paddingBottom: TAB_BAR_HEIGHT + insets.bottom + 24 }}
        showsVerticalScrollIndicator={false}
      >
        <View className="flex-row items-center gap-[14px] bg-white border border-hairline rounded-2xl p-4">
          <View className="w-[52px] h-[52px] rounded-2xl bg-gold items-center justify-center">
            <Typography className="text-[19px] font-extrabold text-navy">{initial}</Typography>
          </View>
          <View className="flex-1">
            <Typography className="text-[15px] font-bold text-navy">{user?.name ?? 'there'}</Typography>
            {/* Joined rather than interpolated. user.company is empty for an
                organisation nobody has named yet (lib/mappers/profile.ts), and
                interpolating it left a dangling "Admin · " with nothing after. */}
            <Typography className="text-[12px] text-slate mt-[2px]">
              {[
                user?.designation?.trim() || (user?.role === 'admin' ? 'Admin' : 'Sales rep'),
                user?.company,
              ]
                .filter(Boolean)
                .join(' · ')}
            </Typography>
          </View>
          {/*
            No chevron here on purpose (PENDING.md #5) — this block is who you
            are signed in as, not a link. An arrow promised a screen that does
            not exist.
          */}
        </View>

        {/*
          The organisation's real plan, as the server counts it (my_entitlement):
          "Free trial · 12 of 50 free leads used", or "Pro · 5 users · 320 of
          12,500 leads this year · renews …". Worded by lib/planText, so it
          says the same as the plans screen.
        */}
        <Pressable
          onPress={() => router.push('/(app)/(modals)/upgrade')}
          className="flex-row items-center gap-3 rounded-2xl px-[18px] py-4 mt-[14px]"
          style={{ backgroundColor: '#0B132B' }}
        >
          <View className="flex-1">
            <Typography className="text-[13.5px] font-bold text-white">
              {plan ? plan.title : 'Your plan'}
            </Typography>
            {/* Size AND line height through `style`. The class lost to
                Typography's 14.5px while the line height stayed 16, so the two
                lines overlapped and "Upgrade to keep capturing" lost the
                bottoms of its p and g. */}
            <Typography className="text-white/[0.55] mt-[2px]" style={{ fontSize: 12, lineHeight: 17 }}>
              {plan ? plan.detail : `${seats} ${seats === 1 ? 'user' : 'users'}`}
            </Typography>
            {plan?.trialUsed !== undefined ? (
              <View className="mt-[10px]">
                <TrialBar used={plan.trialUsed} tone="onDark" />
              </View>
            ) : null}
          </View>
          {plan?.action === 'upgrade' ? (
            <View className="bg-gold rounded-full px-[13px] py-[6px]">
              <Typography className="text-[11px] font-extrabold text-navy">Upgrade</Typography>
            </View>
          ) : entitlement?.paid ? (
            <View className="bg-gold rounded-full px-[10px] py-[4px]">
              <Typography className="text-[10.5px] font-extrabold text-navy" style={{ letterSpacing: 0.4 }}>
                {plan?.attention ? 'ACTION' : 'ACTIVE'}
              </Typography>
            </View>
          ) : null}
        </Pressable>

        <SectionLabel>Account</SectionLabel>
        <Card>
          <Row
            icon={<UsersIcon size={15} />}
            label="Team"
            locked={lockedFor('team')}
            right={<Typography className="text-[12px] font-semibold text-slate">{activeMemberCount} members</Typography>}
            onPress={() => {
              if (gate('team')) router.push('/(app)/settings/team');
            }}
          />
          <Row
            icon={<FileIcon color="#0B132B" />}
            label="Plan & billing"
            right={<ChevronRightIcon size={16} color="#97A3B8" strokeWidth={2} />}
            onPress={() => router.push('/(app)/(modals)/upgrade')}
            isLast
          />
        </Card>

        <SectionLabel>Business</SectionLabel>
        <Card>
          <Row
            icon={<WhatsAppIcon size={15} color="#25D366" />}
            label="WhatsApp template"
            right={
              <View className="flex-row items-center gap-[6px]">
                <Typography className="text-[12px] font-semibold text-slate">{whatsappTemplates?.length ?? 0}</Typography>
                <ChevronRightIcon size={16} color="#97A3B8" strokeWidth={2} />
              </View>
            }
            onPress={() => router.push('/(app)/settings/whatsapp-template')}
          />
          <Row
            icon={<MailIcon size={15} color="#0B132B" strokeWidth={1.75} />}
            label="Email template"
            right={
              <View className="flex-row items-center gap-[6px]">
                <Typography className="text-[12px] font-semibold text-slate">{emailTemplates?.length ?? 0}</Typography>
                <ChevronRightIcon size={16} color="#97A3B8" strokeWidth={2} />
              </View>
            }
            onPress={() => router.push('/(app)/settings/email-template')}
          />
          <Row
            icon={<TagIcon size={15} />}
            label="Company category"
            right={
              <View className="flex-row items-center gap-[6px] shrink">
                <Typography className="text-[12px] font-semibold text-slate shrink" numberOfLines={1}>
                  {companyCategory ?? 'Not set'}
                </Typography>
                <ChevronRightIcon size={16} color="#97A3B8" strokeWidth={2} />
              </View>
            }
            onPress={() => router.push('/(app)/settings/category')}
            isLast
          />
        </Card>

        <SectionLabel>Preferences</SectionLabel>
        <Card>
          <Row
            icon={<BellIcon size={15} />}
            label="Notifications"
            right={<Toggle value={notifications} onValueChange={(v) => void toggleNotifications(v)} />}
            isLast
          />
        </Card>

        <SectionLabel>Sync</SectionLabel>
        <Card>
          {/*
            Was a hardcoded green "Synced" and a "Sync now" label with no
            onPress — it looked like a button and did nothing, and it read
            "Synced" while captures sat queued on the device.
          */}
          <Row icon={<StorageIcon size={15} />} label="Sync status" right={<SyncStatusRow />} isLast />
        </Card>

        <SectionLabel>Data</SectionLabel>
        <Card>
          <Row
            icon={<DownloadIcon size={15} />}
            label="Export leads"
            right={<ChevronRightIcon size={16} color="#97A3B8" strokeWidth={2} />}
            onPress={() => router.push('/(app)/settings/export')}
            isLast
          />
        </Card>

        <SectionLabel>General</SectionLabel>
        <Card>
          <Row
            icon={<FileIcon color="#0B132B" />}
            label="Privacy policy"
            right={<ChevronRightIcon size={16} color="#97A3B8" strokeWidth={2} />}
            onPress={() => Linking.openURL('https://yieldd.co/privacy')}
          />
          <Row
            icon={<FileIcon color="#0B132B" />}
            label="Terms of service"
            right={<ChevronRightIcon size={16} color="#97A3B8" strokeWidth={2} />}
            onPress={() => Linking.openURL('https://yieldd.co/terms')}
          />
          {/*
            Version only, with no "Check now".
            The old row waited 900ms and then said "You're up to date" no matter
            what — it could not have known, because expo-updates is not installed
            and there is no update channel to ask. A button that always returns
            the same reassuring answer is worse than no button. Add it back with
            expo-updates if OTA updates are ever set up.
          */}
          <Row
            icon={<RefreshIcon size={15} />}
            label="Version"
            right={<Typography className="text-[12px] font-semibold text-slate">v{APP_VERSION}</Typography>}
            isLast
          />
        </Card>

        <SectionLabel>Support</SectionLabel>
        <Card>
          {/*
            care@yieldd.co — the address already published on the website
            footer, the legal pages and the privacy policy, so support is not
            being pointed somewhere new.

            The account details are pre-filled into the body because the first
            thing support asks is "which account?", and a rep at a stall should
            not have to hunt for it. Email rather than WhatsApp by your call:
            it works for someone without WhatsApp and needs no number published.
          */}
          <Row
            icon={<MailIcon size={15} color="#0B132B" strokeWidth={1.75} />}
            label="Email support"
            right={
              <View className="flex-row items-center gap-[6px]">
                <Typography className="text-[12px] font-semibold text-slate">care@yieldd.co</Typography>
                <ChevronRightIcon size={16} color="#97A3B8" strokeWidth={2} />
              </View>
            }
            onPress={async () => {
              const outcome = await openEmail(
                SUPPORT_EMAIL,
                'Yieldd support',
                `\n\n---\nSo we can find your account, please leave this below:\n` +
                  `Name: ${user?.name ?? '-'}\n` +
                  `Company: ${user?.company || '-'}\n` +
                  `Email: ${user?.email ?? '-'}\n` +
                  `Plan: ${plan ? `${plan.title} (${plan.detail})` : '-'}\n` +
                  `App version: ${APP_VERSION}\n`
              );
              if (!outcome.ok) {
                Alert.alert('No mail app', `Write to ${SUPPORT_EMAIL} and we'll pick it up.`);
              }
            }}
            isLast
          />
        </Card>

        <SectionLabel>Follow Yieldd</SectionLabel>
        {/*
          Icons alone, no labels — the marks carry the name. `accessibilityLabel`
          is doing the work a visible word would otherwise do, so a screen reader
          does not read out three unnamed buttons.
        */}
        <View className="flex-row items-center gap-[10px]">
          {SOCIAL_ACCOUNTS.map((account) => {
            const Icon =
              account.key === 'instagram'
                ? InstagramIcon
                : account.key === 'facebook'
                  ? FacebookIcon
                  : LinkedInIcon;

            return (
              <Pressable
                key={account.key}
                accessibilityRole="link"
                accessibilityLabel={`Yieldd on ${account.label}`}
                // Opens the browser or the installed app, whichever the OS
                // prefers. A failure is worth saying out loud rather than
                // leaving as a tap that appears to do nothing.
                onPress={() => {
                  Linking.openURL(account.url).catch(() =>
                    Alert.alert('Could not open', account.url)
                  );
                }}
                className="w-12 h-12 rounded-2xl bg-white border border-hairline items-center justify-center active:opacity-70"
              >
                <Icon size={19} color="#0B132B" />
              </Pressable>
            );
          })}
        </View>

        <Pressable onPress={signOut} className="flex-row items-center gap-3 bg-white border border-hairline rounded-2xl px-4 py-[14px] mt-[22px]">
          <LogoutIcon />
          <Typography className="text-[13.5px] font-bold text-[#C23B3B]">Log out</Typography>
        </Pressable>

        {/*
          Both stores require account deletion to be reachable inside the app,
          not only by writing in. Deliberately plain and last — it belongs
          nowhere near the rows people tap to change their name, and the screen
          it opens explains the damage before anything happens.
        */}
        <Pressable
          onPress={() => router.push('/(app)/settings/delete-account')}
          className="items-center py-4 mt-2"
        >
          <Typography className="text-[13px] font-semibold text-slate underline">
            Delete account
          </Typography>
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}

function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <Typography className="text-[10.5px] font-bold tracking-[0.12em] text-slate mt-[22px] mb-[10px] px-[2px]" style={{ textTransform: 'uppercase' }}>
      {children}
    </Typography>
  );
}

function Card({ children }: { children: ReactNode }) {
  return <View className="bg-white border border-hairline rounded-2xl px-4">{children}</View>;
}
