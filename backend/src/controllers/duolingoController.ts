import { Response } from 'express';
import { AuthenticatedRequest } from '../middleware/authMiddleware';
import prisma from '../config/prisma';
import {
  DUOLINGO_COURSES,
  normalizeCourseId,
  isDuolingoName,
  getAllCoursesForMember,
  getCommittedCoursesForMember,
  commitToCourse,
  uncommitFromCourse,
  completeCourse,
  uncompleteCourse,
  completeAllCommittedCourses,
  uncompleteAllCommittedCourses,
  getDuolingoDashboardStreak,
  getCourseLeaderboard,
  adminCorrectCourseStreak,
  adminGrantCourseDate,
  adminForceCommitCourse,
  migrateDuolingoGroups,
} from '../services/duolingoService';
import { getUserDuolingoCourseLimit } from '../services/adminConfigService';
import {
  DEFAULT_TIMEZONE,
  getTodayInTimezone,
  getLocalDateString,
  getYesterdayDateString,
} from '../services/timezoneService';
import { createNotification, checkAndTriggerMilestones } from '../services/notificationService';
import { recalculateUserStreaks } from '../services/streakService';
import { awardCompletionPoints } from '../services/pointsService';
import { clearLeaderboardCache } from './leaderboardController';
import swrCache from '../utils/cacheService';
import { NotificationCategory, FreezeScope } from '@prisma/client';

// ─── Shared Validation ───────────────────────────────────────────────────────

interface ValidationSuccess {
  group: any;
  isMember: true;
  userTimezone: string;
}
interface ValidationFailure {
  error: string;
  status: number;
}
type ValidationResult = ValidationSuccess | ValidationFailure;

async function validateDuolingoMembership(
  groupId: string,
  userId: string
): Promise<ValidationResult> {
  const [group, user] = await Promise.all([
    prisma.group.findUnique({
      where: { id: groupId },
      include: { members: { where: { userId } } },
    }),
    prisma.user.findUnique({
      where: { id: userId },
      select: { timezone: true },
    }),
  ]);

  if (!group) return { error: 'Group not found', status: 404 };

  const isMember = group.ownerId === userId || group.members.length > 0;
  if (!isMember) {
    return { error: 'You must be a member of this group.', status: 403 };
  }

  const isDuolingo =
    group.specialPlatform === 'DUOLINGO' || isDuolingoName(group.name);
  if (!isDuolingo) {
    return { error: 'This group is not a Duolingo group.', status: 400 };
  }

  const userTimezone = user?.timezone || DEFAULT_TIMEZONE;

  return { group, isMember: true, userTimezone };
}

/**
 * Keeps the user's parent Duolingo TaskCompletion, task streak, and overall app streak
 * synchronized whenever individual or batch Duolingo courses are completed/uncompleted.
 * Completing EVEN ONE committed course counts toward the user's overall daily streak & freeze.
 */
