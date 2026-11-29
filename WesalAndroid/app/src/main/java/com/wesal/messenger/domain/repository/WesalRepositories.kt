package com.wesal.messenger.domain.repository

import android.app.Activity
import android.net.Uri
import com.google.firebase.auth.PhoneAuthProvider
import com.wesal.messenger.core.util.ClassPlaneRouter
import com.wesal.messenger.core.util.ReferralGiftLogic
import com.wesal.messenger.domain.model.*
import kotlinx.coroutines.flow.Flow

sealed interface PhoneAuthEvent {
    data class CodeSent(
        val verificationId: String,
        val resendingToken: PhoneAuthProvider.ForceResendingToken
    ) : PhoneAuthEvent
    data class Verified(val uid: String, val isNewProfile: Boolean) : PhoneAuthEvent
    data class Error(val messageAr: String, val messageEn: String) : PhoneAuthEvent
}

interface AuthRepository {
    val currentUserId: String?
    val isLoggedIn: Boolean
    val currentUserDisplayName: String?
    val currentUserEmail: String?
    /** The signed-in Auth user's phone number, when the account carries one
     *  (phone-registered accounts created via the OTP flow, or legacy Firebase
     *  phone-auth accounts). Presence means the number was OTP-verified. The
     *  OTP flow's accounts are anonymous-auth (their Auth user carries no
     *  phone), so for those this falls back to the number verified in THIS
     *  session for the current uid. */
    val currentUserPhoneNumber: String?
    fun observeAuthState(): Flow<String?>
    suspend fun signInWithGoogleIdToken(idToken: String): Result<Boolean>
    suspend fun signInWithEmail(email: String, password: String): Result<Boolean>
    suspend fun signUpWithEmail(email: String, password: String, fullName: String = ""): Result<Boolean>
    suspend fun sendPasswordReset(email: String): Result<Unit>
    /**
     * Phone LOGIN (sign-in screen): ask the Supabase phone backend to
     * generate + deliver a 6-digit code for [phoneE164]. The backend binds
     * the code challenge to a Firebase uid, so this first establishes the
     * phone-login session — a fresh Firebase Anonymous session for the new
     * account (replacing the active session in add-account mode, exactly as
     * the old custom-token sign-in replaced it at verify time). Success
     * value = the delivery channel the backend used ("whatsapp" / "sms").
     */
    suspend fun sendPhoneOtp(phoneE164: String): Result<String>
    /**
     * Phone verification for the CURRENTLY signed-in account (the mandatory
     * gate / profile verify): same backend send as [sendPhoneOtp], but the
     * challenge is bound to the signed-in user's own uid — no session is
     * created or replaced.
     */
    suspend fun sendPhoneOtpForCurrentUser(phoneE164: String): Result<String>
    /**
     * Phone registration / sign-in: verify the code with the Supabase
     * backend, which binds the number to the phone-login session's uid in
     * the verified_phones registry; that anonymous session IS the account,
     * so the standard ban gates + skeleton/profile routing then run on it.
     * Success value = needsSetup.
     */
    suspend fun verifyPhoneOtpAndSignIn(phoneE164: String, code: String): Result<Boolean>
    /**
     * Mandatory gate / linking for an already signed-in account: verify the
     * code with the Supabase backend (the registry row it writes is the
     * authority), then best-effort mirror phone + isPhoneVerified +
     * phoneHash and the phone_uniqueness lock into Firestore.
     */
    suspend fun verifyPhoneOtpForCurrentUser(phoneE164: String, code: String): Result<Unit>
    /**
     * True when the Supabase verified_phones registry holds a row for
     * [uid]. The registry is the authority for the mandatory gate; the user
     * doc's isPhoneVerified is only its best-effort mirror. Network-bound
     * and fail-closed: any error reads as "not verified".
     */
    suspend fun isPhoneVerifiedInRegistry(uid: String): Boolean
    /**
     * Round 11 (item 1): registry-keyed self-heal of the users-doc phone
     * mirror. Fire-and-forget: when the Supabase registry holds a row for
     * [uid], the Firestore doc is patched (diff-only) to carry exactly the
     * registry's phoneNumber/phoneHash/phoneDigits with isPhoneVerified —
     * the permanent fix for a verified account staying invisible to
     * contacts discovery because its mirror was lost. When NO row exists,
     * nothing is ever stamped from local fields. Idempotent and throttled
     * per uid; safe to call on sign-in, app start and profile load.
     */
    fun healVerifiedPhoneMirror(uid: String)
    /**
     * Abandons an in-flight phone login: when the current session is the
     * anonymous session [sendPhoneOtp] created for it, sign it out (the
     * account it replaced stays in the saved-accounts list for one-tap
     * re-entry). No-op in every other state.
     */
    suspend fun abandonPhoneLoginSession()
    suspend fun completeUserProfile(
        displayName: String,
        bio: String,
        photoUri: Uri?,
        wesalId: String? = null,
        phoneE164: String? = null,
        birthDate: String? = null,
        hideBirthDate: Boolean = false,
        locationGranted: Boolean = false,
        locationGraceStartedAt: Long = 0L
    ): Result<WesalUser>

