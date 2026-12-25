/** "I'm fine today" status, worked out on the child's phone from the last check-in it received (no server logic). */
export type CheckinStatus = 'done' | 'waiting' | 'missed';

export function parseHHMM(s: string): [number, number] | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(s);
  return m ? [Number(m[1]), Number(m[2])] : null;
}

export function startOfDay(now: Date): number {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
}

/** Today's deadline as a timestamp in the phone's local time. */
export function deadlineToday(deadline: string, now: Date): number {
  const [h, m] = parseHHMM(deadline) ?? [10, 0];
  return new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m).getTime();
}

/** done: checked in today · waiting: not yet, deadline still ahead · missed: deadline passed without a check-in. */
export function checkinStatus(lastCheckinAt: number | undefined, deadline: string, now: Date): CheckinStatus {
  if (lastCheckinAt !== undefined && lastCheckinAt >= startOfDay(now) && lastCheckinAt <= now.getTime() + 5 * 60_000) return 'done';
  return now.getTime() >= deadlineToday(deadline, now) ? 'missed' : 'waiting';
}

/**
 * Parent's phone: should it tell the family that today's check-in was missed? Only when today's time passed without
 * a check-in from this phone, and a family member was already paired at that time (no alarm on the pairing day).
 */
export function missedCheckinAlertDue(lastSentAt: number | undefined, deadline: string, memberApprovedAts: number[], now: Date): boolean {
  if (!memberApprovedAts.length || Math.min(...memberApprovedAts) >= deadlineToday(deadline, now)) return false;
  return checkinStatus(lastSentAt, deadline, now) === 'missed';
}