async function syncDuolingoParentAndOverallStreak(
  groupId: string,
  userId: string,
  userTimezone: string,
  options: {
    studyNote?: string | null;
    targetDate?: string;
    isCompletionAction: boolean;
  }
): Promise<{
  overallStreak: any | null;
  totalPoints: number | null;
}> {
  try {
    const todayDateStr = getLocalDateString(userTimezone);
    const targetDate = options.targetDate || todayDateStr;
    const isToday = targetDate === todayDateStr;

    const [summary, parentTask] = await Promise.all([
      getDuolingoDashboardStreak(groupId, userId, userTimezone),
      prisma.task.findFirst({
        where: {
          groupId,
          userId,
          status: 'ACTIVE',
        },
        include: {
          user: {
            select: {
              timezone: true,
              currentStreak: true,
              longestStreak: true,
              overallFreezeBalance: true,
              updatedAt: true,
              points: true,
            },
          },
        },
      }),
    ]);

    if (!parentTask) {
      // No umbrella task in DB (e.g., unit tests without Task row): still recalculate overall if user exists
      return { overallStreak: null, totalPoints: null };
    }

    const trimmedNote =
      typeof options.studyNote === 'string' && options.studyNote.trim().length > 0
        ? options.studyNote.trim().slice(0, 500)
        : undefined;

    if (options.isCompletionAction || summary.coursesCompletedToday > 0) {
      // At least 1 committed Duolingo course is completed for targetDate -> award/maintain overall streak
      const yesterdayDateStr = getYesterdayDateString(userTimezone);

      const [
        existingParentCompletion,
        userCompletedCountToday,
        userCompletedCountYesterday,
        userFreezeCountYesterday,
      ] = await Promise.all([
        prisma.taskCompletion.findUnique({
          where: {
            taskId_completionDate: {
              taskId: parentTask.id,
              completionDate: targetDate,
            },
          },
          select: { id: true, studyNote: true },
        }),
        prisma.taskCompletion.count({
          where: {
            userId,
            completionDate: todayDateStr,
            NOT: { studyNote: { startsWith: '[ADMIN_TASK_ONLY]' } },
          },
        }),
        prisma.taskCompletion.count({
          where: {
            userId,
            completionDate: yesterdayDateStr,
            NOT: { studyNote: { startsWith: '[ADMIN_TASK_ONLY]' } },
          },
        }),
        prisma.freezeLog.count({
          where: { userId, scope: 'OVERALL', protectedDate: yesterdayDateStr },
        }),
      ]);

      const wasUserAlreadyCompletedToday = userCompletedCountToday > 0;

      // Ensure parent task completion row exists (upgrade studyNote if a custom note was entered on last course)
      await prisma.taskCompletion.upsert({
        where: {
          taskId_completionDate: {
            taskId: parentTask.id,
            completionDate: targetDate,
          },
        },
        create: {
          taskId: parentTask.id,
          userId,
          completionDate: targetDate,
          studyNote: trimmedNote || 'Duolingo practice completed',
        },
        update: trimmedNote
          ? { completedAt: new Date(), studyNote: trimmedNote }
          : { completedAt: new Date() },
      });

      const nextTaskStreak = summary.currentStreak;
      const nextTaskLongest = Math.max(
        parentTask.longestStreak || 0,
        summary.longestStreak,
        nextTaskStreak
      );

      let streakOptions: { targetCurrentStreak: number; targetLongestStreak: number } | undefined;
      if (isToday) {
        const wasUserActiveYesterday = userCompletedCountYesterday > 0 || userFreezeCountYesterday > 0;
        const userUpdatedLocalDate = parentTask.user?.updatedAt
          ? getLocalDateString(userTimezone, new Date(parentTask.user.updatedAt))
          : null;
        const wasUserRecentlyUpdated =
          userUpdatedLocalDate === todayDateStr || userUpdatedLocalDate === yesterdayDateStr;
        const canMaintainUserStreak =
          wasUserActiveYesterday ||
          wasUserAlreadyCompletedToday ||
          wasUserRecentlyUpdated ||
          ((parentTask.user?.overallFreezeBalance || 0) >= 1);

        const targetUserStreak = wasUserAlreadyCompletedToday
          ? Math.max(1, parentTask.user?.currentStreak || 1)
          : (canMaintainUserStreak ? ((parentTask.user?.currentStreak || 0) + 1) : 1);
        const targetUserLongest = Math.max(parentTask.user?.longestStreak || 0, targetUserStreak);
        streakOptions = { targetCurrentStreak: targetUserStreak, targetLongestStreak: targetUserLongest };
      }

      const [, overallStreak] = await Promise.all([
        prisma.task.update({
          where: { id: parentTask.id },
          data: {
            currentStreak: nextTaskStreak,
            longestStreak: nextTaskLongest,
          },
        }),
        recalculateUserStreaks(prisma, userId, userTimezone, streakOptions),
      ]);
      const pointsRes = await awardCompletionPoints(
        prisma,
        userId,
        parentTask.id,
        targetDate,
        parentTask.scheduledDays || [0, 1, 2, 3, 4, 5, 6],
        userTimezone
      );

      if (!existingParentCompletion && isToday) {
        checkAndTriggerMilestones({
          userId,
          scope: FreezeScope.OVERALL,
          scopeId: 'OVERALL',
          currentStreak: overallStreak.currentStreak,
        }).catch(() => {});
      }

      clearLeaderboardCache();
      swrCache.invalidateUser(userId);
      swrCache.invalidateGroup(groupId);

      return {
        overallStreak,
        totalPoints: pointsRes.newTotalPoints,
      };
    } else {
      // Zero committed courses remain completed for targetDate -> remove parent TaskCompletion & recalculate overall streak
      await Promise.all([
        prisma.taskCompletion.deleteMany({
          where: {
            taskId: parentTask.id,
            completionDate: targetDate,
          },
        }),
        prisma.pointLedger.deleteMany({
          where: {
            userId,
            taskId: parentTask.id,
            date: targetDate,
            reason: 'COMPLETION',
          },
        }),
      ]);

      const [aggregate, remainingTodayCompletions] = await Promise.all([
        prisma.pointLedger.aggregate({
          where: { userId },
          _sum: { points: true },
        }),
        prisma.taskCompletion.count({
          where: {
            userId,
            completionDate: todayDateStr,
            NOT: { studyNote: { startsWith: '[ADMIN_TASK_ONLY]' } },
          },
        }),
      ]);
      const updatedTotalPoints = aggregate._sum.points || 0;

      const nextTaskStreak = summary.currentStreak;
      const nextTaskLongest = Math.max(
        parentTask.longestStreak || 0,
        summary.longestStreak,
        nextTaskStreak
      );

      const targetUserStreak = isToday
        ? (remainingTodayCompletions > 0
            ? (parentTask.user?.currentStreak || 0)
            : Math.max(0, (parentTask.user?.currentStreak || 1) - 1))
        : undefined;

      const [, overallStreak] = await Promise.all([
        prisma.task.update({
          where: { id: parentTask.id },
          data: {
            currentStreak: nextTaskStreak,
            longestStreak: nextTaskLongest,
          },
        }),
        recalculateUserStreaks(
          prisma,
          userId,
          userTimezone,
          targetUserStreak !== undefined
            ? {
                targetCurrentStreak: targetUserStreak,
                targetLongestStreak: parentTask.user?.longestStreak || 0,
              }
            : undefined
        ),
      ]);
      await prisma.user.update({
        where: { id: userId },
        data: { points: updatedTotalPoints },
      });

      clearLeaderboardCache();
      swrCache.invalidateUser(userId);
      swrCache.invalidateGroup(groupId);

      return {
        overallStreak,
        totalPoints: updatedTotalPoints,
      };
    }
  } catch (err) {
    console.error('[syncDuolingoParentAndOverallStreak] Non-fatal sync error:', err);
    return { overallStreak: null, totalPoints: null };
  }
}