    /**
     * Round 13 (Addendum J): re-applies a locally queued profile
     * completion (see PendingProfileLogic) for the CURRENT account.
     * Returns true when no pending record remains afterwards (committed,
     * or dropped because its failure is user-fixable and can never land);
     * false when an infrastructure failure kept it queued for a later
     * retry. Never throws.
     */
    suspend fun retryPendingProfileCompletion(): Boolean
    suspend fun syncFcmToken()
    suspend fun signOut(): Result<Unit>
    suspend fun deleteAccountPermanently(passwordForReauth: String? = null, googleIdTokenForReauth: String? = null): Result<Unit>
    suspend fun signInGuestForSupport(): Result<String>
    fun observeSavedAccounts(): Flow<List<SavedWesalAccount>>
    suspend fun removeSavedAccount(uid: String)
    suspend fun clearActiveSessionForSwitch(previousUid: String? = null)
}

interface UserRepository {
    fun observeCurrentUser(): Flow<WesalUser?>
    fun observeUser(uid: String): Flow<WesalUser?>

    /** Round 13 (Addendum L2): tri-state variant — load failure is not "not found". */
    fun observeUserState(uid: String): Flow<com.wesal.messenger.domain.model.UserLoadState>
    suspend fun getUserOnce(uid: String): WesalUser?
    suspend fun findUserByPublicIdOrUid(idOrUid: String): WesalUser?
    suspend fun findExactUserByNumericId(numericId: String): WesalUser?
    /**
     * Unfiltered variants of the two resolvers above (spec §4.7, round 4 P2-2): the public
     * resolvers return null for hidden/deleted/banned accounts (mirroring searchUsers'
     * consider() filter exactly); these return the raw matched account and exist ONLY for
     * admin-panel and invite/referral flows that legitimately need it.
     */
    suspend fun findUserByPublicIdOrUidUnfiltered(idOrUid: String): WesalUser?
    suspend fun findExactUserByNumericIdUnfiltered(numericId: String): WesalUser?
    suspend fun searchUsers(query: String): List<WesalUser>
    /** Spec §4.4 (round 4 P2-1): one-shot backfill of the `nameSearchKey` field for user docs that lack it. Returns how many docs were written. */
    suspend fun backfillNameSearchKeys(limit: Int = 500): Result<Int>
    suspend fun listDiscoverableUsers(limit: Int = 30): List<WesalUser>
    suspend fun findUsersByPhoneHashes(phoneHashes: List<String>): Map<String, WesalUser>

    /**
     * Round 11 (item 5): LIVE variant of [findUsersByPhoneHashes] — chunked
     * (30) snapshot listeners over the users phoneHash queries, merged into
     * one phoneHash → user map that re-emits whenever a matching doc
     * appears or changes (a contact who registers while the contacts
     * screen is open shows up without a reopen). Acceptance mirrors the
     * one-shot path's Firestore arm: the doc's stored phoneHash must be
     * one of the queried hashes (query-proven) and its isPhoneVerified
     * flag must be set; the usual hidden/banned/deleted/self filters
     * apply. Listeners live only while the flow is collected.
     */
    fun observeUsersByPhoneHashes(phoneHashes: List<String>): Flow<Map<String, WesalUser>>
    suspend fun updateProfile(
        displayName: String,
        bio: String,
        publicId: String,
        photoUri: Uri?,
        coverUri: Uri? = null,
        birthDate: String? = null,
        hideBirthDate: Boolean? = null,
        facebookUrl: String? = null,
        instagramUrl: String? = null,
        businessHours: BusinessHoursSchedule? = null
    ): Result<Unit>
    /** Saves ONLY the profile photo and/or cover (independent of name / ID / birth-date validation) and verifies it on the server. */
    suspend fun updateProfileImages(photoUri: Uri?, coverUri: Uri?, photoUserFramed: Boolean = false): Result<Unit>
    suspend fun ensureNumericIdAssigned(): String
    suspend fun updateOptionalPhone(rawPhone: String): Result<Unit>
    suspend fun updatePhoneValidated(e164Phone: String): Result<Unit>
    suspend fun removeOptionalPhone(): Result<Unit>
    suspend fun removeProfilePhoto(): Result<Unit>
    suspend fun removeProfileCover(): Result<Unit>
    suspend fun updatePrivacySettings(settings: PrivacySettings): Result<Unit>
    suspend fun updateLocationStatus(granted: Boolean, graceStartedAt: Long): Result<Unit>
    suspend fun updatePresenceHeartbeat(isOnline: Boolean, activityType: String = "", activityChatId: String = "", participantsCount: Int = 0)
    suspend fun blockUser(targetUid: String): Result<Unit>
    suspend fun unblockUser(targetUid: String): Result<Unit>
    suspend fun reportUser(
        targetUid: String,
        reason: String,
        targetType: String = "USER",
        targetChatId: String = "",
        targetMessageId: String = "",
        targetContentSnapshot: String = ""
    ): Result<Unit>
    fun observeSessions(): Flow<List<DeviceSession>>
    /** Spec §13.4 (round 4 P1-10): LOADING/READY/ERROR state for the sessions listener. */
    fun observeSessionsSyncState(): Flow<com.wesal.messenger.domain.model.ChatListSyncState>
    suspend fun revokeSession(sessionId: String): Result<Unit>
    suspend fun revokeAllOtherSessions(): Result<Unit>
    suspend fun createSessionLinkToken(): Result<String>

