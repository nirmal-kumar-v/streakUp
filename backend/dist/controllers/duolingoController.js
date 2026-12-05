"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.getDuolingoCourses = getDuolingoCourses;
exports.getDuolingoDashboardStreakEndpoint = getDuolingoDashboardStreakEndpoint;
exports.commitDuolingoCourse = commitDuolingoCourse;
exports.uncommitDuolingoCourse = uncommitDuolingoCourse;
exports.completeDuolingoCourse = completeDuolingoCourse;
exports.uncompleteDuolingoCourse = uncompleteDuolingoCourse;
exports.completeAllDuolingoCourses = completeAllDuolingoCourses;
exports.uncompleteAllDuolingoCourses = uncompleteAllDuolingoCourses;
exports.getDuolingoCourseLeaderboard = getDuolingoCourseLeaderboard;
exports.adminMigrateDuolingoGroups = adminMigrateDuolingoGroups;
exports.adminForceDuolingoCommit = adminForceDuolingoCommit;
const prisma_1 = __importDefault(require("../config/prisma"));
const duolingoService_1 = require("../services/duolingoService");
const adminConfigService_1 = require("../services/adminConfigService");
const timezoneService_1 = require("../services/timezoneService");
const notificationService_1 = require("../services/notificationService");
const streakService_1 = require("../services/streakService");
const pointsService_1 = require("../services/pointsService");
const leaderboardController_1 = require("./leaderboardController");
const cacheService_1 = __importDefault(require("../utils/cacheService"));
const client_1 = require("@prisma/client");
async function validateDuolingoMembership(groupId, userId) {
    const [group, user] = await Promise.all([
        prisma_1.default.group.findUnique({
            where: { id: groupId },
            include: { members: { where: { userId } } },
        }),
        prisma_1.default.user.findUnique({
            where: { id: userId },
            select: { timezone: true },
        }),
    ]);
    if (!group)
        return { error: 'Group not found', status: 404 };
    const isMember = group.ownerId === userId || group.members.length > 0;
    if (!isMember) {
        return { error: 'You must be a member of this group.', status: 403 };
    }
    const isDuolingo = group.specialPlatform === 'DUOLINGO' || (0, duolingoService_1.isDuolingoName)(group.name);
    if (!isDuolingo) {
        return { error: 'This group is not a Duolingo group.', status: 400 };
    }
    const userTimezone = user?.timezone || timezoneService_1.DEFAULT_TIMEZONE;
    return { group, isMember: true, userTimezone };
}
/**
 * Keeps the user's parent Duolingo TaskCompletion, task streak, and overall app streak
 * synchronized whenever individual or batch Duolingo courses are completed/uncompleted.
 * Completing EVEN ONE committed course counts toward the user's overall daily streak & freeze.
 */
