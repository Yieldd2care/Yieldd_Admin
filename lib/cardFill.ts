import type { ScannedCard } from './api/cardScan';
import type { LeadPatch } from './api/leads';

/** The lead fields a card reading can fill. */
type Fillable = {
  name?: string;
  company?: string;
  phone?: string;
  email?: string;
  designation?: string;
  extraPhones?: string[];
  extraEmails?: string[];
  extraDesignations?: string[];
  companyLandline?: string;
  companyWebsite?: string;
  companyAddress?: string;
  branchAddress?: string;
};

/**
 * What a re-read of a card adds to a lead that already exists.
 *
 * Only ever fills blanks. If the rep has already typed a name in, that wins.
 * Lists are taken whole or not at all, never merged: merging would resurrect a
 * number the rep had deleted.
 *
 * Shared by "Read the card again" on the lead screen and by the automatic
 * re-read once a plan reopens (useLeadsStore.retryPlanBlocked), so the two can
 * never disagree about whose correction wins. Returns only the keys that move —
 * the rule lib/leadEdit.ts exists to enforce.
 */
export function patchFromScan(lead: Fillable, f: ScannedCard): LeadPatch {
  const fill = (current: string | undefined, next: string | null) =>
    current?.trim() ? undefined : (next ?? undefined);
  const fillList = (current: string[] | undefined, next: string[]) =>
    current && current.length > 0 ? undefined : (next.length > 0 ? next : undefined);

  const patch = {
    name: fill(lead.name, f.fullName),
    company: fill(lead.company, f.company),
    phone: fill(lead.phone, f.phone),
    email: fill(lead.email, f.email),
    designation: fill(lead.designation, f.designation),
    extraPhones: fillList(lead.extraPhones, f.extraPhones),
    extraEmails: fillList(lead.extraEmails, f.extraEmails),
    extraDesignations: fillList(lead.extraDesignations, f.extraDesignations),
    companyLandline: fill(lead.companyLandline, f.companyLandline),
    companyWebsite: fill(lead.companyWebsite, f.companyWebsite),
    companyAddress: fill(lead.companyAddress, f.companyAddress),
    branchAddress: fill(lead.branchAddress, f.branchAddress),
    extractionStatus: 'completed' as const,
  };
  return Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) as LeadPatch;
}