    // Profile Visitors (Sec 23)
    suspend fun recordProfileVisit(targetUid: String)
    fun observeProfileVisitors(): Flow<List<ProfileVisitor>>
    // R17 (G-29): the latest listener failure as user-readable text, or
    // null while the visitors listener is healthy. The list flow alone
    // cannot carry a failure — it used to swallow it into an empty list.
    fun observeProfileVisitorsError(): Flow<String?>
    suspend fun clearProfileVisitors(): Result<Unit>

    // Super Admin, Delegated Moderators & Comprehensive 22-Section Management (10001 & 10002)
    fun observeIsSuperAdmin(): Flow<Boolean>
    suspend fun isSuperAdmin(): Boolean
    fun observeMyAdminPermissions(): Flow<AdminPermissions>
    fun observeModerators(): Flow<List<Pair<WesalUser, AdminPermissions>>>
    suspend fun setModeratorPermissions(targetUid: String, permissions: AdminPermissions?): Result<Unit>
    fun observeGlobalAppearance(): Flow<GlobalAppearanceConfig>
    suspend fun updateGlobalAppearance(config: GlobalAppearanceConfig): Result<Unit>
    fun observeAppUpdateConfig(): Flow<AppUpdateConfig>
    suspend fun updateAppUpdateConfig(config: AppUpdateConfig): Result<Unit>

    /**
     * Failover design §9.3 (stage 2): the admin plane override — the
     * SECONDARY manual control that writes
     * `system_config/message_plane` {plane: "supabase"|"firestore"}.
     * The automatic health-driven router stays primary; this only
     * changes the configured primary it consults.
     */
    suspend fun updateMessagePlaneConfig(plane: String): Result<Unit>

    /**
     * Round 23: the shared plane control behind BOTH the Settings
     * switch and the admin-panel card. Reads the current
     * [MessagePlanePreference] (this device's effective selection +
     * whether the fleet doc carries it yet).
     */
    suspend fun messagePlanePreference(): MessagePlanePreference

    /**
     * Round 23: the admin picks a plane ("auto" / "firestore" /
     * "supabase"). The pick applies on THIS device immediately —
     * persisted locally and fed to the router with NO Firestore round
     * trip gating it (it must work while Firestore writes are
     * quota-dead; that is precisely when it gets used) — and the
     * fleet doc write follows best-effort through
     * [updateMessagePlaneConfig]; while that write is outstanding the
     * pick stays persisted and is re-asserted on later launches until
     * it lands. Returns the resulting preference.
     */
    suspend fun setMessagePlanePreference(wireValue: String): Result<MessagePlanePreference>

    /**
     * Round 23: launch/foreground maintenance for the plane control —
     * seeds the «تلقائي» bootstrap on an admin's device when no fleet
     * doc and no local choice exist yet, and re-asserts an outstanding
     * local choice into the fleet doc. Best-effort and silent.
     */
    suspend fun bootstrapAndReassertMessagePlane()

    /**
     * Round 25 (owner addition): the per-class twin of
     * [messagePlanePreference] — the shared control state behind the
     * Settings cards and admin-panel cards for the presence+profiles
     * and call-signaling classes. Same view type, same semantics:
     * [MessagePlanePreference.selectedWire] is what THIS device
     * routes the class on; [MessagePlanePreference.fleetSynced] is
     * whether the fleet doc carries it yet.
     */
    suspend fun classPlanePreference(
        trafficClass: ClassPlaneRouter.TrafficClass
    ): MessagePlanePreference

    /**
     * Round 25 (owner addition): the per-class twin of
     * [setMessagePlanePreference] — local-first flip (DataStore +
     * [ClassPlaneRouter] hydration, no Firestore round trip), then a
     * best-effort fleet write of the class's field
     * (`presencePlane` / `callPlane`) in the same
     * `system_config/message_plane` doc, re-asserted on later
     * launches until it lands. Gated by the same on-device
     * [isPlaneAdminOnDevice] verdict as the message switch.
     */
    suspend fun setClassPlanePreference(
        trafficClass: ClassPlaneRouter.TrafficClass,
        wireValue: String
    ): Result<MessagePlanePreference>

    /**
     * Round 25 (owner addition): the per-class twin of
     * [bootstrapAndReassertMessagePlane] — seeds «تلقائي» per class on
     * an admin's device when neither a fleet value nor a local choice
     * exists, and re-asserts outstanding per-class picks.
     */
    suspend fun bootstrapAndReassertClassPlanes()

    /**
     * Round 24: whether the signed-in account may see and use the
     * plane switch, answered from ON-DEVICE knowledge of the account
     * (its numeric ID as stored locally by sign-in — the DataStore
     * account vault / own-profile snapshot — or the Firestore cache).
     * Never blocked by a Firestore server read: under a fully
     * quota-dead Firestore a genuine admin (10001/10002) still gets
     * the switch. This is the LOCAL gate only; the fleet write keeps
     * its own full-super-admin gate in [updateMessagePlaneConfig].
     */
    suspend fun isPlaneAdminOnDevice(): Boolean

