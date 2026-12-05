import apiClient, { keepalivePost } from './client';

export interface GroupMemberItem {
  id: string;
  name: string;
  username: string;
  profileImage: string | null;
  role: 'OWNER' | 'ADMIN' | 'MEMBER';
  currentStreak: number;
  longestStreak: number;
  friendshipStatus?: 'SELF' | 'FRIENDS' | 'REQUEST_SENT' | 'REQUEST_RECEIVED' | 'NONE';
  joinedAt: string;
}

export interface GroupUserTask {
  id: string;
  title: string;
  description: string | null;
  scheduledDays: number[];
  currentStreak: number;
  longestStreak: number;
  freezeBalance: number;
  freezeRechargeDays: number;
  status?: 'ACTIVE' | 'ARCHIVED';
  hiddenFrom?: string[];
  visibleOnlyTo?: string[];
  completedToday: boolean;
  todayStudyNote: string | null;
}

export interface GroupDetail {
  id: string;
  name: string;
  description: string | null;
  joinCode: string;
  scheduledDays: number[];
  owner: {
    id: string;
    name: string;
    username: string;
  };
  userRole: 'OWNER' | 'ADMIN' | 'MEMBER';
  role?: 'OWNER' | 'ADMIN' | 'MEMBER';
  isOwner: boolean;
  isAdmin: boolean;
  memberCount: number;
  groupHiddenFrom?: string[];
  groupVisibleOnlyTo?: string[];
  memberHiddenFrom?: string[];
  pendingRequestsCount?: number;
  hasActiveDashboardTask?: boolean;
  isSpecialGroup?: boolean;
  specialPlatform?: string | null;
  isPotdCommitted?: boolean;
  specialGroupView?: any;
  createdAt: string;
  userTask?: GroupUserTask | null;
  members: GroupMemberItem[];
}

export interface GroupItem {
  id: string;
  name: string;
  description: string | null;
  joinCode: string;
  scheduledDays: number[];
  owner: {
    id: string;
    name: string;
    username: string;
  };
  role: 'OWNER' | 'ADMIN' | 'MEMBER';
  userRole?: 'OWNER' | 'ADMIN' | 'MEMBER';
  isOwner: boolean;
  isAdmin?: boolean;
  memberCount: number;
  pendingRequestsCount?: number;
  currentStreak?: number;
  isSpecialGroup?: boolean;
  specialPlatform?: string | null;
  isPotdCommitted?: boolean;
  createdAt?: string;
  joinedAt: string;
}

export interface GroupSearchResult {
  id: string;
  name: string;
  description: string | null;
  joinCode: string;
  scheduledDays: number[];
  memberCount: number;
  isMember: boolean;
  userRole: 'OWNER' | 'ADMIN' | 'MEMBER' | null;
  myRequestStatus: 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'CANCELLED' | null;
}

export interface GroupJoinRequestItem {
  id: string;
  groupId: string;
  userId: string;
  status: 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'CANCELLED';
  createdAt: string;
  user: {
    id: string;
    name: string;
    username: string;
    profileImage: string | null;
    currentStreak: number;
  };
}

export interface OwnerJoinRequestItem {
  id: string;
  groupId: string;
  groupName: string;
  joinCode: string;
  scheduledDays: number[];
  userId: string;
  user: {
    id: string;
    name: string;
    username: string;
    profileImage: string | null;
    createdAt: string;
  };
  status: 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'CANCELLED';
  createdAt: string;
}

export interface GroupInvitationItem {
  id: string;
  groupId: string;
  groupName: string;
  groupDescription: string | null;
  joinCode: string;
  scheduledDays: number[];
  memberCount: number;
  inviter: {
    id: string;
    name: string;
    username: string;
    profileImage: string | null;
  };
  createdAt: string;
}

