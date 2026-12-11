/**
 * The business behind Yieldd, exactly as it stands on the GST registration
 * certificate.
 *
 * Meta's business verification compares the website against that certificate
 * and against what was typed into Meta, so these values are copied from the
 * certificate rather than paraphrased. Change them here only when the
 * certificate changes.
 *
 * Growth Saga is a proprietorship, so its registered legal name is the
 * proprietor's personal name. The owner does not want that name on the
 * website, so it is deliberately left out: the site names the business by its
 * trade name, and the GSTIN ties it to the registration. Never "Growth Saga
 * Pvt Ltd" either; it is not a company.
 *
 * Read by the website footer and the privacy and terms pages. The footer
 * deliberately shows no street address; the full address appears only on the
 * legal pages.
 */
export const COMPANY = {
  tradeName: 'Growth Saga',
  constitution: 'proprietorship',
  gstin: '24AHHPA6524B1Z1',
  addressLines: [
    'Flat A-1002, Shyam Palace, VIP Road',
    'Nr. Shrungar Residency, Vesu',
    'Surat, Gujarat 395007, India',
  ],
  /** The number entered in Meta. Shown on the legal pages only, not the footer. */
  phone: '+91 98790 72217' as string | null,
  email: 'care@yieldd.co',
  /**
   * The footer's WhatsApp icon. A different number from `phone`: this one is
   * on the WhatsApp Business dashboard, where the team picks up the chat. The
   * same link is on growthsaga.co, so the greeting names Growth Saga.
   */
  whatsappUrl:
    'https://wa.me/919725525999?text=Hi%20Growth%20Saga%2C%20I%20came%20across%20your%20website%20and%20would%20like%20to%20know%20more%20about%20your%20services.',
} as const;