    /**
     * Round 27 (owner screenshot rule): the LIVE on-device admin
     * verdict behind the FLAG_SECURE exemption — the same ordered
     * local sources [isPlaneAdminOnDevice] uses first (the DataStore
     * account vault, then the own-profile snapshot, resolved through
     * PlaneAdminGate), re-resolved whenever the signed-in account or
     * the vault changes, so an account switch to an admin lifts the
     * screenshot protection and a switch away re-applies it. Emits
     * false (fail-secure: protection ON) until an admin identity is
     * positively established locally; never waits on a Firestore
     * server read, so the exemption works while quota is dead.
     */
    fun observeIsAdminOnDevice(): Flow<Boolean>
    fun observeSubscriptionRequests(): Flow<List<SubscriptionRequest>>
    suspend fun refreshSubscriptionRequests(): List<SubscriptionRequest>
    fun observeMySubscriptionRequests(): Flow<List<SubscriptionRequest>>
    suspend fun submitSubscriptionRequest(
        requestType: String,
        desiredSeal: String,
        idUri: Uri,
        note: String,
        desiredFrameId: String = "",
        desiredGlowColor: String = ""
    ): Result<Unit>
    suspend fun reviewSubscriptionRequest(
        requestId: String,
        approved: Boolean,
        adminNote: String
    ): Result<Unit>
    suspend fun getAdminUsersList(limit: Int = 200): List<WesalUser>
    suspend fun adminSearchUsers(query: String): List<WesalUser>
    suspend fun adminGetUserFullDetails(targetUid: String, reason: String = "Admin inspection"): Result<WesalUser>
    suspend fun computeAdminStats(): AdminDashboardStats

    /**
     * Round 32: failure-aware admin statistics load. Identical to
     * [computeAdminStats] while Firestore is healthy; when the
     * Firestore walk FAILS, the Supabase admin-directory mirror fills
     * the statistics it can honestly support (the returned display
     * marks the rest unavailable). Returns null only when BOTH loads
     * failed — the panel renders its honest unavailable state.
     */
    suspend fun loadAdminStats(): com.wesal.messenger.core.util.AdminMirrorFallbackLogic.StatsDisplay?

    /**
     * Round 32: failure-aware admin users-list load, same contract
     * as [loadAdminStats] for [getAdminUsersList]: Firestore when it
     * loads, the admin-directory mirror when the Firestore load
     * failed, [com.wesal.messenger.core.util.AdminMirrorFallbackLogic.ListSource.UNAVAILABLE]
     * when both failed.
     */
    suspend fun loadAdminUsers(limit: Int = 250): com.wesal.messenger.core.util.AdminMirrorFallbackLogic.UsersDisplay

    /**
     * Round 32: admin search served by the admin-directory mirror —
     * used by the panel only while its users list is mirror-sourced
     * (i.e. Firestore is unreachable). Returns an empty list on any
     * mirror failure; the panel's search box is a convenience surface
     * over the already-loaded mirror list in that state.
     */
    suspend fun searchAdminMirrorUsers(query: String): List<WesalUser>
    suspend fun setAccountVerification(
        targetUid: String,
        verified: Boolean,
        note: String = "",
        verificationType: String = "BLUE",
        expiresAt: Long = 0L,
        durationLabel: String = "",
        glowEnabled: Boolean = true,
        glowIntensity: Float = 0.7f,
        verificationGlowColor: String = ""
    ): Result<Unit>
    suspend fun setAccountFrame(
        targetUid: String,
        frameId: String,
        expiresAt: Long = 0L,
        durationLabel: String = ""
    ): Result<Unit>
    /**
     * Round 12 (addendum 6): write-back half of gift auto-revert. When the
     * signed-in user's own doc carries a TIMED gift whose expiry passed,
     * restore the pre-gift snapshot fields onto the doc and clear the gift
     * marker. Rendering already reverts read-side in toWesalUser; this
     * makes the stored doc converge. No-op when nothing expired.
     */
    suspend fun revertExpiredGiftGrants(uid: String)
    /**
     * Round 12 (addendum 11): the one-time automatic welcome gift. When
     * the signed-in user's own doc shows the fully-registered state
     * (completed profile + verified phone) and the gift was never
     * granted, equip the welcome frame for one hour through the
     * addendum-6 snapshot machinery and stamp `welcomeGiftGrantedAt`.
     *
     * Referral upgrade (owner's idea, 2026-11-27): when the account was
     * created through an invite (attribution stamp `referredByUid`, or
     * the locally persisted invite id as pre-stamp evidence), the same
     * once-ever grant delivers the package the invite message promises —
     * the welcome frame for 24 hours PLUS a timed gift verification
     * badge for 24 hours (addendum-6 badge machinery; see
     * [ReferralGiftLogic] for the per-slot MARK_ONLY discipline).
     *
     * Returns what was actually granted (the caller announces exactly
     * that); [ReferralGiftLogic.Outcome.NONE] for already-granted /
     * not-yet-eligible / superseded-by-an-admin-gift. A denied write
     * (rules arm not yet deployed) leaves the stamp unset so a later
     * entry retries.
     */
    suspend fun grantWelcomeGiftIfEligible(uid: String): ReferralGiftLogic.Outcome
    // Self-service frame choice: succeeds only for a blank frameId, a frameId in the
    // caller's grantedFrameIds, or an admin caller (mirrored by firestore.rules).
    suspend fun setOwnFrame(frameId: String): Result<Unit>
    // Round 34: self-service glow-blend choice (a FrameGlowBlend key; "" =
    // the frame's own colours). Free personalization — no grant required.
    suspend fun setOwnGlowBlend(blendKey: String): Result<Unit>
    suspend fun setAccountIcon(targetUid: String, iconId: String, iconUrl: String): Result<Unit>
    suspend fun setAccountNameplateColor(targetUid: String, colorKey: String): Result<Unit>
    suspend fun setGlobalCustomerFrameEnabled(enabled: Boolean): Result<Int>
    suspend fun setGlobalCustomerDefaults(
        enabled: Boolean,
        frameId: String,
        iconId: String,
        iconUrl: String
    ): Result<Int>
    suspend fun getGlobalCustomerFrameEnabled(): Boolean
    suspend fun setAccountNeonStyle(
        targetUid: String,
        neonColor: String,
        glowIntensity: Float,
        enabled: Boolean = true
    ): Result<Unit>
    suspend fun setAccountHiddenFromSearch(targetUid: String, hidden: Boolean, reason: String = ""): Result<Unit>
    suspend fun banUser(
        targetUid: String,
        permanent: Boolean,
        expiresAt: Long,
        reason: String,
        blockEmailAndVerifiedPhone: Boolean = true
    ): Result<Unit>
    suspend fun deleteAccountPermanently(targetUid: String, reason: String): Result<Unit>
    suspend fun unbanUser(targetUid: String, note: String = ""): Result<Unit>
    suspend fun adminDeleteUser(targetUid: String, permanent: Boolean): Result<Unit>
    suspend fun warnUser(targetUid: String, reason: String): Result<Unit>
    fun observeAdminReports(): Flow<List<AdminReportRecord>>
    suspend fun updateReportStatus(reportId: String, status: String, adminNote: String = "", resolutionAction: String = ""): Result<Unit>
    suspend fun adminLogReportChatInspection(reportId: String, chatId: String, targetUid: String, reason: String)
    fun observeVerificationAuditLogs(): Flow<List<VerificationAuditLog>>
    fun observeHiddenAuditLogs(): Flow<List<VerificationAuditLog>>
    fun observeAdminActionLogs(): Flow<List<VerificationAuditLog>>
    suspend fun deleteAuditLog(collectionName: String, logId: String): Result<Unit>
    suspend fun clearAuditLogs(collectionName: String): Result<Unit>
    suspend fun getWelcomeConfig(): SystemWelcomeConfig
    suspend fun updateWelcomeConfig(enabled: Boolean, template: String): Result<Unit>
    suspend fun sendWelcomeTestToSelf(): Result<Unit>
    suspend fun publishOfficialAnnouncement(title: String, body: String): Result<Unit>
    /**
     * Spec §9.6 (round 4 P1-7): sets the official identity photo — writes the official
     * chat docs' photo field (`groupAvatarUrl` on chats/wesal_official_<uid>) and the
     * team channel doc's `avatarUrl` (channels/wesal_official_team_channel).
     * Permission-gated: full super admin or canManageFramesAndNeon.
     */
    suspend fun updateOfficialChatIdentity(photoUrl: String): Result<Unit>
    fun observeOfficialAnnouncements(): Flow<List<OfficialAnnouncement>>

