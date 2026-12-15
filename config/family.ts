/**
 * NEEDS CLINICIAN REVIEW — Family Plan timing defaults.
 *
 * The check-in deadline is when a child's phone starts warning that the parent has not tapped "I'm fine today".
 * It is a placeholder chosen for a typical morning routine; the parent can change it on their own phone. A clinician
 * (and families) should review the default before real use. Relay limits below are technical, not clinical.
 */

/** Default daily check-in deadline (24-hour "HH:MM", phone's local time). The parent can change it. */
export const CHECKIN_DEADLINE_DEFAULT = '10:00';

/** Most devices in one family, counting the parent's phone. */
export const FAMILY_MAX_DEVICES = 5;

/** Encrypted items wait on the relay at most this long (then they are deleted even if not received). */
export const RELAY_TTL_SECONDS = 7 * 24 * 60 * 60;

/** A device that asked to join but was not approved is forgotten after this long. */
export const PENDING_DEVICE_TTL_SECONDS = 24 * 60 * 60;

/** A 6-word pairing code works for this long and only once. */
export const PAIR_CODE_TTL_SECONDS = 10 * 60;

/** Largest ciphertext per item, in bytes. Voice reminders and shared plates (with an optional photo) get the audio limit. */
export const RELAY_SIZE_LIMITS = { text: 16 * 1024, audio: 600 * 1024 } as const;

/** Requests per device per minute (relay abuse protection; not health data). */
export const RELAY_RATE_LIMITS = { send: 20, read: 60, manage: 30, join: 10 } as const;

/** How often an open app checks the relay when push is not available. */
export const FAMILY_POLL_MS = 10_000;

/** Longest voice reminder a family member can record, in seconds. */
export const VOICE_MAX_SECONDS = 20;

/** Most voice reminders kept on the parent's phone (the oldest is replaced). */
export const VOICE_MAX_REMINDERS = 12;

/** Telegram alerts (opt-in, plain text through n8n and Telegram): at most this many family members. */
export const TELEGRAM_MAX_CONTACTS = 3;

/** A Telegram link code works once, for this long; the linked chat id waits on the server at most this long. */
export const TELEGRAM_CODE_TTL_SECONDS = 10 * 60;

/** Telegram alerts per phone: at most 3 an hour, and 1 per event (999 / low sugar) every 10 minutes. */
export const TELEGRAM_ALERT_LIMITS = { perHour: 3, perEventSeconds: 10 * 60 } as const;

/** Signed requests between Nirapod and n8n are refused if their timestamp is older (or newer) than this. */
export const SIGNATURE_MAX_AGE_SECONDS = 5 * 60;

/** Plate photos shared with the family are downscaled to fit this many pixels on the longest side (JPEG). */
export const PLATE_PHOTO_MAX_PX = 640;

/** Largest plate photo shared with the family, in bytes of JPEG (well under the relay's media limit). */
export const PLATE_PHOTO_MAX_BYTES = 300 * 1024;

/** Most pending remote-setup proposals kept on the parent's phone, and plate shares kept on a child's phone. */
export const REMOTE_MAX_PENDING = 10;
export const PLATE_MAX_KEPT = 5;