async function syncDuolingoParentAndOverallStreak(groupId, userId, userTimezone, options) {
    try {
        const todayDateStr = (0, timezoneService_1.getLocalDateString)(userTimezone);
        const targetDate = options.targetDate || todayDateStr;
        const isToday = targetDate === todayDateStr;
        const [summary, parentTask] = await Promise.all([
            (0, duolingoService_1.getDuolingoDashboardStreak)(groupId, userId, userTimezone),
            prisma_1.default.task.findFirst({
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
        const trimmedNote = typeof options.studyNote === 'string' && options.studyNote.trim().length > 0
            ? options.studyNote.trim().slice(0, 500)
            : undefined;
        if (options.isCompletionAction || summary.coursesCompletedToday > 0) {
            // At least 1 committed Duolingo course is completed for targetDate -> award/maintain overall streak
            const yesterdayDateStr = (0, timezoneService_1.getYesterdayDateString)(userTimezone);
            const [existingParentCompletion, userCompletedCountToday, userCompletedCountYesterday, userFreezeCountYesterday,] = await Promise.all([
                prisma_1.default.taskCompletion.findUnique({
                    where: {
                        taskId_completionDate: {
                            taskId: parentTask.id,
                            completionDate: targetDate,
                        },
                    },
                    select: { id: true, studyNote: true },
                }),
                prisma_1.default.taskCompletion.count({
                    where: {
                        userId,
                        completionDate: todayDateStr,
                        NOT: { studyNote: { startsWith: '[ADMIN_TASK_ONLY]' } },
                    },
                }),
                prisma_1.default.taskCompletion.count({
                    where: {
                        userId,
                        completionDate: yesterdayDateStr,
                        NOT: { studyNote: { startsWith: '[ADMIN_TASK_ONLY]' } },
                    },
                }),
                prisma_1.default.freezeLog.count({
                    where: { userId, scope: 'OVERALL', protectedDate: yesterdayDateStr },
                }),
            ]);
            const wasUserAlreadyCompletedToday = userCompletedCountToday > 0;
            // Ensure parent task completion row exists (upgrade studyNote if a custom note was entered on last course)
            await prisma_1.default.taskCompletion.upsert({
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
            const nextTaskLongest = Math.max(parentTask.longestStreak || 0, summary.longestStreak, nextTaskStreak);
            let streakOptions;
            if (isToday) {
                const wasUserActiveYesterday = userCompletedCountYesterday > 0 || userFreezeCountYesterday > 0;
                const userUpdatedLocalDate = parentTask.user?.updatedAt
                    ? (0, timezoneService_1.getLocalDateString)(userTimezone, new Date(parentTask.user.updatedAt))
                    : null;
                const wasUserRecentlyUpdated = userUpdatedLocalDate === todayDateStr || userUpdatedLocalDate === yesterdayDateStr;
                const canMaintainUserStreak = wasUserActiveYesterday ||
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
                prisma_1.default.task.update({
                    where: { id: parentTask.id },
                    data: {
                        currentStreak: nextTaskStreak,
                        longestStreak: nextTaskLongest,
                    },
                }),
                (0, streakService_1.recalculateUserStreaks)(prisma_1.default, userId, userTimezone, streakOptions),
            ]);
            const pointsRes = await (0, pointsService_1.awardCompletionPoints)(prisma_1.default, userId, parentTask.id, targetDate, parentTask.scheduledDays || [0, 1, 2, 3, 4, 5, 6], userTimezone);
            if (!existingParentCompletion && isToday) {
                (0, notificationService_1.checkAndTriggerMilestones)({
                    userId,
                    scope: client_1.FreezeScope.OVERALL,
                    scopeId: 'OVERALL',
                    currentStreak: overallStreak.currentStreak,
                }).catch(() => { });
            }
            (0, leaderboardController_1.clearLeaderboardCache)();
            cacheService_1.default.invalidateUser(userId);
            cacheService_1.default.invalidateGroup(groupId);
            return {
                overallStreak,
                totalPoints: pointsRes.newTotalPoints,
            };
        }
        else {
            // Zero committed courses remain completed for targetDate -> remove parent TaskCompletion & recalculate overall streak
            await Promise.all([
                prisma_1.default.taskCompletion.deleteMany({
                    where: {
                        taskId: parentTask.id,
                        completionDate: targetDate,
                    },
                }),
                prisma_1.default.pointLedger.deleteMany({
                    where: {
                        userId,
                        taskId: parentTask.id,
                        date: targetDate,
                        reason: 'COMPLETION',
                    },
                }),
            ]);
            const [aggregate, remainingTodayCompletions] = await Promise.all([
                prisma_1.default.pointLedger.aggregate({
                    where: { userId },
                    _sum: { points: true },
                }),
                prisma_1.default.taskCompletion.count({
                    where: {
                        userId,
                        completionDate: todayDateStr,
                        NOT: { studyNote: { startsWith: '[ADMIN_TASK_ONLY]' } },
                    },
                }),
            ]);
            const updatedTotalPoints = aggregate._sum.points || 0;
            const nextTaskStreak = summary.currentStreak;
            const nextTaskLongest = Math.max(parentTask.longestStreak || 0, summary.longestStreak, nextTaskStreak);
            const targetUserStreak = isToday
                ? (remainingTodayCompletions > 0
                    ? (parentTask.user?.currentStreak || 0)
                    : Math.max(0, (parentTask.user?.currentStreak || 1) - 1))
                : undefined;
            const [, overallStreak] = await Promise.all([
                prisma_1.default.task.update({
                    where: { id: parentTask.id },
                    data: {
                        currentStreak: nextTaskStreak,
                        longestStreak: nextTaskLongest,
                    },
                }),
                (0, streakService_1.recalculateUserStreaks)(prisma_1.default, userId, userTimezone, targetUserStreak !== undefined
                    ? {
                        targetCurrentStreak: targetUserStreak,
                        targetLongestStreak: parentTask.user?.longestStreak || 0,
                    }
                    : undefined),
            ]);
            await prisma_1.default.user.update({
                where: { id: userId },
                data: { points: updatedTotalPoints },
            });
            (0, leaderboardController_1.clearLeaderboardCache)();
            cacheService_1.default.invalidateUser(userId);
            cacheService_1.default.invalidateGroup(groupId);
            return {
                overallStreak,
                totalPoints: updatedTotalPoints,
            };
        }
    }
    catch (err) {
        console.error('[syncDuolingoParentAndOverallStreak] Non-fatal sync error:', err);
        return { overallStreak: null, totalPoints: null };
    }
}
// ─── GET /api/groups/:id/duolingo/courses ────────────────────────────────────
/**
 * Returns all 45 courses with commitment + streak status for the requesting member.
 */
async function getDuolingoCourses(req, res) {
    try {
        const { id: groupId } = req.params;
        const userId = req.user.userId;
        const validation = await validateDuolingoMembership(groupId, userId);
        if ('error' in validation) {
            return res.status(validation.status).json({ success: false, error: validation.error });
        }
        const courses = await (0, duolingoService_1.getAllCoursesForMember)(groupId, userId, validation.userTimezone);
        const committed = courses.filter((c) => c.isCommitted);
        const courseLimit = (0, adminConfigService_1.getUserDuolingoCourseLimit)(userId);
        return res.json({
            success: true,
            groupId,
            groupName: validation.group.name,
            courses,
            committedCount: committed.length,
            courseLimit,
            totalCourses: duolingoService_1.DUOLINGO_COURSES.length,
        });
    }
    catch (err) {
        console.error('[getDuolingoCourses]', err);
        return res.status(500).json({ success: false, error: 'Failed to fetch Duolingo courses.' });
    }
}
// ─── GET /api/groups/:id/duolingo/dashboard-streak ──────────────────────────
async function getDuolingoDashboardStreakEndpoint(req, res) {
    try {
        const { id: groupId } = req.params;
        const userId = req.user.userId;
        const validation = await validateDuolingoMembership(groupId, userId);
        if ('error' in validation) {
            return res.status(validation.status).json({ success: false, error: validation.error });
        }
        const summary = await (0, duolingoService_1.getDuolingoDashboardStreak)(groupId, userId, validation.userTimezone);
        return res.json({ success: true, ...summary });
    }
    catch (err) {
        console.error('[getDuolingoDashboardStreak]', err);
        return res.status(500).json({ success: false, error: 'Failed to compute dashboard streak.' });
    }
}
// ─── POST /api/groups/:id/duolingo/commit ────────────────────────────────────
async function commitDuolingoCourse(req, res) {
    try {
        const { id: groupId } = req.params;
        const userId = req.user.userId;
        const { courseId } = req.body || {};
        if (!courseId) {
            return res.status(400).json({ success: false, error: 'courseId is required.' });
        }
        const validation = await validateDuolingoMembership(groupId, userId);
        if ('error' in validation) {
            return res.status(validation.status).json({ success: false, error: validation.error });
        }
        const courseLimit = (0, adminConfigService_1.getUserDuolingoCourseLimit)(userId);
        const result = await (0, duolingoService_1.commitToCourse)(groupId, userId, courseId, courseLimit, validation.userTimezone);
        if (!result.success) {
            return res.status(409).json({ success: false, error: result.error });
        }
        return res.json({
            success: true,
            message: `You are now committed to ${result.data?.name}.`,
            course: result.data,
        });
    }
    catch (err) {
        console.error('[commitDuolingoCourse]', err);
        return res.status(500).json({ success: false, error: 'Failed to commit to course.' });
    }
}
// ─── POST /api/groups/:id/duolingo/uncommit ──────────────────────────────────
async function uncommitDuolingoCourse(req, res) {
    try {
        const { id: groupId } = req.params;
        const userId = req.user.userId;
        const { courseId } = req.body || {};
        if (!courseId) {
            return res.status(400).json({ success: false, error: 'courseId is required.' });
        }
        const validation = await validateDuolingoMembership(groupId, userId);
        if ('error' in validation) {
            return res.status(validation.status).json({ success: false, error: validation.error });
        }
        const result = await (0, duolingoService_1.uncommitFromCourse)(groupId, userId, courseId, validation.userTimezone);
        if (!result.success) {
            return res.status(400).json({ success: false, error: result.error });
        }
        return res.json({
            success: true,
            message: `You have uncommitted from ${result.data?.name}.`,
            course: result.data,
        });
    }
    catch (err) {
        console.error('[uncommitDuolingoCourse]', err);
        return res.status(500).json({ success: false, error: 'Failed to uncommit from course.' });
    }
}
// ─── POST /api/groups/:id/duolingo/courses/:courseId/complete ───────────────
async function completeDuolingoCourse(req, res) {
    try {
        const { id: groupId, courseId } = req.params;
        const userId = req.user.userId;
        const { studyNote, completionDate } = req.body || {};
        const validation = await validateDuolingoMembership(groupId, userId);
        if ('error' in validation) {
            return res.status(validation.status).json({ success: false, error: validation.error });
        }
        const normalized = (0, duolingoService_1.normalizeCourseId)(courseId);
        if (!normalized) {
            return res.status(400).json({ success: false, error: `Unknown course: ${courseId}` });
        }
        const updatedCourse = await (0, duolingoService_1.completeCourse)(groupId, userId, normalized, validation.userTimezone, studyNote, completionDate);
        const today = completionDate || (0, timezoneService_1.getTodayInTimezone)(validation.userTimezone);
        // Sync parent task completion + overall app streak AND fetch leaderboard concurrently
        const [leaderboard, overallSync] = await Promise.all([
            (0, duolingoService_1.getCourseLeaderboard)(groupId, normalized).catch(() => []),
            syncDuolingoParentAndOverallStreak(groupId, userId, validation.userTimezone, {
                studyNote,
                targetDate: today,
                isCompletionAction: true,
            }),
        ]);
        // Notify user (fire and forget)
        (0, notificationService_1.createNotification)({
            userId,
            category: client_1.NotificationCategory.MY_MILESTONE,
            title: `${updatedCourse.name} Completed 🎉`,
            message: `You completed your ${updatedCourse.name} lesson today! Streak: ${updatedCourse.currentStreak} day${updatedCourse.currentStreak === 1 ? '' : 's'}.`,
            actionUrl: `/groups/${groupId}`,
            eventKey: `DUOLINGO_COURSE:${userId}:${groupId}:${normalized}:${today}`,
        }).catch(() => { });
        return res.json({
            success: true,
            message: `${updatedCourse.name} completed!`,
            course: updatedCourse,
            leaderboard,
            overallStreak: overallSync.overallStreak,
            streak: overallSync.overallStreak,
            totalPoints: overallSync.totalPoints,
        });
    }
    catch (err) {
        console.error('[completeDuolingoCourse]', err);
        return res.status(500).json({ success: false, error: 'Failed to complete course.' });
    }
}
// ─── POST /api/groups/:id/duolingo/courses/:courseId/uncomplete ─────────────
async function uncompleteDuolingoCourse(req, res) {
    try {
        const { id: groupId, courseId } = req.params;
        const userId = req.user.userId;
        const { completionDate } = req.body || {};
        const validation = await validateDuolingoMembership(groupId, userId);
        if ('error' in validation) {
            return res.status(validation.status).json({ success: false, error: validation.error });
        }
        const normalized = (0, duolingoService_1.normalizeCourseId)(courseId);
        if (!normalized) {
            return res.status(400).json({ success: false, error: `Unknown course: ${courseId}` });
        }
        const updatedCourse = await (0, duolingoService_1.uncompleteCourse)(groupId, userId, normalized, validation.userTimezone, completionDate);
        const targetDate = completionDate || (0, timezoneService_1.getTodayInTimezone)(validation.userTimezone);
        const overallSync = await syncDuolingoParentAndOverallStreak(groupId, userId, validation.userTimezone, { targetDate, isCompletionAction: false });
        return res.json({
            success: true,
            message: `${updatedCourse.name} completion undone.`,
            course: updatedCourse,
            overallStreak: overallSync.overallStreak,
            streak: overallSync.overallStreak,
            totalPoints: overallSync.totalPoints,
        });
    }
    catch (err) {
        console.error('[uncompleteDuolingoCourse]', err);
        return res.status(500).json({ success: false, error: 'Failed to undo course completion.' });
    }
}
// ─── POST /api/groups/:id/duolingo/complete-all ──────────────────────────────
async function completeAllDuolingoCourses(req, res) {
    try {
        const { id: groupId } = req.params;
        const userId = req.user.userId;
        const { studyNote, completionDate } = req.body || {};
        const validation = await validateDuolingoMembership(groupId, userId);
        if ('error' in validation) {
            return res.status(validation.status).json({ success: false, error: validation.error });
        }
        const result = await (0, duolingoService_1.completeAllCommittedCourses)(groupId, userId, validation.userTimezone, studyNote, completionDate);
        const targetDate = completionDate || (0, timezoneService_1.getTodayInTimezone)(validation.userTimezone);
        const [summary, overallSync] = await Promise.all([
            (0, duolingoService_1.getDuolingoDashboardStreak)(groupId, userId, validation.userTimezone),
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
    }
    catch (err) {
        console.error('[completeAllDuolingoCourses]', err);
        return res.status(500).json({ success: false, error: 'Failed to complete all courses.' });
    }
}
// ─── POST /api/groups/:id/duolingo/uncomplete-all ───────────────────────────
async function uncompleteAllDuolingoCourses(req, res) {
    try {
        const { id: groupId } = req.params;
        const userId = req.user.userId;
        const { completionDate } = req.body || {};
        const validation = await validateDuolingoMembership(groupId, userId);
        if ('error' in validation) {
            return res.status(validation.status).json({ success: false, error: validation.error });
        }
        await (0, duolingoService_1.uncompleteAllCommittedCourses)(groupId, userId, validation.userTimezone, completionDate);
        const targetDate = completionDate || (0, timezoneService_1.getTodayInTimezone)(validation.userTimezone);
        const [summary, overallSync] = await Promise.all([
            (0, duolingoService_1.getDuolingoDashboardStreak)(groupId, userId, validation.userTimezone),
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
    }
    catch (err) {
        console.error('[uncompleteAllDuolingoCourses]', err);
        return res.status(500).json({ success: false, error: 'Failed to undo completions.' });
    }
}
// ─── GET /api/groups/:id/duolingo/leaderboard/:courseId ─────────────────────
async function getDuolingoCourseLeaderboard(req, res) {
    try {
        const { id: groupId, courseId } = req.params;
        const userId = req.user.userId;
        const validation = await validateDuolingoMembership(groupId, userId);
        if ('error' in validation) {
            return res.status(validation.status).json({ success: false, error: validation.error });
        }
        const normalized = (0, duolingoService_1.normalizeCourseId)(courseId);
        if (!normalized) {
            return res.status(400).json({ success: false, error: `Unknown course: ${courseId}` });
        }
        // Fetch leaderboard for this course across all committed members in the group
        const leaderboard = await (0, duolingoService_1.getCourseLeaderboard)(groupId, normalized);
        return res.json({
            success: true,
            groupId,
            courseId: normalized,
            leaderboard,
        });
    }
    catch (err) {
        console.error('[getDuolingoCourseLeaderboard]', err);
        return res.status(500).json({ success: false, error: 'Failed to fetch leaderboard.' });
    }
}
// ─── POST /api/admin/groups/:id/duolingo/migrate ────────────────────────────
async function adminMigrateDuolingoGroups(req, res) {
    try {
        const result = await (0, duolingoService_1.migrateDuolingoGroups)();
        return res.json({ success: true, ...result });
    }
    catch (err) {
        console.error('[adminMigrateDuolingoGroups]', err);
        return res.status(500).json({ success: false, error: 'Migration failed.' });
    }
}
// ─── POST /api/admin/users/:userId/duolingo/force-commit ────────────────────
async function adminForceDuolingoCommit(req, res) {
    try {
        const { userId } = req.params;
        const { groupId, courseId } = req.body || {};
        if (!groupId || !courseId) {
            return res.status(400).json({ success: false, error: 'groupId and courseId are required.' });
        }
        const result = await (0, duolingoService_1.adminForceCommitCourse)(groupId, userId, courseId);
        if (!result.success) {
            return res.status(400).json({ success: false, error: result.error });
        }
        return res.json({
            success: true,
            message: `Admin force-committed user to ${result.data?.name}.`,
            course: result.data,
        });
    }
    catch (err) {
        console.error('[adminForceDuolingoCommit]', err);
        return res.status(500).json({ success: false, error: 'Failed to force-commit.' });
    }
}