    // Contact Requests, Friendship Gating, Custom Lists & Events
    fun observeContactRequests(): Flow<List<ContactRequest>>
    fun observeMyReferrals(): Flow<List<WesalUser>>
    suspend fun sendContactRequest(targetUid: String): Result<ContactRequest>
    suspend fun acceptContactRequest(requestId: String): Result<Unit>
    suspend fun rejectContactRequest(requestId: String): Result<Unit>
    suspend fun holdContactRequest(requestId: String): Result<Unit>
    suspend fun cancelOrRemoveContactRequest(requestId: String): Result<Unit>
    suspend fun areContactsAccepted(peerUid: String): Boolean
    fun observeContactLists(): Flow<List<ContactLabelList>>
    /** Spec §13.4 (round 4 P1-10): LOADING/READY/ERROR state for the contact-lists listener. */
    fun observeContactListsSyncState(): Flow<com.wesal.messenger.domain.model.ChatListSyncState>
    suspend fun upsertContactList(listId: String?, name: String, memberUids: List<String>): Result<ContactLabelList>
    suspend fun addUidToContactList(listId: String, uid: String): Result<Unit>
    suspend fun removeUidFromContactList(listId: String, uid: String): Result<Unit>
    suspend fun deleteContactList(listId: String): Result<Unit>
    fun observeAppEvents(): Flow<List<AppEventItem>>
    suspend fun createAppEvent(title: String, description: String, locationName: String, eventTime: Long): Result<AppEventItem>
    suspend fun deleteAppEvent(eventId: String): Result<Unit>
    suspend fun rsvpAppEvent(eventId: String, join: Boolean): Result<Unit>

    // Self customization (nameplate color + library icon + group privacy) & Support Tickets
    suspend fun updateSelfCustomization(
        nameplateColor: String? = null,
        iconId: String? = null,
        iconUrl: String? = null,
        photoRemovedBg: Boolean? = null
    ): Result<Unit>
    suspend fun updateGroupAddPrivacy(privacy: GroupAddPrivacy): Result<Unit>
    suspend fun submitSupportTicket(subject: String, message: String, attachmentUri: Uri? = null): Result<String>
    fun observeMySupportTickets(): Flow<List<SupportTicket>>
    fun observeAllSupportTickets(): Flow<List<SupportTicket>>
    fun observeSupportTicketMessages(ticketId: String): Flow<List<SupportTicketMessage>>
    suspend fun replySupportTicket(ticketId: String, text: String, updateStatus: String? = null): Result<Unit>
    suspend fun updateSupportTicketStatus(ticketId: String, status: String): Result<Unit>
}

