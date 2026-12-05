import { describe, it, expect } from 'vitest';
import { DateTime } from 'luxon';
import { calculateStreakAndFreezes } from '../src/services/freezeService';
import { getLocalDateString, getYesterdayDateString } from '../src/services/timezoneService';
import { isTaskVisibleToUser } from '../src/utils/taskPrivacy';
import {
  DUOLINGO_COURSES,
  normalizeCourseId,
  isDuolingoName,
} from '../src/services/duolingoService';
import {
  LINKEDIN_GAMES,
  normalizeGameId,
  isLinkedInName,
} from '../src/services/linkedInGameService';
import { generateNumericOtp, hashToken } from '../src/services/otpService';
import {
  getPrimarySmtpConfig,
  getSecondarySmtpConfig,
  getRoundRobinStatus,
  resetRoundRobinForTesting,
} from '../src/services/emailService';

function generateConsecutiveDates(endDate: string, count: number): string[] {
  const dt = DateTime.fromISO(endDate, { zone: 'UTC' });
  const dates: string[] = [];
  for (let i = count - 1; i >= 0; i--) {
    dates.push(dt.minus({ days: i }).toISODate()!);
  }
  return dates;
}

function toRefDate(dateStr: string, zone = 'UTC'): Date {
  return DateTime.fromISO(dateStr, { zone }).set({ hour: 20, minute: 0, second: 0 }).toJSDate();
}