export interface GroupLeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  username: string;
  profileImage: string | null;
  role: 'OWNER' | 'ADMIN' | 'MEMBER';
  currentStreak: number;
  longestStreak: number;
  dailyStreak?: number;
  dailyLongestStreak?: number;
  potdStreak?: number;
  potdLongestStreak?: number;
  isPotdCommitted?: boolean;
  weeklyCompletions: number;
  friendshipStatus: 'SELF' | 'FRIENDS' | 'REQUEST_SENT' | 'REQUEST_RECEIVED' | 'NONE';
  isCurrentUser: boolean;
}

export interface GroupLeaderboardResponse {
  success: boolean;
  groupId: string;
  groupName: string;
  type: 'streak' | 'weekly';
  isSpecialGroup?: boolean;
  specialPlatform?: string | null;
  activity?: 'overall' | 'daily' | 'potd';
  weekRange?: {
    startDate: string;
    endDate: string;
  };
  leaderboard: GroupLeaderboardEntry[];
}

export interface GroupNoteItem {
  id: string;
  completionDate: string;
  completedAt: string;
  studyNote: string;
  user: {
    id: string;
    name: string;
    username: string;
    profileImage: string | null;
  };
  isOwnNote: boolean;
  reactionCounts: Record<string, number>;
  userReactions: string[];
}

export async function fetchUserGroups() {
  const res = await apiClient.get<{ success: boolean; groups: GroupItem[] }>('/groups');
  return res.data;
}

export async function createGroup(data: {
  name: string;
  description?: string;
  scheduledDays?: number[];
  enableSpecialFeatures?: boolean;
}) {
  const res = await apiClient.post<{ success: boolean; message: string; group: GroupItem }>('/groups', data);
  return res.data;
}

export async function searchGroups(q: string = '') {
  const res = await apiClient.get<{ success: boolean; isTopFive?: boolean; groups: GroupSearchResult[] }>('/groups/search', {
    params: { q },
  });
  return res.data;
}

export async function requestToJoinGroup(groupIdOrCode: string) {
  const res = await apiClient.post<{ success: boolean; message: string; request: any }>(
    `/groups/${groupIdOrCode}/join-request`
  );
  return res.data;
}

export async function cancelJoinRequest(groupId: string) {
  const res = await apiClient.delete<{ success: boolean; message: string }>(`/groups/${groupId}/join-request`);
  return res.data;
}

export async function fetchGroupJoinRequests(groupId: string) {
  const res = await apiClient.get<{ success: boolean; requests: GroupJoinRequestItem[] }>(`/groups/${groupId}/requests`);
  return res.data;
}

export async function respondToJoinRequest(groupId: string, requestId: string, action: 'ACCEPT' | 'REJECT') {
  const res = await apiClient.post<{ success: boolean; message: string }>(
    `/groups/${groupId}/requests/${requestId}/respond`,
    { action }
  );
  return res.data;
}

export async function fetchGroupDetails(id: string) {
  const res = await apiClient.get<{ success: boolean; group: GroupDetail }>(`/groups/${id}`);
  return res.data;
}

export async function leaveGroup(id: string) {
  const res = await apiClient.post<{ success: boolean; message: string }>(`/groups/${id}/leave`);
  return res.data;
}

export async function fetchGroupLeaderboard(
  id: string,
  type: 'streak' | 'weekly' = 'streak',
  activity?: 'overall' | 'daily' | 'potd'
) {
  const res = await apiClient.get<GroupLeaderboardResponse>(`/groups/${id}/leaderboard`, {
    params: { type, activity },
  });
  return res.data;
}

export async function fetchGroupNotes(id: string) {
  const res = await apiClient.get<{ success: boolean; notes: GroupNoteItem[] }>(`/groups/${id}/notes`);
  return res.data;
}

export async function promoteMemberToAdmin(id: string, targetUserId: string) {
  const res = await apiClient.post<{ success: boolean; message: string }>(
    `/groups/${id}/members/${targetUserId}/promote`
  );
  return res.data;
}

export async function removeMemberFromGroup(id: string, targetUserId: string) {
  const res = await apiClient.delete<{ success: boolean; message: string }>(`/groups/${id}/members/${targetUserId}`);
  return res.data;
}