interface ChatRepository {
    fun observeChats(): Flow<List<ChatPreview>>
    /**
     * Unpaged variant of [observeChats] for picker/lookup consumers — forward
     * targets, camera share targets, profile direct-chat / mutual-groups
     * (review M-3). The main chats list keeps the paged [observeChats]; this
     * flow does not drive [observeChatListState].
     */
    fun observeAllChats(): Flow<List<ChatPreview>>
    /** True while the paged [observeChats] listener's latest page came back full (review MINOR-4). */
    fun observeChatsHasMore(): Flow<Boolean>
    /** Loading/error state for the chats list, driven by the same snapshot listener. */
    fun observeChatListState(): Flow<com.wesal.messenger.domain.model.ChatListSyncState>
    /**
     * Round 12 (addendum 10b): the RAW message-request state of one chat
     * doc (no viewer-relative rewriting — see [ChatRequestState]).
     */
    fun observeChatRequestState(chatId: String): Flow<com.wesal.messenger.domain.model.ChatRequestState>
    /** Loading/error/cached state for the open chat's messages listener (spec §§1.2/13.4). */
    fun observeMessageSyncState(): Flow<com.wesal.messenger.domain.model.ChatListSyncState>
    /** Spec §13.3: grow the chats listener page (starts at 100, +100 per call, capped at 1000). */
    fun requestMoreChats()
    fun observeMessages(chatId: String): Flow<List<WesalMessage>>
    /**
     * Spec §13.3: one page of messages older than [beforeTimestamp] (ascending order);
     * a short page (< [pageSize]) means the beginning of the chat was reached.
     */
    suspend fun fetchOlderMessages(chatId: String, beforeTimestamp: Long, pageSize: Int = 60): List<WesalMessage>
    /**
     * The chat's whole history (ascending, capped at [maxMessages]) for the
     * profile shared-media gallery — document-cursor paged (review M-3).
     */
    suspend fun fetchChatMessagesForGallery(chatId: String, maxMessages: Int = 2000): List<WesalMessage>
    suspend fun getOrCreateDirectChat(peerUid: String): Result<String>

    /**
     * Round 13 (Item C): the deterministic direct-chat id for [peerUid]
     * (`dm_<sorted uids>`), computed locally with no I/O — null when
     * signed out or the peer is the caller. Lets open-chat entry points
     * navigate INSTANTLY and run creation/ensure in the background.
     */
    fun directChatIdFor(peerUid: String): String?

    /**
     * Round 13 (Item C): the support-chat id for [targetNumericId] when
     * the admin uid is already resolved on this device (cached by a
     * previous open), else null. No I/O.
     */
    fun cachedSupportChatId(targetNumericId: String = com.wesal.messenger.core.util.Constants.OWNER_ADMIN_NUMERIC_ID): String?

    /**
     * Round 13 (Item C): runs the full support-chat ensure (chat doc
     * create/update + the personalized welcome, exactly once) on a
     * background scope so the chat screen never waits for it.
     */
    fun ensureSupportChatInBackground(targetNumericId: String = com.wesal.messenger.core.util.Constants.OWNER_ADMIN_NUMERIC_ID)
    suspend fun openSupportChatByNumericId(targetNumericId: String = com.wesal.messenger.core.util.Constants.OWNER_ADMIN_NUMERIC_ID): Result<String>
    suspend fun ensureOfficialWelcomeChat(displayName: String, forceResend: Boolean = false): Result<Unit>
    suspend fun setChatOfficialWallpaper(chatId: String, wallpaperUrl: String?): Result<Unit>
    suspend fun sendTextMessage(
        chatId: String,
        text: String,
        replyTo: WesalMessage? = null,
        forwardedFromName: String? = null,
        clientMessageId: String? = null
    ): Result<Unit>

    /**
     * Failover design §5.2 rule 5 (stage 1): the outbox-replay existence
     * check. True when a message document with [messageId] already
     * exists in the chat — either committed on the server or durably
     * queued in the SDK's local mutation queue (a default-source read
     * sees both) — in which case replay must NOT re-send: the original
     * atomic batch already carried the chat summary, and re-running it
     * would double-increment the peer's unread count for one message.
     * Any read failure answers false (replay falls back to today's
     * re-send) and is reported to the backend health store.
     */
    suspend fun isOutboxMessageLanded(chatId: String, messageId: String): Boolean

    /**
     * Failover design §5.2 rule 5 (stage 2): the Supabase-plane arm of
     * the outbox-replay existence check — true when a row with
     * [messageId] already exists in the chat's plane store (via
     * msg-list's id mode), in which case replay must NOT re-send.
     * Any failure answers false (replay falls back to a re-send, which
     * the plane deduplicates by message id server-side).
     */
    suspend fun isOutboxMessageLandedOnPlane(chatId: String, messageId: String): Boolean

    /**
     * Failover stage 2: the store the most recent send attempt for
     * [messageId] actually targeted ("firestore"/"supabase" wire
     * names), recorded by the send path itself — the outbox's queued
     * re-enqueue stamps THIS instead of assuming Firestore, so replay
     * runs its existence check against the store that was attempted.
     * Null when no attempt was recorded in this process.
     */
    fun attemptedStoreFor(messageId: String): String?