// ─── GET /api/groups/:id/duolingo/courses ────────────────────────────────────

/**
 * Returns all 45 courses with commitment + streak status for the requesting member.
 */
export async function getDuolingoCourses(req: AuthenticatedRequest, res: Response) {
  try {
    const { id: groupId } = req.params;
    const userId = req.user!.userId;

    const validation = await validateDuolingoMembership(groupId, userId);
    if ('error' in validation) {
      return res.status(validation.status).json({ success: false, error: validation.error });
    }

    const courses = await getAllCoursesForMember(groupId, userId, validation.userTimezone);
    const committed = courses.filter((c) => c.isCommitted);
    const courseLimit = getUserDuolingoCourseLimit(userId);

    return res.json({
      success: true,
      groupId,
      groupName: validation.group.name,
      courses,
      committedCount: committed.length,
      courseLimit,
      totalCourses: DUOLINGO_COURSES.length,
    });
  } catch (err: any) {
    console.error('[getDuolingoCourses]', err);
    return res.status(500).json({ success: false, error: 'Failed to fetch Duolingo courses.' });
  }
}

// ─── GET /api/groups/:id/duolingo/dashboard-streak ──────────────────────────

export async function getDuolingoDashboardStreakEndpoint(req: AuthenticatedRequest, res: Response) {
  try {
    const { id: groupId } = req.params;
    const userId = req.user!.userId;

    const validation = await validateDuolingoMembership(groupId, userId);
    if ('error' in validation) {
      return res.status(validation.status).json({ success: false, error: validation.error });
    }

    const summary = await getDuolingoDashboardStreak(groupId, userId, validation.userTimezone);
    return res.json({ success: true, ...summary });
  } catch (err: any) {
    console.error('[getDuolingoDashboardStreak]', err);
    return res.status(500).json({ success: false, error: 'Failed to compute dashboard streak.' });
  }
}