export async function updateGroup(
  id: string,
  data: {
    name?: string;
    description?: string | null;
    scheduledDays?: number[];
    hiddenFrom?: string[];
    visibleOnlyTo?: string[];
  }
) {
  const res = await apiClient.put<{ success: boolean; message: string; group: GroupDetail }>(`/groups/${id}`, data);
  return res.data;
}

export async function updateMemberGroupPrivacy(id: string, hiddenFrom: string[]) {
  const res = await apiClient.put<{ success: boolean; message: string; hiddenFrom: string[] }>(
    `/groups/${id}/member-privacy`,
    { hiddenFrom }
  );
  return res.data;
}

export async function fetchAllOwnerJoinRequests() {
  const res = await apiClient.get<{ success: boolean; requests: OwnerJoinRequestItem[] }>('/groups/all-requests');
  return res.data;
}

export async function inviteToGroup(id: string, data: { inviteeUserId?: string; inviteeUsername?: string }) {
  const res = await apiClient.post<{ success: boolean; message: string; invitation: any }>(`/groups/${id}/invite`, data);
  return res.data;
}

export async function fetchUserGroupInvitations() {
  const res = await apiClient.get<{ success: boolean; invitations: GroupInvitationItem[] }>('/groups/invitations');
  return res.data;
}

export async function respondToGroupInvitation(invitationId: string, action: 'ACCEPT' | 'REJECT') {
  const res = await apiClient.post<{ success: boolean; message: string; groupId?: string }>(
    `/groups/invitations/${invitationId}/respond`,
    { action }
  );
  return res.data;
}

export async function makeGroupTask(id: string) {
  const res = await apiClient.post<{ success: boolean; message: string; task: any }>(`/groups/${id}/make-task`);
  return res.data;
}

export async function removeGroupTask(id: string) {
  const res = await apiClient.delete<{ success: boolean; message: string }>(`/groups/${id}/task`);
  return res.data;
}

export const fetchGroupLeaderboards = fetchGroupLeaderboard;
export type Group = GroupItem;
export type GroupMember = GroupMemberItem;

// ========================================================
// LINKEDIN GROUP GAMES DEDICATED TYPES & API
// ========================================================

export interface LinkedInGameItem {
  gameId: string;
  name: string;
  description: string;
  tagline: string;
  isCommitted: boolean;
  currentStreak: number;
  longestStreak: number;
  completedToday: boolean;
  todayNote: string | null;
  freezeBalance: number;
  freezeRechargeDays: number;
  totalCompletions: number;
  lastCompletedDate: string | null;
  completionsHistory: {
    completionDate: string;
    completedAt: string;
    studyNote?: string | null;
  }[];
  freezeLogs: {
    protectedDate: string;
    usedAt: string;
  }[];
}

export interface LinkedInGameLeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  username: string;
  profileImage: string | null;
  role: string;
  currentStreak: number;
  longestStreak: number;
  totalCompletions: number;
  completedToday: boolean;
  todayNote: string | null;
  lastCompletedDate: string | null;
}

export async function fetchLinkedInGames(groupId: string): Promise<{
  success: boolean;
  groupId: string;
  groupName: string;
  games: LinkedInGameItem[];
  totalGamesCount: number;
}> {
  const res = await apiClient.get(`/groups/${groupId}/linkedin-games`);
  return res.data;
}

export async function fetchSingleLinkedInGame(
  groupId: string,
  gameId: string
): Promise<{
  success: boolean;
  groupId: string;
  groupName: string;
  game: LinkedInGameItem;
  leaderboard: LinkedInGameLeaderboardEntry[];
}> {
  const res = await apiClient.get(`/groups/${groupId}/linkedin-games/${gameId}`);
  return res.data;
}

export async function completeLinkedInGame(
  groupId: string,
  gameId: string,
  data?: { studyNote?: string; completionDate?: string }
): Promise<{
  success: boolean;
  message: string;
  game: LinkedInGameItem;
  leaderboard: LinkedInGameLeaderboardEntry[];
}> {
  const res = await apiClient.post(`/groups/${groupId}/linkedin-games/${gameId}/complete`, data || {});
  return res.data;
}

