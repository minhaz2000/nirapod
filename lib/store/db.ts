import Dexie, { type EntityTable } from 'dexie';
import type { GlucoseUnit } from '@/lib/rules/glucose';

/**
 * All user data lives on the device only (IndexedDB). No accounts, nothing on the server.
 * "Delete all my data" (Settings) deletes this whole database.
 * Family mode: every record carries a personId; 'me' is the phone's owner.
 */

export const ME = 'me';

export interface Profile {
  /** Person id: 'me' or a family member's id. */
  id: string;
  name?: string;
  relation?: string;
  createdAt: number;
  /** Allergy names as typed by the user (ingredient, brand or group such as "penicillin"). */
  allergies?: string[];
  pregnant?: boolean;
}

export interface MealFood {
  modelClass: string;
  grams: number;
  carbs: number;
  source: 'model' | 'added';
  confidence: number | null;
  correction: 'less' | 'right' | 'more';
}

export interface Meal {
  id?: number;
  personId: string;
  takenAt: number;
  foods: MealFood[];
  carbs: number;
  signal: 'green' | 'amber' | 'red';
  baseSignal: 'green' | 'amber' | 'red';
  adjusted: 'stricter' | 'relaxed' | null;
  mainFood: string | null;
  suggestion: string;
  demo?: boolean;
}

export type GlucoseKind = 'fasting' | 'twoHour' | 'beforeMeal' | 'random';

export interface GlucoseReading {
  id?: number;
  personId: string;
  takenAt: number;
  /** Always stored in mmol/L. */
  mmol: number;
  kind: GlucoseKind;
  mealId?: number;
  demo?: boolean;
}

export interface SavedPrescription {
  id?: number;
  savedAt: number;
  /** Confirmed by the user (handwriting must be confirmed — safety rule 7). */
  confirmed: boolean;
  items: Array<{ brand: string; generic?: string; dose?: string }>;
  doctorDiagnosis?: string;
}

export interface DiabetesProfile {
  /** Person id. */
  id: string;
  onboardedAt: number;
  /** Photo of the prescription as proof of diagnosis; never leaves the phone. */
  proofPhoto?: Blob;
  fastingMmol: number;
  fastingAt: number;
  hba1c?: number | null;
  plateDiameterCm: number;
}

export interface MedicinePlan {
  id?: number;
  personId: string;
  brand: string;
  generic: string | null;
  strength: string;
  /** As written on the prescription, e.g. "1+0+1". Shown, never changed by the app. */
  instructions: string;
  /** Dose times, "HH:MM". */
  times: string[];
  startDate: number;
  /** Optional last day (ms). */
  endDate?: number | null;
  source: 'prescription' | 'manual';
  active: boolean;
  demo?: boolean;
  /** Pills in hand as entered by the user; each dose marked taken lowers it (lib/care/refill.ts). */
  pillsLeft?: number | null;
  /** Pills taken each time, as entered by the user (default 1). Only used for counting. */
  pillsPerDose?: number;
  /** When the "running low" alert was shown for the current count (cleared when a new count is entered). */
  refillAlertedAt?: number | null;
}

export interface DoseLog {
  id?: number;
  personId: string;
  medicineId: number;
  /** Scheduled time (ms). */
  dueAt: number;
  status: 'taken' | 'missed';
  recordedAt: number;
  demo?: boolean;
}

export interface Checkup {
  /** `${personId}:${type}` */
  id: string;
  personId: string;
  type: string;
  intervalMonths: number;
  lastDone?: number | null;
}

export interface ReminderSettings {
  /** Person id. */
  id: string;
  meals: { enabled: boolean; breakfast: string; lunch: string; dinner: string };
  walkAfterMeals: boolean;
  medicines: boolean;
  checkups: boolean;
}

export interface Settings {
  id: 'settings';
  glucoseUnit: GlucoseUnit;
  demoMode: boolean;
  /** Diabetes Companion trial start (ms since epoch), set at first use. */
  trialStart?: number;
  /** Family mode: whose data is shown. */
  activePersonId?: string;
  /** Simple mode: larger text and buttons, read-aloud where a voice exists. Set here or (Family Plan) by accepting a proposal. */
  simpleMode?: boolean;
  /**
   * Family Plan demo login: a name and a role, on this phone only. NOT authentication (no password yet); it only
   * chooses which Family screen this phone shows. "Delete all my data" clears it.
   */
  familyLogin?: { name: string; role: 'parent' | 'child'; at: number };
  /** "Log out / change role" was tapped: show the login even on a paired phone. */
  familyLoggedOut?: boolean;
}

