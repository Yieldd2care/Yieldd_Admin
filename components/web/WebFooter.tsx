import type { ComponentProps, ComponentType } from 'react';
import { Linking, Pressable, Text, View } from 'react-native';
import { router } from 'expo-router';
import Svg, { Path } from 'react-native-svg';

import { FOCUS } from './primitives/focus';
import { BrandLockup } from '../ui/BrandLockup';
import { FacebookIcon, InstagramIcon, LinkedInIcon, WhatsAppIcon } from '../ui/icons';
import { DEMO_BOOKING_URL } from '../../lib/booking';
import { COMPANY } from '../../lib/company';
import { SOCIAL_ACCOUNTS } from '../../lib/social';

/**
 * The footer.
 *
 * Keeps the brand lockup — this is a navy surface, which is the one place the
 * white-wordmark asset in assets/brand is correct.
 *
 * The chip row above the columns is the reference's; the social row is
 * Yieldd's own and the reference has no equivalent, so it stays.
 */

const TOPIC_CHIPS = [
  'Card scan',
  'Voice notes',
  'Offline capture',
  'Duplicate check',
  'Lead scoring',
  'WhatsApp follow-up',
  'Event ROI',
  'Excel export',
];

const PRODUCT_LINKS = ['How it works', 'Features', 'Event ROI', 'Industries', 'FAQ', 'Sign in'];
const COMPANY_LINKS = ['About Yieldd', 'Book a demo', 'Privacy policy', 'Terms of use'];

/**
 * Labels that are sections of the landing page, keyed the same way as the
 * nav's links. "About Yieldd" has no page of its own, so it goes to the hero,
 * which is the part of the site that says what Yieldd is.
 */
const SECTION_TARGETS: Record<string, string> = {
  'How it works': 'how',
  Features: 'features',
  'Event ROI': 'roi',
  Industries: 'industries',
  FAQ: 'faq',
  'About Yieldd': 'top',
};

/**
 * Where each other footer label goes. Never point one at a URL that would 404
 * — a legal link that 404s is an App Store rejection under 5.1.1, and was one
 * until the privacy and terms pages were added.
 */
const LINK_TARGETS: Record<string, string> = {
  'Sign in': '/(auth)',
  'Book a demo': DEMO_BOOKING_URL,
};

/**
 * The legal pages are plain HTML files in public/, not routes of this app (they
 * have to read with JavaScript off). So they are real anchors that load the page,
 * never router.push — the router has no such route and would show Not Found.
 */
const PAGE_TARGETS: Record<string, string> = {
  'Privacy policy': '/privacy',
  'Terms of use': '/terms',
};

/** react-native-web renders a Text with `href` as a real `<a>`; RN's types omit the prop. */
const AnchorText = Text as unknown as ComponentType<ComponentProps<typeof Text> & { href: string }>;

/** An outside page opens in a new tab; our own pages stay in this one. */
function openTarget(target: string) {
  if (target.startsWith('https://')) {
    void Linking.openURL(target);
  } else {
    router.push(target);
  }
}

const BODY = '[font-family:Figtree,system-ui,sans-serif]';

function FooterLink({ label, onNavigate }: { label: string; onNavigate: (key: string) => void }) {
  const page = PAGE_TARGETS[label];
  if (page) {
    return (
      <AnchorText
        href={page}
        className={`${BODY} ${FOCUS} text-[14px] text-white/[0.70] hover:text-white transition-colors duration-200`}
      >
        {label}
      </AnchorText>
    );
  }

  const section = SECTION_TARGETS[label];
  const target = LINK_TARGETS[label];
  const onPress = section
    ? () => onNavigate(section)
    : target
      ? () => openTarget(target)
      : undefined;
  return (
    <Pressable
      onPress={onPress}
      className={onPress ? FOCUS : undefined}
      accessibilityRole={onPress ? 'link' : undefined}
    >
      <Text
        className={`${BODY} text-[14px] text-white/[0.70] hover:text-white transition-colors duration-200`}
      >
        {label}
      </Text>
    </Pressable>
  );
}