export async function uncompleteLinkedInGame(
  groupId: string,
  gameId: string,
  data?: { completionDate?: string }
): Promise<{
  success: boolean;
  message: string;
  game: LinkedInGameItem;
  leaderboard: LinkedInGameLeaderboardEntry[];
}> {
  const res = await apiClient.post(`/groups/${groupId}/linkedin-games/${gameId}/uncomplete`, data || {});
  return res.data;
}

export async function fetchLinkedInGameLeaderboard(
  groupId: string,
  gameId: string
): Promise<{
  success: boolean;
  groupId: string;
  gameId: string;
  leaderboard: LinkedInGameLeaderboardEntry[];
}> {
  const res = await apiClient.get(`/groups/${groupId}/linkedin-games/${gameId}/leaderboard`);
  return res.data;
}

export async function updateLinkedInGameCommitment(
  groupId: string,
  gameId: string,
  isCommitted: boolean
): Promise<{
  success: boolean;
  message: string;
  game: LinkedInGameItem;
}> {
  const res = await apiClient.put(`/groups/${groupId}/linkedin-games/${gameId}/commitment`, {
    isCommitted,
  });
  return res.data;
}

// ========================================================
// GENERIC SPECIAL GROUP CLIENT API (LeetCode, GFG, etc.)
// ========================================================

export interface SpecialGroupActivityStatus {
  id: 'daily' | 'potd' | string;
  taskId: string;
  name: string;
  shortLabel: string;
  tagline: string;
  description: string;
  currentStreak: number;
  longestStreak: number;
  completedToday: boolean;
  todayStudyNote: string | null;
  isCommitted: boolean;
  lastCompletedDate: string | null;
  completionsCount: number;
}

export interface SpecialGroupMemberView {
  groupId: string;
  groupName: string;
  platform: 'LEETCODE' | 'GEEKSFORGEEKS' | string;
  displayName: string;
  activityModel: string;
  isPotdCommitted: boolean;
  activities: SpecialGroupActivityStatus[];
}

export async function fetchSpecialGroupActivities(groupId: string): Promise<{
  success: boolean;
  specialGroup: SpecialGroupMemberView;
}> {
  const res = await apiClient.get(`/groups/${groupId}/special-activities`);
  return res.data;
}

export async function completeSpecialActivity(
  groupId: string,
  activityType: 'daily' | 'potd',
  studyNote?: string
): Promise<{
  success: boolean;
  message: string;
  completedActivity: string;
  specialGroup: SpecialGroupMemberView;
}> {
  return keepalivePost(`/groups/${groupId}/special-activities/${activityType}/complete`, {
    studyNote,
  });
}

export async function uncompleteSpecialActivity(
  groupId: string,
  activityType: 'daily' | 'potd'
): Promise<{
  success: boolean;
  message: string;
  uncompletedActivity: string;
  specialGroup: SpecialGroupMemberView;
}> {
  return keepalivePost(`/groups/${groupId}/special-activities/${activityType}/uncomplete`);
}

export async function updateGroupMemberCommitment(
  groupId: string,
  isPotdCommitted: boolean
): Promise<{
  success: boolean;
  message: string;
  isPotdCommitted: boolean;
}> {
  const res = await apiClient.patch(`/groups/${groupId}/commitment`, {
    isPotdCommitted,
  });
  return res.data;
}

// ─── Duolingo Special Group API ──────────────────────────────────────────────

export interface DuolingoCourseItem {
  courseId: string;
  name: string;
  emoji: string;
  category: 'language' | 'other';
  isCommitted: boolean;
  currentStreak: number;
  longestStreak: number;
  completedToday: boolean;
  todayNote: string | null;
  freezeBalance: number;
  freezeRechargeDays: number;
  totalCompletions: number;
  lastCompletedDate: string | null;
  completionsHistory?: any[];
}