// ─── POST /api/groups/:id/duolingo/commit ────────────────────────────────────

export async function commitDuolingoCourse(req: AuthenticatedRequest, res: Response) {
  try {
    const { id: groupId } = req.params;
    const userId = req.user!.userId;
    const { courseId } = req.body || {};

    if (!courseId) {
      return res.status(400).json({ success: false, error: 'courseId is required.' });
    }

    const validation = await validateDuolingoMembership(groupId, userId);
    if ('error' in validation) {
      return res.status(validation.status).json({ success: false, error: validation.error });
    }

    const courseLimit = getUserDuolingoCourseLimit(userId);
    const result = await commitToCourse(
      groupId, userId, courseId, courseLimit, validation.userTimezone
    );

    if (!result.success) {
      return res.status(409).json({ success: false, error: result.error });
    }

    return res.json({
      success: true,
      message: `You are now committed to ${result.data?.name}.`,
      course: result.data,
    });
  } catch (err: any) {
    console.error('[commitDuolingoCourse]', err);
    return res.status(500).json({ success: false, error: 'Failed to commit to course.' });
  }
}

// ─── POST /api/groups/:id/duolingo/uncommit ──────────────────────────────────

export async function uncommitDuolingoCourse(req: AuthenticatedRequest, res: Response) {
  try {
    const { id: groupId } = req.params;
    const userId = req.user!.userId;
    const { courseId } = req.body || {};

    if (!courseId) {
      return res.status(400).json({ success: false, error: 'courseId is required.' });
    }

    const validation = await validateDuolingoMembership(groupId, userId);
    if ('error' in validation) {
      return res.status(validation.status).json({ success: false, error: validation.error });
    }

    const result = await uncommitFromCourse(groupId, userId, courseId, validation.userTimezone);
    if (!result.success) {
      return res.status(400).json({ success: false, error: result.error });
    }

    return res.json({
      success: true,
      message: `You have uncommitted from ${result.data?.name}.`,
      course: result.data,
    });
  } catch (err: any) {
    console.error('[uncommitDuolingoCourse]', err);
    return res.status(500).json({ success: false, error: 'Failed to uncommit from course.' });
  }
}

// ─── POST /api/groups/:id/duolingo/courses/:courseId/complete ───────────────

