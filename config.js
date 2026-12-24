/* Spellbound Chess settings.
   To turn on the shared online ladder, paste your Supabase Project URL and Publishable key below.
   The publishable key (starts with sb_publishable_) is meant to be public: supabase.sql only lets it
   read and add game rows. Never put a secret key (sb_secret_...) or service_role key here.
   Leave both empty to keep scores in each player's browser. */
window.SB_CONFIG = {
  supabaseUrl: 'https://tudopqkstyfvczkqznfr.supabase.co',      // e.g. 'https://abcdefghijklmnop.supabase.co'
  supabaseAnonKey: 'sb_publishable_zT-gV7iMkd6PRbAbU0WGGA_MJBMTk5K',  // your Publishable key, e.g. 'sb_publishable_...'
  // v1.12.0: the public half of the notification key (the private half lives only in Supabase's Edge Function secrets)
  vapidPublicKey: 'BJorBkruPRyUDPk3Q9LRrwwRkUWVft4EVqWvxWxOIS0FcfpUFGssn_wGEgjWh-W8wPRqV7KaPLdKwgVKVOnk3bQ',
  appVersion: '1.13.3',
};