export interface DuolingoCoursesResponse {
  success: boolean;
  groupId: string;
  groupName: string;
  courses: DuolingoCourseItem[];
  committedCount: number;
  courseLimit: number;
  totalCourses: number;
}

export interface DuolingoLeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  username: string;
  profileImage: string | null;
  role: string;
  currentStreak: number;
  longestStreak: number;
  totalCompletions: number;
  completedToday: boolean;
  todayNote: string | null;
  lastCompletedDate: string | null;
}

export async function fetchDuolingoCourses(groupId: string): Promise<DuolingoCoursesResponse> {
  const res = await apiClient.get(`/groups/${groupId}/duolingo/courses`);
  return res.data;
}

export async function commitDuolingoCourse(groupId: string, courseId: string): Promise<{
  success: boolean;
  message: string;
  course: DuolingoCourseItem;
}> {
  const res = await apiClient.post(`/groups/${groupId}/duolingo/commit`, { courseId });
  return res.data;
}

export async function uncommitDuolingoCourse(groupId: string, courseId: string): Promise<{
  success: boolean;
  message: string;
  course: DuolingoCourseItem;
}> {
  const res = await apiClient.post(`/groups/${groupId}/duolingo/uncommit`, { courseId });
  return res.data;
}

export async function completeDuolingoCourse(
  groupId: string,
  courseId: string,
  studyNote?: string
): Promise<{
  success: boolean;
  message: string;
  course: DuolingoCourseItem;
  leaderboard?: DuolingoLeaderboardEntry[];
  overallStreak?: { currentStreak: number; longestStreak: number } | null;
  streak?: { currentStreak: number; longestStreak: number } | null;
  totalPoints?: number | null;
}> {
  return keepalivePost(`/groups/${groupId}/duolingo/courses/${courseId}/complete`, { studyNote });
}

export async function uncompleteDuolingoCourse(
  groupId: string,
  courseId: string
): Promise<{
  success: boolean;
  message: string;
  course: DuolingoCourseItem;
  overallStreak?: { currentStreak: number; longestStreak: number } | null;
  streak?: { currentStreak: number; longestStreak: number } | null;
  totalPoints?: number | null;
}> {
  return keepalivePost(`/groups/${groupId}/duolingo/courses/${courseId}/uncomplete`);
}

export async function completeAllDuolingoCourses(
  groupId: string,
  studyNote?: string
): Promise<{
  success: boolean;
  message: string;
  newlyCompleted: number;
  alreadyCompleted: number;
  totalCommitted: number;
  dashboardStreak: any;
  overallStreak?: { currentStreak: number; longestStreak: number } | null;
  streak?: { currentStreak: number; longestStreak: number } | null;
  totalPoints?: number | null;
}> {
  return keepalivePost(`/groups/${groupId}/duolingo/complete-all`, { studyNote });
}

export async function uncompleteAllDuolingoCourses(
  groupId: string
): Promise<{
  success: boolean;
  message: string;
  dashboardStreak: any;
  overallStreak?: { currentStreak: number; longestStreak: number } | null;
  streak?: { currentStreak: number; longestStreak: number } | null;
  totalPoints?: number | null;
}> {
  return keepalivePost(`/groups/${groupId}/duolingo/uncomplete-all`);
}

export async function fetchDuolingoCourseLeaderboard(
  groupId: string,
  courseId: string
): Promise<{
  success: boolean;
  groupId: string;
  courseId: string;
  leaderboard: DuolingoLeaderboardEntry[];
}> {
  const res = await apiClient.get(`/groups/${groupId}/duolingo/leaderboard/${courseId}`);
  return res.data;
}

export async function fetchDuolingoDashboardStreak(groupId: string): Promise<{
  success: boolean;
  currentStreak: number;
  longestStreak: number;
  completedToday: boolean;
  committedCount: number;
  totalCourses: number;
  coursesCompletedToday: number;
}> {
  const res = await apiClient.get(`/groups/${groupId}/duolingo/dashboard-streak`);
  return res.data;
}