export async function completeDuolingoCourse(req: AuthenticatedRequest, res: Response) {
  try {
    const { id: groupId, courseId } = req.params;
    const userId = req.user!.userId;
    const { studyNote, completionDate } = req.body || {};

    const validation = await validateDuolingoMembership(groupId, userId);
    if ('error' in validation) {
      return res.status(validation.status).json({ success: false, error: validation.error });
    }

    const normalized = normalizeCourseId(courseId);
    if (!normalized) {
      return res.status(400).json({ success: false, error: `Unknown course: ${courseId}` });
    }

    const updatedCourse = await completeCourse(
      groupId, userId, normalized, validation.userTimezone, studyNote, completionDate
    );

    const today = completionDate || getTodayInTimezone(validation.userTimezone);

    // Sync parent task completion + overall app streak AND fetch leaderboard concurrently
    const [leaderboard, overallSync] = await Promise.all([
      getCourseLeaderboard(groupId, normalized).catch(() => []),
      syncDuolingoParentAndOverallStreak(groupId, userId, validation.userTimezone, {
        studyNote,
        targetDate: today,
        isCompletionAction: true,
      }),
    ]);

    // Notify user (fire and forget)
    createNotification({
      userId,
      category: NotificationCategory.MY_MILESTONE,
      title: `${updatedCourse.name} Completed 🎉`,
      message: `You completed your ${updatedCourse.name} lesson today! Streak: ${updatedCourse.currentStreak} day${updatedCourse.currentStreak === 1 ? '' : 's'}.`,
      actionUrl: `/groups/${groupId}`,
      eventKey: `DUOLINGO_COURSE:${userId}:${groupId}:${normalized}:${today}`,
    }).catch(() => {});

    return res.json({
      success: true,
      message: `${updatedCourse.name} completed!`,
      course: updatedCourse,
      leaderboard,
      overallStreak: overallSync.overallStreak,
      streak: overallSync.overallStreak,
      totalPoints: overallSync.totalPoints,
    });
  } catch (err: any) {
    console.error('[completeDuolingoCourse]', err);
    return res.status(500).json({ success: false, error: 'Failed to complete course.' });
  }
}

// ─── POST /api/groups/:id/duolingo/courses/:courseId/uncomplete ─────────────

export async function uncompleteDuolingoCourse(req: AuthenticatedRequest, res: Response) {
  try {
    const { id: groupId, courseId } = req.params;
    const userId = req.user!.userId;
    const { completionDate } = req.body || {};

    const validation = await validateDuolingoMembership(groupId, userId);
    if ('error' in validation) {
      return res.status(validation.status).json({ success: false, error: validation.error });
    }

    const normalized = normalizeCourseId(courseId);
    if (!normalized) {
      return res.status(400).json({ success: false, error: `Unknown course: ${courseId}` });
    }

    const updatedCourse = await uncompleteCourse(
      groupId, userId, normalized, validation.userTimezone, completionDate
    );

    const targetDate = completionDate || getTodayInTimezone(validation.userTimezone);
    const overallSync = await syncDuolingoParentAndOverallStreak(
      groupId,
      userId,
      validation.userTimezone,
      { targetDate, isCompletionAction: false }
    );

    return res.json({
      success: true,
      message: `${updatedCourse.name} completion undone.`,
      course: updatedCourse,
      overallStreak: overallSync.overallStreak,
      streak: overallSync.overallStreak,
      totalPoints: overallSync.totalPoints,
    });
  } catch (err: any) {
    console.error('[uncompleteDuolingoCourse]', err);
    return res.status(500).json({ success: false, error: 'Failed to undo course completion.' });
  }
}

// ─── POST /api/groups/:id/duolingo/complete-all ──────────────────────────────

export async function completeAllDuolingoCourses(req: AuthenticatedRequest, res: Response) {
  try {
    const { id: groupId } = req.params;
    const userId = req.user!.userId;
    const { studyNote, completionDate } = req.body || {};

    const validation = await validateDuolingoMembership(groupId, userId);
    if ('error' in validation) {
      return res.status(validation.status).json({ success: false, error: validation.error });
    }

    const result = await completeAllCommittedCourses(
      groupId, userId, validation.userTimezone, studyNote, completionDate
    );

    const targetDate = completionDate || getTodayInTimezone(validation.userTimezone);
    const [summary, overallSync] = await Promise.all([
      getDuolingoDashboardStreak(groupId, userId, validation.userTimezone),
      syncDuolingoParentAndOverallStreak(groupId, userId, validation.userTimezone, {
        studyNote,
        targetDate,
        isCompletionAction: result.totalCommitted > 0,
      }),
    ]);

    return res.json({
      success: true,
      message: `Completed ${result.newlyCompleted} course${result.newlyCompleted === 1 ? '' : 's'}.`,
      ...result,
      dashboardStreak: summary,
      overallStreak: overallSync.overallStreak,
      streak: overallSync.overallStreak,
      totalPoints: overallSync.totalPoints,
    });
  } catch (err: any) {
    console.error('[completeAllDuolingoCourses]', err);
    return res.status(500).json({ success: false, error: 'Failed to complete all courses.' });
  }
}