    /**
     * Failover design §5.4/§6 (stage 2): fetch the caller's Supabase
     * inbox (per-chat last-message summaries + unread counters),
     * publish it for the chats-list merge, and run the bounded
     * Firestore summary-repair pass. Returns the fresh rows; empty on
     * any failure (the plane client reports health itself).
     */
    suspend fun refreshPlaneInbox(): List<com.wesal.messenger.domain.model.SupabaseInboxRow>
    fun sendMediaMessage(
        chatId: String,
        uri: Uri,
        type: MessageType,
        fileName: String,
        mimeType: String,
        sizeBytes: Long,
        durationMs: Long = 0L,
        waveform: List<Int> = emptyList(),
        caption: String = "",
        isViewOnce: Boolean = false,
        clientMessageId: String? = null
    ): Flow<Result<Float>>
    suspend fun markViewOnceOpened(chatId: String, messageId: String): Result<Unit>
    suspend fun sendLocationMessage(
        chatId: String,
        latitude: Double,
        longitude: Double,
        address: String,
        liveDurationMinutes: Int = 0
    ): Result<Unit>
    suspend fun setChatDisappearingTimer(chatId: String, durationSeconds: Long): Result<Unit>
    suspend fun setMessageRequestDecision(chatId: String, peerUid: String, decision: String): Result<Unit>
    suspend fun sendBusinessBroadcast(
        recipientUids: List<String>,
        text: String
    ): Result<Map<String, Boolean>>
    suspend fun setTyping(chatId: String, isTyping: Boolean)
    suspend fun markChatAsRead(chatId: String)
    suspend fun editMessage(chatId: String, messageId: String, newText: String): Result<Unit>
    suspend fun deleteMessageForMe(chatId: String, messageId: String): Result<Unit>
    suspend fun deleteMessageForEveryone(chatId: String, messageId: String): Result<Unit>
    suspend fun togglePinChat(chatId: String, pinned: Boolean): Result<Unit>
    suspend fun toggleMuteChat(chatId: String, muted: Boolean): Result<Unit>
    suspend fun toggleArchiveChat(chatId: String, archived: Boolean): Result<Unit>
    suspend fun deleteChat(chatId: String, forEveryone: Boolean = false): Result<Unit>
    suspend fun clearChatMessagesForMe(chatId: String): Result<Unit>
    suspend fun decryptMediaToCache(message: WesalMessage): Result<java.io.File>
    /** Spec §8.3: remove every locally cached row of a chat (used when it becomes hidden). */
    suspend fun purgeHiddenChatCache(chatId: String)

    // Separate Broadcast Lists (distinct from Groups; sender-only)
    fun observeBroadcastLists(): Flow<List<BroadcastList>>
    suspend fun createBroadcastList(name: String, recipientUids: List<String>): Result<BroadcastList>
    suspend fun updateBroadcastList(listId: String, name: String, recipientUids: List<String>): Result<Unit>
    suspend fun deleteBroadcastList(listId: String): Result<Unit>
}

interface GroupRepository {
    fun observeUserGroups(): Flow<List<GroupInfo>>
    fun observeGroup(groupId: String): Flow<GroupInfo?>
    suspend fun findGroupByInviteCode(code: String): GroupInfo?
    suspend fun createGroup(
        name: String,
        description: String,
        memberIds: List<String>,
        avatarUri: Uri?,
        joinMode: GroupJoinMode = GroupJoinMode.OPEN
    ): Result<GroupInfo>
    suspend fun updateGroupInfo(groupId: String, name: String, description: String, avatarUri: Uri?): Result<Unit>
    suspend fun updateGroupJoinMode(groupId: String, joinMode: GroupJoinMode): Result<Unit>
    suspend fun regenerateGroupInviteCode(groupId: String): Result<String>
    suspend fun requestJoinGroup(groupId: String): Result<Unit>
    fun observeGroupJoinRequests(groupId: String): Flow<List<GroupJoinRequest>>
    suspend fun approveGroupJoinRequest(groupId: String, requestId: String, requesterUid: String): Result<Unit>
    suspend fun rejectGroupJoinRequest(groupId: String, requestId: String): Result<Unit>
    suspend fun addMembers(groupId: String, newMemberIds: List<String>): Result<Unit>
    suspend fun removeMember(groupId: String, targetUid: String): Result<Unit>
    suspend fun setAdminRole(groupId: String, targetUid: String, isAdmin: Boolean): Result<Unit>
    suspend fun leaveGroup(groupId: String): Result<Unit>
    suspend fun deleteGroup(groupId: String): Result<Unit>
}