describe('Comprehensive 100+ Scenarios Stress & Regression Suite', () => {
  const tz = 'Asia/Kolkata';
  const today = getLocalDateString(tz);
  const yesterday = getYesterdayDateString(tz);
  const todayRef = toRefDate(today, tz);

  // ── 1. Long-Term Streaks, Schedules & Year/Leap Boundaries ──
  describe('1. Long-Term Streaks & Calendar Edge Cases', () => {
    it.each([1, 2, 3, 5, 7, 14, 21, 30, 60, 90, 100, 180, 365, 500])(
      'calculates %i-day unbroken daily streak accurately',
      (days) => {
        const dates = generateConsecutiveDates(today, days);
        const res = calculateStreakAndFreezes(dates, [], tz, todayRef, [0, 1, 2, 3, 4, 5, 6], 1);
        expect(res.currentStreak).toBe(days);
        expect(res.longestStreak).toBe(days);
        expect(res.hasCompletedToday).toBe(true);
      }
    );

    it('handles leap year Feb 28 -> Feb 29 -> Mar 1 seamlessly', () => {
      const dates = ['2024-02-28', '2024-02-29', '2024-03-01'];
      const res = calculateStreakAndFreezes(dates, [], 'UTC', toRefDate('2024-03-01'), [0, 1, 2, 3, 4, 5, 6], 1);
      expect(res.currentStreak).toBe(3);
      expect(res.longestStreak).toBe(3);
    });

    it('handles non-leap year Feb 28 -> Mar 1 seamlessly', () => {
      const dates = ['2025-02-28', '2025-03-01'];
      const res = calculateStreakAndFreezes(dates, [], 'UTC', toRefDate('2025-03-01'), [0, 1, 2, 3, 4, 5, 6], 1);
      expect(res.currentStreak).toBe(2);
    });

    it('handles year boundary Dec 30 -> Dec 31 -> Jan 1 seamlessly', () => {
      const dates = ['2025-12-30', '2025-12-31', '2026-01-01'];
      const res = calculateStreakAndFreezes(dates, [], 'UTC', toRefDate('2026-01-01'), [0, 1, 2, 3, 4, 5, 6], 1);
      expect(res.currentStreak).toBe(3);
    });

    it('deduplicates repeated completion dates without inflating streak', () => {
      const res = calculateStreakAndFreezes(
        [yesterday, yesterday, today, today, today],
        [],
        tz,
        todayRef,
        [0, 1, 2, 3, 4, 5, 6],
        1
      );
      expect(res.currentStreak).toBe(2);
      expect(res.totalCompletedDays).toBe(2);
    });

    it('handles unsorted completion dates without breaking streak', () => {
      const dates = generateConsecutiveDates(today, 10);
      const shuffled = [...dates].reverse();
      const res = calculateStreakAndFreezes(shuffled, [], tz, todayRef, [0, 1, 2, 3, 4, 5, 6], 1);
      expect(res.currentStreak).toBe(10);
    });

    it('preserves streak on unscheduled weekend days for Mon-Fri habit', () => {
      const dates = ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-07'];
      const res = calculateStreakAndFreezes(dates, [], 'UTC', toRefDate('2026-12-07'), [1, 2, 3, 4, 5], 1);
      expect(res.currentStreak).toBe(6);
    });

    it('preserves streak on unscheduled weekdays for Sat-Sun weekend habit', () => {
      const dates = ['2026-11-28', '2026-11-29', '2026-12-05', '2026-12-06'];
      const res = calculateStreakAndFreezes(dates, [], 'UTC', toRefDate('2026-12-06'), [0, 6], 1);
      expect(res.currentStreak).toBe(4);
    });

    it('preserves streak for Mon/Wed/Fri schedule across 2 weeks', () => {
      const dates = ['2026-11-23', '2026-11-25', '2026-11-27', '2026-11-30', '2026-12-02', '2026-12-04'];
      const res = calculateStreakAndFreezes(dates, [], 'UTC', toRefDate('2026-12-04'), [1, 3, 5], 1);
      expect(res.currentStreak).toBe(6);
    });

    it('keeps yesterday streak alive today before midnight even if not ticked yet today', () => {
      const dates = generateConsecutiveDates(yesterday, 12);
      const res = calculateStreakAndFreezes(dates, [], tz, todayRef, [0, 1, 2, 3, 4, 5, 6], 1);
      expect(res.currentStreak).toBe(12);
      expect(res.hasCompletedToday).toBe(false);
    });

    it('returns 0 streak when completion history is empty', () => {
      const res = calculateStreakAndFreezes([], [], tz, todayRef, [0, 1, 2, 3, 4, 5, 6], 1);
      expect(res.currentStreak).toBe(0);
      expect(res.longestStreak).toBe(0);
      expect(res.freezeBalance).toBe(0);
    });

    it.each(['Asia/Kolkata', 'America/New_York', 'Europe/London', 'UTC', 'Pacific/Auckland'])(
      'computes valid local date string for timezone %s',
      (zone) => {
        const d = getLocalDateString(zone);
        expect(d).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      }
    );
  });

  // ── 2. Freeze Shield Mechanics & Protection ──
  describe('2. Freeze Shield & Recovery Scenarios', () => {
    it('earns 1 freeze shield after 7 consecutive completions', () => {
      const dates = generateConsecutiveDates(today, 7);
      const res = calculateStreakAndFreezes(dates, [], tz, todayRef, [0, 1, 2, 3, 4, 5, 6], 1);
      expect(res.freezeBalance).toBe(1);
    });

    it('caps freeze balance at capacity=1 even after 21 consecutive days', () => {
      const dates = generateConsecutiveDates(today, 21);
      const res = calculateStreakAndFreezes(dates, [], tz, todayRef, [0, 1, 2, 3, 4, 5, 6], 1);
      expect(res.freezeBalance).toBe(1);
    });

    it.each([1, 2, 3, 4, 5])(
      'respects admin-configured freeze capacity=%i after 35 days',
      (cap) => {
        const dates = generateConsecutiveDates(today, 35);
        const res = calculateStreakAndFreezes(dates, [], tz, todayRef, [0, 1, 2, 3, 4, 5, 6], cap);
        expect(res.freezeBalance).toBe(cap);
      }
    );

    it('consumes 1 earned freeze automatically when 1 day is missed and resumes streak', () => {
      const twoDaysAgo = DateTime.fromISO(today, { zone: tz }).minus({ days: 2 }).toISODate()!;
      const dates = [...generateConsecutiveDates(twoDaysAgo, 7), today];
      const res = calculateStreakAndFreezes(dates, [], tz, todayRef, [0, 1, 2, 3, 4, 5, 6], 1);
      expect(res.currentStreak).toBe(8);
      expect(res.newlyConsumedDates).toContain(yesterday);
      expect(res.freezeBalance).toBe(0);
    });

    it('resets streak to 1 when 2 days are missed with only 1 freeze', () => {
      const threeDaysAgo = DateTime.fromISO(today, { zone: tz }).minus({ days: 3 }).toISODate()!;
      const dates = [...generateConsecutiveDates(threeDaysAgo, 7), today];
      const res = calculateStreakAndFreezes(dates, [], tz, todayRef, [0, 1, 2, 3, 4, 5, 6], 1);
      expect(res.currentStreak).toBe(1);
      expect(res.longestStreak).toBe(7);
    });

    it('protects 2 missed days when capacity=2 and 14 days earned 2 freezes', () => {
      const threeDaysAgo = DateTime.fromISO(today, { zone: tz }).minus({ days: 3 }).toISODate()!;
      const dates = [...generateConsecutiveDates(threeDaysAgo, 14), today];
      const res = calculateStreakAndFreezes(dates, [], tz, todayRef, [0, 1, 2, 3, 4, 5, 6], 2);
      expect(res.currentStreak).toBe(15);
      expect(res.newlyConsumedDates).toHaveLength(2);
      expect(res.freezeBalance).toBe(0);
    });

    it('respects already-logged protectedDates without double-consuming freeze', () => {
      const twoDaysAgo = DateTime.fromISO(today, { zone: tz }).minus({ days: 2 }).toISODate()!;
      const dates = [...generateConsecutiveDates(twoDaysAgo, 7), today];
      const res = calculateStreakAndFreezes(dates, [yesterday], tz, todayRef, [0, 1, 2, 3, 4, 5, 6], 1);
      expect(res.currentStreak).toBe(8);
      expect(res.newlyConsumedDates).toHaveLength(0);
    });

    it('recharges a freeze after 7 more active days following freeze consumption', () => {
      const dt = DateTime.fromISO(today, { zone: tz });
      const block1End = dt.minus({ days: 9 }).toISODate()!;
      const missedDay = dt.minus({ days: 8 }).toISODate()!;
      const dates = [
        ...generateConsecutiveDates(block1End, 7),
        ...generateConsecutiveDates(today, 8),
      ];
      const res = calculateStreakAndFreezes(dates, [missedDay], tz, todayRef, [0, 1, 2, 3, 4, 5, 6], 1);
      expect(res.currentStreak).toBe(15);
      expect(res.freezeBalance).toBe(1);
    });

    it('resets streak to 0 when missed yesterday with 0 freezes and not completed today', () => {
      const twoDaysAgo = DateTime.fromISO(today, { zone: tz }).minus({ days: 2 }).toISODate()!;
      const dates = generateConsecutiveDates(twoDaysAgo, 5);
      const res = calculateStreakAndFreezes(dates, [], tz, todayRef, [0, 1, 2, 3, 4, 5, 6], 1);
      expect(res.currentStreak).toBe(0);
      expect(res.longestStreak).toBe(5);
    });
  });

  // ── 3. All 45 Duolingo Courses & LinkedIn Games Normalization ──
  describe('3. Special Groups Normalization & Matching', () => {
    it('supports all 45 official Duolingo courses', () => {
      expect(DUOLINGO_COURSES).toHaveLength(45);
    });

    it.each(DUOLINGO_COURSES.map((c) => [c.name, c.id]))(
      'normalizes Duolingo course %s -> %s',
      (name, id) => {
        expect(normalizeCourseId(name)).toBe(id);
        expect(normalizeCourseId(id)).toBe(id);
      }
    );

    it.each([
      ['Duolingo', true],
      ['duolingo daily', true],
      ['DUO LINGO', true],
      ['LeetCode', false],
      ['', false],
      [null, false],
    ])('isDuolingoName(%s) -> %s', (name, expected) => {
      expect(isDuolingoName(name as any)).toBe(expected);
    });

    it('supports LinkedIn games normalization', () => {
      expect(LINKEDIN_GAMES.length).toBeGreaterThanOrEqual(4);
      for (const g of LINKEDIN_GAMES) {
        expect(normalizeGameId(g.name)).toBe(g.id);
        expect(normalizeGameId(g.id)).toBe(g.id);
      }
      expect(normalizeGameId('unknown-game')).toBeNull();
    });

    it.each([
      ['LinkedIn', true],
      ['LinkedIn Games', true],
      ['Daily LinkedIn Puzzle', true],
      ['Duolingo', false],
      [null, false],
    ])('isLinkedInName(%s) -> %s', (name, expected) => {
      expect(isLinkedInName(name as any)).toBe(expected);
    });
  });

  // ── 4. Task Privacy & Friends Visibility Isolation ──
  describe('4. Friends & Task Privacy Isolation', () => {
    const ownerId = 'owner-1';
    const friendA = { id: 'friend-a', username: 'frienda' };
    const friendB = { id: 'friend-b', username: 'friendb' };
    const stranger = { id: 'stranger-x', username: 'strangerx' };

    it('owner always sees their own task regardless of hiddenFrom/visibleOnlyTo', () => {
      expect(
        isTaskVisibleToUser(
          { userId: ownerId, hiddenFrom: [ownerId], visibleOnlyTo: [friendA.id] },
          { id: ownerId, username: 'owner' }
        )
      ).toBe(true);
    });

    it('hides task from user in hiddenFrom list', () => {
      expect(
        isTaskVisibleToUser({ userId: ownerId, hiddenFrom: [friendA.id], visibleOnlyTo: [] }, friendA)
      ).toBe(false);
    });

    it('shows task to friendB when only friendA is in hiddenFrom', () => {
      expect(
        isTaskVisibleToUser({ userId: ownerId, hiddenFrom: [friendA.id], visibleOnlyTo: [] }, friendB)
      ).toBe(true);
    });

    it('restricts task strictly to visibleOnlyTo whitelist when non-empty', () => {
      expect(
        isTaskVisibleToUser({ userId: ownerId, hiddenFrom: [], visibleOnlyTo: [friendA.id] }, friendA)
      ).toBe(true);
      expect(
        isTaskVisibleToUser({ userId: ownerId, hiddenFrom: [], visibleOnlyTo: [friendA.id] }, friendB)
      ).toBe(false);
      expect(
        isTaskVisibleToUser({ userId: ownerId, hiddenFrom: [], visibleOnlyTo: [friendA.id] }, stranger)
      ).toBe(false);
    });

    it('hiddenFrom takes precedence if user is in both hiddenFrom and visibleOnlyTo', () => {
      expect(
        isTaskVisibleToUser(
          { userId: ownerId, hiddenFrom: [friendA.id], visibleOnlyTo: [friendA.id] },
          friendA
        )
      ).toBe(false);
    });
  });

  // ── 5. Security, OTP, Email & Round-Robin Limits ──
  describe('5. Security, OTP & Round-Robin SMTP Safeguards', () => {
    it('generates 20 valid 6-digit OTPs with deterministic SHA-256 hashes', () => {
      for (let i = 0; i < 20; i++) {
        const otp = generateNumericOtp();
        expect(otp).toMatch(/^\d{6}$/);
        expect(hashToken(otp)).toBe(hashToken(otp));
        expect(hashToken(otp)).toHaveLength(64);
      }
    });

    it('round-robin defaults to primary account and rotates cleanly at 50', () => {
      resetRoundRobinForTesting(0, 0);
      const p = getPrimarySmtpConfig();
      expect(p.configured).toBe(true);
      const status = getRoundRobinStatus();
      expect(status.batchLimit).toBe(50);
      expect(status.activeAccountIndex).toBe(0);

      const s = getSecondarySmtpConfig();
      expect(s.accountIndex).toBe(1);
    });
  });
});