/** Family Plan: a voice reminder recorded by a family member, kept on the parent's phone only. */
export interface VoiceReminder {
  /** Reminder id chosen by the sender. */
  id: string;
  /** Sender's device id (in the family) and the name the parent approved. */
  from: string;
  fromName: string;
  /** Daily time, "HH:MM". */
  time: string;
  kind: import('@/lib/family/voice').VoiceKind;
  mime: string;
  seconds: number;
  audio: Blob;
  receivedAt: number;
  active: boolean;
  /** 'now' / 'once' messages (missing = a daily reminder); 'once' plays at playAt. */
  mode?: import('@/lib/family/voice').VoiceMode;
  playAt?: number;
  /** When it was played on this phone (one-off messages play once). */
  playedAt?: number;
  /** Random relay item id it arrived in (a notification tap opens it). */
  itemId?: string;
}

/** Telegram alert (opt-in, plain text through n8n and Telegram) — settings and linked chats, on this phone only. */
export interface TelegramSettings {
  id: 'telegram';
  /** "Also alert on Telegram": off until the user turns it on. */
  enabled: boolean;
  /** Name shown in the message, as the user typed it (redacted again on the server). */
  displayName: string;
  /** Random id for rate limiting on the server (not linked to the person). */
  deviceKey: string;
  shareLocation: boolean;
  contacts: Array<{ chatId: string; firstName: string; linkedAt: number }>;
}

/** One message of the Nirapod Assistant chat, kept only on this phone (no photos are stored). */
export interface ChatMessage {
  id?: number;
  at: number;
  role: 'user' | 'assistant';
  text: string;
  /** Cards shown with the message (server cards and local photo-result cards), as plain JSON. */
  cards?: unknown[];
  sources?: Array<{ title: string; uri: string }>;
  /** Verified photo results this message added to the conversation (pack, confirmed prescription, report). */
  context?: unknown;
  source?: 'ai' | 'template' | 'safety' | 'local';
}


export class NirapodDB extends Dexie {
  profile!: EntityTable<Profile, 'id'>;
  meals!: EntityTable<Meal, 'id'>;
  glucose!: EntityTable<GlucoseReading, 'id'>;
  prescriptions!: EntityTable<SavedPrescription, 'id'>;
  settings!: EntityTable<Settings, 'id'>;
  diabetes!: EntityTable<DiabetesProfile, 'id'>;
  medicines!: EntityTable<MedicinePlan, 'id'>;
  doses!: EntityTable<DoseLog, 'id'>;
  checkups!: EntityTable<Checkup, 'id'>;
  reminders!: EntityTable<ReminderSettings, 'id'>;
  chat!: EntityTable<ChatMessage, 'id'>;
  family!: EntityTable<import('@/lib/family/client').FamilyState, 'id'>;
  voices!: EntityTable<VoiceReminder, 'id'>;
  telegram!: EntityTable<TelegramSettings, 'id'>;

  constructor(name = 'nirapod') {
    super(name);
    this.version(1).stores({
      profile: 'id',
      meals: '++id, takenAt',
      glucose: '++id, takenAt, mealId',
      prescriptions: '++id, savedAt',
      settings: 'id',
    });
    this.version(2)
      .stores({
        profile: 'id',
        meals: '++id, takenAt, personId, [personId+takenAt]',
        glucose: '++id, takenAt, mealId, personId, [personId+takenAt]',
        prescriptions: '++id, savedAt',
        settings: 'id',
        diabetes: 'id',
        medicines: '++id, personId',
        doses: '++id, personId, medicineId, [medicineId+dueAt], [personId+dueAt]',
        checkups: 'id, personId',
        reminders: 'id',
      })
      .upgrade(async (tx) => {
        // Records from version 1 belong to the phone's owner.
        await tx.table('meals').toCollection().modify((m: Partial<Meal>) => {
          m.personId ??= ME;
        });
        await tx.table('glucose').toCollection().modify((g: Partial<GlucoseReading>) => {
          g.personId ??= ME;
          g.kind ??= 'random';
        });
      });
    // Version 3: Nirapod Assistant chat history (on this phone only; "Delete all my data" removes it).
    this.version(3).stores({ chat: '++id, at' });
    // Version 4: Family Plan (opt-in). The family key and pairing data live only here; "Leave family" and
    // "Delete all my data" remove them (and this device's records on the relay).
    this.version(4).stores({ family: 'id' });
    // Version 5: Family Plan voice reminders received on the parent's phone (audio stays on this phone).
    this.version(5).stores({ voices: 'id, from' });
    // Version 6: Telegram alert settings and linked chat ids (on this phone only).
    this.version(6).stores({ telegram: 'id' });
  }
}

let instance: NirapodDB | null = null;

export function getDb(): NirapodDB {
  instance ??= new NirapodDB();
  return instance;
}
