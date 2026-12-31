// Where accounts are kept. Both values are meant to be public: what protects the records are the
// rules in supabase/schema.sql. The secret key of the project must never be put here.
// Without a url there are no accounts, and everything stays in the browser.

export const SUPABASE = {
  url: 'https://bsvqrtkccgdfriubtvpn.supabase.co',
  key: 'sb_publishable_WA0usFANp4gWWLVigp6jAA_b65uVvn9',
};
