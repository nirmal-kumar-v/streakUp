import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';

const DAILY_REMINDER_ID = 9001;
const SEEN_NOTIFS_STORAGE_KEY = 'streakup_mobile_seen_notifs';
const CHANNEL_ID = 'streakup_alerts';

let isInitialized = false;
let permissionGranted = false;

/**
 * Initializes Android local notifications channel and requests permission safely once.
 */
export async function initMobileNotifications(): Promise<void> {
  if (!Capacitor.isNativePlatform() || isInitialized) return;
  isInitialized = true;

  try {
    const status = await LocalNotifications.checkPermissions();
    if (status.display === 'granted') {
      permissionGranted = true;
    } else if (status.display !== 'denied') {
      const req = await LocalNotifications.requestPermissions();
      permissionGranted = req.display === 'granted';
    }

    if (Capacitor.getPlatform() === 'android') {
      await LocalNotifications.createChannel({
        id: CHANNEL_ID,
        name: 'StreakUp Reminders & Alerts',
        description: 'Daily streak reminders and in-app activity notifications',
        importance: 4,
        visibility: 1,
        vibration: true,
      }).catch(() => {});
    }
  } catch (err) {
    console.warn('[MobileNotifications] Init failed silently:', err);
  }
}

/**
 * Schedules a daily evening reminder on the phone if today's streak isn't completed yet.
 * If already completed today, cancels today's pending reminder and schedules for tomorrow.
 */
export async function syncDailyStreakReminderNotification(options: {
  completedToday: number;
  currentStreak: number;
  hour?: number;
  minute?: number;
}): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    if (!isInitialized) {
      await initMobileNotifications();
    }
    if (!permissionGranted) return;

    const hour = options.hour ?? 20; // 8:00 PM local time
    const minute = options.minute ?? 0;

    // Cancel previous daily reminder before scheduling clean next occurrence
    await LocalNotifications.cancel({ notifications: [{ id: DAILY_REMINDER_ID }] }).catch(() => {});

    const now = new Date();
    const target = new Date();
    target.setHours(hour, minute, 0, 0);

    // If already completed today OR today's reminder time has already passed, schedule for tomorrow
    if (options.completedToday > 0 || target.getTime() <= now.getTime()) {
      target.setDate(target.getDate() + 1);
    }

    const streakText =
      options.currentStreak > 0
        ? `Keep your ${options.currentStreak}-day streak alive! Complete at least one habit before midnight.`
        : `Start your streak today! Complete at least one habit to light your flame.`;

    await LocalNotifications.schedule({
      notifications: [
        {
          id: DAILY_REMINDER_ID,
          title: 'StreakUp Daily Reminder 🔥',
          body: streakText,
          channelId: CHANNEL_ID,
          schedule: {
            at: target,
            allowWhileIdle: false,
          },
        },
      ],
    });
  } catch (err) {
    console.warn('[MobileNotifications] Failed to sync daily reminder:', err);
  }
}

/**
 * Dispatches newly arrived unread in-app notifications as native Android notification-bar alerts.
 */
export async function pushNewInAppNotificationsToMobile(
  notifications: Array<{ id: string; title: string; message: string }> | undefined | null
): Promise<void> {
  if (!Capacitor.isNativePlatform() || !Array.isArray(notifications) || notifications.length === 0) {
    return;
  }

  try {
    if (!isInitialized) {
      await initMobileNotifications();
    }
    if (!permissionGranted) return;

    const raw = localStorage.getItem(SEEN_NOTIFS_STORAGE_KEY);
    if (!raw) {
      // First load: seed existing unread IDs without spamming old notifications
      const initialIds = notifications.map((n) => n.id).slice(0, 100);
      localStorage.setItem(SEEN_NOTIFS_STORAGE_KEY, JSON.stringify(initialIds));
      return;
    }

    let seenIds: string[] = [];
    try {
      seenIds = JSON.parse(raw) || [];
    } catch {
      seenIds = [];
    }
    const seenSet = new Set(seenIds);
    const fresh = notifications.filter((n) => n.id && !seenSet.has(n.id));
    if (fresh.length === 0) return;

    const updatedSeen = [...fresh.map((n) => n.id), ...seenIds].slice(0, 100);
    localStorage.setItem(SEEN_NOTIFS_STORAGE_KEY, JSON.stringify(updatedSeen));

    const toSchedule = fresh.slice(0, 3).map((item, idx) => ({
      id: Math.floor((Date.now() % 100000000) + idx + 1),
      title: item.title || 'StreakUp Notification',
      body: item.message || '',
      channelId: CHANNEL_ID,
      schedule: { at: new Date(Date.now() + 250 * (idx + 1)) },
    }));

    await LocalNotifications.schedule({ notifications: toSchedule });
  } catch (err) {
    console.warn('[MobileNotifications] Failed to push in-app notification:', err);
  }
}