function FooterColumn({
  title,
  links,
  onNavigate,
}: {
  title: string;
  links: string[];
  onNavigate: (key: string) => void;
}) {
  return (
    <View className="flex-1 min-w-[140px]">
      <Text
        className={`${BODY} [font-weight:800] text-[11.5px] tracking-[0.1em] uppercase text-white/[0.45]`}
      >
        {title}
      </Text>
      <View className="gap-[11px] mt-[18px]">
        {links.map((l) => (
          <FooterLink key={l} label={l} onNavigate={onNavigate} />
        ))}
      </View>
    </View>
  );
}

function PlayBadge() {
  return (
    <Pressable
      className={`flex-row items-center gap-[11px] mt-3 px-4 py-[10px] border border-white/[0.28] rounded-md bg-white/[0.04] hover:border-gold hover:bg-gold/[0.08] transition-all duration-200 ${FOCUS}`}
    >
      <Svg width={22} height={24} viewBox="0 0 24 26">
        <Path d="M2.3 1.1a1.9 1.9 0 0 0-.6 1.4v21a1.9 1.9 0 0 0 .6 1.4l11-11.9z" fill="#F4B000" />
        <Path d="M2.3 1.1 15.5 8.6l-2.2 4.4z" fill="#FFFFFF" opacity={0.9} />
        <Path d="M2.3 24.9 13.3 13l2.2 4.4z" fill="#FFFFFF" opacity={0.55} />
        <Path d="M15.5 8.6l6.3 3.6a1.5 1.5 0 0 1 0 2.6l-6.3 3.6-2.2-4.4z" fill="#FFC53D" />
      </Svg>
      <View>
        <Text
          className={`${BODY} [font-weight:600] text-[9.5px] tracking-[0.14em] text-white/[0.75]`}
        >
          GET IT ON
        </Text>
        <Text className={`${BODY} [font-weight:700] text-[15px] text-white mt-px`}>
          Google Play
        </Text>
      </View>
    </Pressable>
  );
}

/**
 * The social accounts, as icon buttons.
 *
 * `Linking.openURL` rather than an anchor, because this footer renders through
 * react-native-web and the same component is used on the legal pages. A real
 * new tab is what people expect from a footer icon, and `_blank` is what
 * openURL gives on web.
 *
 * WhatsApp sits at the end of the row but is not one of SOCIAL_ACCOUNTS: it is
 * a chat with the team, not a profile, and the app's Settings screen reads that
 * list too.
 */
const SOCIAL_BUTTON = `w-10 h-10 rounded-full border border-white/[0.28] bg-white/[0.04] items-center justify-center hover:border-gold hover:bg-gold/[0.10] transition-all duration-200 ${FOCUS}`;

function SocialRow() {
  return (
    <View className="flex-row items-center gap-3 mt-5">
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
            onPress={() => void Linking.openURL(account.url)}
            // `aria-label` because the button has no text — a screen reader
            // otherwise announces three unlabelled buttons in a row.
            aria-label={`Yieldd on ${account.label}`}
            className={SOCIAL_BUTTON}
          >
            <Icon size={17} color="#FFFFFF" />
          </Pressable>
        );
      })}
      <Pressable
        onPress={() => void Linking.openURL(COMPANY.whatsappUrl)}
        aria-label="Chat with us on WhatsApp"
        className={SOCIAL_BUTTON}
      >
        <WhatsAppIcon size={17} color="#FFFFFF" />
      </Pressable>
    </View>
  );
}

interface Props {
  onLogoPress?: () => void;
  /**
   * Scrolls the landing page to a section. The legal pages have no sections,
   * so without it a section link goes home instead, as their nav does.
   */
  onNavigate?: (key: string) => void;
}