// ─── POST /api/groups/:id/duolingo/uncomplete-all ───────────────────────────

export async function uncompleteAllDuolingoCourses(req: AuthenticatedRequest, res: Response) {
  try {
    const { id: groupId } = req.params;
    const userId = req.user!.userId;
    const { completionDate } = req.body || {};

    const validation = await validateDuolingoMembership(groupId, userId);
    if ('error' in validation) {
      return res.status(validation.status).json({ success: false, error: validation.error });
    }

    await uncompleteAllCommittedCourses(
      groupId, userId, validation.userTimezone, completionDate
    );

    const targetDate = completionDate || getTodayInTimezone(validation.userTimezone);
    const [summary, overallSync] = await Promise.all([
      getDuolingoDashboardStreak(groupId, userId, validation.userTimezone),
      syncDuolingoParentAndOverallStreak(groupId, userId, validation.userTimezone, {
        targetDate,
        isCompletionAction: false,
      }),
    ]);

    return res.json({
      success: true,
      message: 'All course completions undone for today.',
      dashboardStreak: summary,
      overallStreak: overallSync.overallStreak,
      streak: overallSync.overallStreak,
      totalPoints: overallSync.totalPoints,
    });
  } catch (err: any) {
    console.error('[uncompleteAllDuolingoCourses]', err);
    return res.status(500).json({ success: false, error: 'Failed to undo completions.' });
  }
}

// ─── GET /api/groups/:id/duolingo/leaderboard/:courseId ─────────────────────

export async function getDuolingoCourseLeaderboard(req: AuthenticatedRequest, res: Response) {
  try {
    const { id: groupId, courseId } = req.params;
    const userId = req.user!.userId;

    const validation = await validateDuolingoMembership(groupId, userId);
    if ('error' in validation) {
      return res.status(validation.status).json({ success: false, error: validation.error });
    }

    const normalized = normalizeCourseId(courseId);
    if (!normalized) {
      return res.status(400).json({ success: false, error: `Unknown course: ${courseId}` });
    }

    // Fetch leaderboard for this course across all committed members in the group
    const leaderboard = await getCourseLeaderboard(groupId, normalized);

    return res.json({
      success: true,
      groupId,
      courseId: normalized,
      leaderboard,
    });
  } catch (err: any) {
    console.error('[getDuolingoCourseLeaderboard]', err);
    return res.status(500).json({ success: false, error: 'Failed to fetch leaderboard.' });
  }
}

// ─── POST /api/admin/groups/:id/duolingo/migrate ────────────────────────────

export async function adminMigrateDuolingoGroups(req: AuthenticatedRequest, res: Response) {
  try {
    const result = await migrateDuolingoGroups();
    return res.json({ success: true, ...result });
  } catch (err: any) {
    console.error('[adminMigrateDuolingoGroups]', err);
    return res.status(500).json({ success: false, error: 'Migration failed.' });
  }
}

// ─── POST /api/admin/users/:userId/duolingo/force-commit ────────────────────

export async function adminForceDuolingoCommit(req: AuthenticatedRequest, res: Response) {
  try {
    const { userId } = req.params;
    const { groupId, courseId } = req.body || {};

    if (!groupId || !courseId) {
      return res.status(400).json({ success: false, error: 'groupId and courseId are required.' });
    }

    const result = await adminForceCommitCourse(groupId, userId, courseId);
    if (!result.success) {
      return res.status(400).json({ success: false, error: result.error });
    }

    return res.json({
      success: true,
      message: `Admin force-committed user to ${result.data?.name}.`,
      course: result.data,
    });
  } catch (err: any) {
    console.error('[adminForceDuolingoCommit]', err);
    return res.status(500).json({ success: false, error: 'Failed to force-commit.' });
  }
}