interface ChannelRepository {
    fun observePublicChannels(): Flow<List<WesalChannel>>
    fun observeMyChannels(): Flow<List<WesalChannel>>
    fun observeChannel(channelId: String): Flow<WesalChannel?>
    suspend fun ensureOfficialTeamChannel(): WesalChannel?
    suspend fun findChannelByInviteCode(code: String): WesalChannel?
    suspend fun createChannel(
        title: String,
        description: String,
        isPublic: Boolean,
        avatarUri: Uri?
    ): Result<WesalChannel>
    suspend fun updateChannel(
        channelId: String,
        title: String,
        description: String,
        isPublic: Boolean,
        avatarUri: Uri?
    ): Result<Unit>
    suspend fun deleteChannel(channelId: String): Result<Unit>
    suspend fun adminSetChannelSuspended(channelId: String, suspended: Boolean): Result<Unit>
    suspend fun regenerateInviteCode(channelId: String): Result<String>
    suspend fun subscribePublicChannel(channelId: String): Result<Unit>
    suspend fun unsubscribeChannel(channelId: String): Result<Unit>
    suspend fun requestJoinPrivateChannel(channelId: String): Result<Unit>
    fun observeJoinRequests(channelId: String): Flow<List<ChannelJoinRequest>>
    suspend fun approveJoinRequest(channelId: String, requestId: String, requesterUid: String): Result<Unit>
    suspend fun rejectJoinRequest(channelId: String, requestId: String): Result<Unit>
    suspend fun setModerator(channelId: String, targetUid: String, makeModerator: Boolean): Result<Unit>
    fun observePosts(channelId: String): Flow<List<ChannelPost>>
    fun publishPost(
        channelId: String,
        type: ChannelPostType,
        text: String,
        mediaUri: Uri? = null,
        fileName: String = "",
        mimeType: String = "",
        sizeBytes: Long = 0L,
        durationMs: Long = 0L
    ): Flow<Result<Float>>
    suspend fun editPost(channelId: String, postId: String, newText: String): Result<Unit>
    suspend fun deletePost(channelId: String, postId: String): Result<Unit>
    suspend fun pinPost(channelId: String, postId: String, pinned: Boolean): Result<Unit>
    suspend fun toggleReaction(channelId: String, postId: String, emoji: String): Result<Unit>
    fun observeComments(channelId: String, postId: String): Flow<List<ChannelComment>>
    suspend fun addComment(channelId: String, postId: String, text: String): Result<Unit>
    suspend fun deleteComment(channelId: String, postId: String, commentId: String): Result<Unit>
}

sealed interface StoryPublishEvent {
    data class Progress(val fraction: Float) : StoryPublishEvent
    data object Success : StoryPublishEvent
    data class Failure(val errorMessage: String) : StoryPublishEvent
}

interface StoryRepository {
    fun observeActiveStories(): Flow<List<StoryItem>>
    fun observeStoryViewers(storyId: String): Flow<List<StoryViewer>>
    suspend fun publishTextStory(
        text: String,
        backgroundColorHex: Long,
        visibility: PrivacyVisibility,
        audienceMode: StoryAudienceMode = StoryAudienceMode.CONTACTS,
        allowedViewerIds: List<String> = emptyList(),
        excludedViewerIds: List<String> = emptyList(),
        // Round 12 (addendum 2): official announcements — stamped on the
        // doc, bypass the contacts filter, pin above contact stories.
        isOfficial: Boolean = false
    ): Result<Unit>
    fun publishMediaStory(
        uri: Uri,
        isVideo: Boolean,
        caption: String,
        visibility: PrivacyVisibility,
        audienceMode: StoryAudienceMode = StoryAudienceMode.CONTACTS,
        allowedViewerIds: List<String> = emptyList(),
        excludedViewerIds: List<String> = emptyList(),
        backgroundColorHex: Long = 0xFF064E3B,
        isOfficial: Boolean = false
    ): Flow<StoryPublishEvent>
    fun publishAudioStory(
        audioUri: Uri,
        durationMs: Long,
        caption: String,
        visibility: PrivacyVisibility,
        audienceMode: StoryAudienceMode = StoryAudienceMode.CONTACTS,
        allowedViewerIds: List<String> = emptyList(),
        excludedViewerIds: List<String> = emptyList(),
        backgroundColorHex: Long = 0xFF064E3B,
        isOfficial: Boolean = false
    ): Flow<StoryPublishEvent>
    suspend fun markStoryViewed(storyId: String)
    suspend fun deleteStory(storyId: String): Result<Unit>
}

interface CallRepository {
    fun observeCallHistory(): Flow<List<CallRecord>>
    fun observeIncomingCalls(): Flow<CallRecord?>
    fun observeCall(callId: String): Flow<CallRecord?>
    suspend fun initiateCall(callee: WesalUser, isVideo: Boolean, offerSdp: String): Result<String>
    suspend fun acknowledgeIncomingRing(callId: String): Result<Unit>
    suspend fun submitAnswer(callId: String, answerSdp: String): Result<Unit>
    /** Caller only: stores a fresh ICE-restart offer, clears the old answer, bumps iceRestartGeneration. */
    suspend fun submitRestartOffer(callId: String, offerSdp: String): Result<Unit>
    /** Callee side: asks the caller (through the call doc) to produce an ICE-restart offer. */
    suspend fun requestIceRestart(callId: String): Result<Unit>
    suspend fun addIceCandidate(callId: String, sdpMid: String, sdpMLineIndex: Int, candidate: String, fromCaller: Boolean)
    fun observeRemoteIceCandidates(callId: String, listenForCaller: Boolean): Flow<Triple<String, Int, String>>
    suspend fun updateCallStatus(callId: String, status: CallStatus, durationSeconds: Long = 0L)
    suspend fun deleteCallForMe(callId: String): Result<Unit>
    suspend fun deleteCallsForMe(callIds: List<String>): Result<Unit>
    suspend fun clearCallHistoryForMe(): Result<Unit>
    fun observeScheduledCalls(): Flow<List<ScheduledCallRecord>>
    suspend fun scheduleCall(peer: WesalUser, isVideo: Boolean, scheduledAt: Long, note: String): Result<ScheduledCallRecord>
    suspend fun deleteScheduledCall(scheduleId: String): Result<Unit>
}