const goHome = () => router.push('/(web)');

export function WebFooter({ onLogoPress, onNavigate = goHome }: Props) {
  // Computed, not written down. A hardcoded year is correct for exactly one
  // year and then quietly wrong on every page of the site.
  const year = new Date().getFullYear();

  return (
    <View className="bg-navy border-t border-white/[0.12]">
      <View className="max-w-[1200px] w-full mx-auto px-5 md:px-8 pt-14">
        <View className="flex-row flex-wrap justify-center gap-[8px]">
          {TOPIC_CHIPS.map((chip) => (
            <View
              key={chip}
              className="rounded-full bg-white/[0.07] border border-white/[0.10] px-[13px] py-[7px]"
            >
              <Text className={`${BODY} [font-weight:600] text-[12px] text-white/[0.72]`}>
                {chip}
              </Text>
            </View>
          ))}
        </View>
      </View>

      <View className="max-w-[1200px] w-full mx-auto px-5 md:px-8 pt-12 pb-10 flex-col md:flex-row gap-10 md:gap-12">
        <View className="flex-1 md:max-w-[280px]">
          <Pressable onPress={onLogoPress} className={FOCUS}>
            <BrandLockup size="md" />
          </Pressable>
          <Text className={`${BODY} text-[15px] leading-[1.7] text-white/[0.70] mt-[18px]`}>
            Lead capture, enrichment and follow-up for teams that sell at exhibitions and in the
            field.
          </Text>
          <Text
            className={`${BODY} [font-weight:600] text-[11.5px] tracking-[0.14em] text-white/[0.55] mt-4`}
          >
            IOS · ANDROID · WEB
          </Text>
          <SocialRow />
        </View>

        <FooterColumn title="Product" links={PRODUCT_LINKS} onNavigate={onNavigate} />
        <FooterColumn title="Company" links={COMPANY_LINKS} onNavigate={onNavigate} />

        <View className="flex-1 min-w-[160px]">
          <Text
            className={`${BODY} [font-weight:800] text-[11.5px] tracking-[0.1em] uppercase text-white/[0.45]`}
          >
            Contact
          </Text>
          <View className="gap-[14px] mt-[18px]">
            <View>
              <Text className={`${BODY} text-[12.5px] text-white/[0.70]`}>Support and sales</Text>
              <Text className={`${BODY} [font-weight:600] text-[16px] text-gold`}>
                care@yieldd.co
              </Text>
            </View>
            <View className="pt-[6px]">
              <Text
                className={`${BODY} [font-weight:600] text-[15px] leading-[1.45] text-white`}
              >
                Find Yieldd on Google Play
              </Text>
              <PlayBadge />
              <Text className={`${BODY} text-[12.5px] text-white/[0.70] mt-[10px]`}>
                iOS coming shortly
              </Text>
            </View>
          </View>
        </View>
      </View>

      <View className="border-t border-white/[0.12]">
        <View className="max-w-[1200px] w-full mx-auto px-5 md:px-8 py-[22px] flex-col md:flex-row items-center justify-between gap-5">
          {/* The legal name and GSTIN tie Yieldd to the registered business for
              anyone verifying it (Meta's business verification, among others).
              The street address is kept to the legal pages on purpose. */}
          <View className="flex-shrink gap-[6px]">
            <Text className={`${BODY} text-[12.5px] leading-[1.6] text-white/[0.55] text-center md:text-left`}>
              Yieldd is a product of {COMPANY.tradeName} · GSTIN {COMPANY.gstin}
            </Text>
            <Text className={`${BODY} text-[12.5px] text-white/[0.55] text-center md:text-left`}>
              © {year} {COMPANY.tradeName}. All rights reserved.
            </Text>
          </View>
          <Text className={`${BODY} text-[12.5px] text-white/[0.55]`}>care@yieldd.co</Text>
        </View>
      </View>
    </View>
  );
}
