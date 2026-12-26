package party.ultimatebingo.caller.ui

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import party.ultimatebingo.caller.BuildConfig
import party.ultimatebingo.caller.cast.AutoDrawTimerPayload
import party.ultimatebingo.caller.cast.BingoCastManager
import party.ultimatebingo.caller.cast.CastUiState
import party.ultimatebingo.caller.core.BingoLibrary
import party.ultimatebingo.caller.core.BingoPrng
import party.ultimatebingo.caller.core.CatalogPackSummary
import party.ultimatebingo.caller.core.DisplaySettings
import party.ultimatebingo.caller.core.GameSession
import party.ultimatebingo.caller.core.IssuedSeedEntry
import party.ultimatebingo.caller.core.LobbyPlayer
import party.ultimatebingo.caller.core.PauseStatePayload
import party.ultimatebingo.caller.core.PendingBingoClaim
import party.ultimatebingo.caller.core.PostBingoWinnerState
import party.ultimatebingo.caller.core.RoundSummaryState
import party.ultimatebingo.caller.core.RoundWinner
import party.ultimatebingo.caller.core.SeedCounts
import party.ultimatebingo.caller.core.UserProfile
import party.ultimatebingo.caller.core.VerificationResult
import party.ultimatebingo.caller.core.WinningCardPayload
import party.ultimatebingo.caller.data.ApiException
import party.ultimatebingo.caller.data.BingoApiClient
import party.ultimatebingo.caller.data.TokenStore

enum class AppScreen {
    SPLASH,
    AUTH,
    LIBRARIES,
    CALLER
}

data class CallerUiState(
    val screen: AppScreen = AppScreen.SPLASH,
    val busy: Boolean = false,
    val errorMessage: String? = null,
    val statusToast: String? = null,
    val pending2faChallengeToken: String? = null,
    val user: UserProfile? = null,
    val displaySettings: DisplaySettings = DisplaySettings(),
    val libraries: List<BingoLibrary> = emptyList(),
    val catalogPacks: List<CatalogPackSummary> = emptyList(),
    val activeSessions: List<GameSession> = emptyList(),
    val selectedLibrary: BingoLibrary? = null,
    val activeSession: GameSession? = null,
    val sessionIssuedSeeds: Map<String, IssuedSeedEntry> = emptyMap(),
    val sessionSeedCounts: SeedCounts = SeedCounts(),
    val sessionHasFreeSpace: Boolean = true,
    val drawnKeys: List<String> = emptyList(),
    val verifyResult: VerificationResult? = null,
    val showFlashboard: Boolean = true,
    val showHistory: Boolean = false,
    val showQrSheet: Boolean = false,
    val showCatalogSheet: Boolean = false,
    val showCastSettingsSheet: Boolean = false,
    val showPaperVerifier: Boolean = false,
    // Milestone M8.4: Lobby, Play-Along, FIFO Claims & Post-Round
    val lobbyPlayers: List<LobbyPlayer> = emptyList(),
    val roundNumber: Int = 1,
    val roundWinners: List<RoundWinner> = emptyList(),
    val showQrLobby: Boolean = true,
    val showCallLabel: Boolean = true,
    val waitToShowCallLabel: Boolean = false,
    val timedDrawsEnabled: Boolean = false,
    val playAlongEnabled: Boolean = false,
    val gamePaused: Boolean = false,
    val pauseOverlayVisible: Boolean = false,
    val hostPlayerName: String = "",
    val autoDrawSeconds: Int = 15,
    val autoDrawRunning: Boolean = false,
    val autoDrawRemainingSec: Int = 15,
    val hostPlayerToken: String? = null,
    val hostSeeds: List<Long> = emptyList(),
    val hostWonSeeds: Set<Long> = emptySet(),
    val hostDaubedKeysBySeed: Map<Long, Set<String>> = emptyMap(),
    val hostLastClaimedDraw: Int = -1,
    val isPlayAlongPlaying: Boolean = false,
    val activeClaimBanner: String? = null,
    val postBingoWinner: PostBingoWinnerState? = null,
    val roundSummaryMode: Boolean = false,
    val castDisconnectBanner: String? = null
)

class CallerViewModel(application: Application) : AndroidViewModel(application) {

    private val tokenStore = TokenStore(application)
    val api = BingoApiClient(tokenStore)

    private val _ui = MutableStateFlow(
        CallerUiState(
            hostPlayerName = tokenStore.getHostPlayerName(),
            showCallLabel = tokenStore.getShowCallLabel(),
            waitToShowCallLabel = tokenStore.getWaitToShowCallLabel()
        )
    )
    val ui: StateFlow<CallerUiState> = _ui.asStateFlow()

    val castManager = BingoCastManager(
        context = application,
        resolveAssetUrl = { api.resolveAssetUrl(it) },
        onRequestFullSync = { pushFullCastSync() }
    )
    val castState: StateFlow<CastUiState> = castManager.state

    private var ledgerPollJob: Job? = null
    private var sessionPollJob: Job? = null
    private var claimQueueJob: Job? = null
    private var autoDrawJob: Job? = null
    private var settingsSaveJob: Job? = null

    private var wasCastConnected: Boolean = false
    private var autoDrawWasRunningBeforeClaim: Boolean = false
    private var hostExitedSessionCode: String? = null
    private var pendingDeepLinkLibraryId: Int? = null
    private var hasPendingDeepLink: Boolean = false
    private val displaySyncChannel = Channel<Pair<String, JsonObject>>(Channel.UNLIMITED)

    init {
        castManager.onDisplayEnvelope = { type, payload ->
            enqueueWebDisplaySync(type, payload)
        }
        viewModelScope.launch {
            for ((type, payload) in displaySyncChannel) {
                val code = _ui.value.activeSession?.code ?: continue
                runCatching { api.pushDisplaySync(code, type, payload) }
            }
        }
        bootstrap()
        // Auto-collapse flashboard on Cast connect + guard auto-draw on Cast disconnect
        viewModelScope.launch {
            castState.collect { cs ->
                if (cs.connected) {
                    if (!wasCastConnected) {
                        _ui.update {
                            it.copy(
                                showFlashboard = if (it.screen == AppScreen.CALLER) false else it.showFlashboard,
                                castDisconnectBanner = null
                            )
                        }
                    }
                } else if (wasCastConnected) {
                    val s = _ui.value
                    if (s.playAlongEnabled) {
                        pauseAutoDrawInternal()
                        _ui.update {
                            it.copy(
                                castDisconnectBanner = "Cast disconnected — Auto-Draw paused. Reconnect to resume."
                            )
                        }
                    }
                }
                wasCastConnected = cs.connected
            }
        }
    }

    fun clearToast() {
        _ui.update { it.copy(statusToast = null) }
    }

    fun clearError() {
        _ui.update { it.copy(errorMessage = null) }
    }

    fun dismissCastDisconnectBanner() {
        _ui.update { it.copy(castDisconnectBanner = null) }
    }

    private fun showToast(msg: String) {
        _ui.update { it.copy(statusToast = msg) }
    }

    private fun bootstrap() {
        viewModelScope.launch {
            if (tokenStore.getToken() == null) {
                _ui.update { it.copy(screen = AppScreen.AUTH) }
                return@launch
            }
            runCatching { api.getMe() }
                .onSuccess { me ->
                    if (me.authenticated && me.user != null) {
                        onAuthenticated(me.user)
                    } else {
                        tokenStore.clearToken()
                        _ui.update { it.copy(screen = AppScreen.AUTH) }
                    }
                }
                .onFailure { err ->
                    _ui.update { it.copy(screen = AppScreen.AUTH, errorMessage = err.message) }
                }
        }
    }

    fun signIn(login: String, password: String) {
        viewModelScope.launch {
            _ui.update { it.copy(busy = true, errorMessage = null) }
            runCatching { api.login(login, password) }
                .onSuccess { result ->
                    when (result) {
                        is BingoApiClient.LoginResult.Authenticated -> onAuthenticated(result.user)
                        is BingoApiClient.LoginResult.RequiresTwoFactor -> {
                            _ui.update {
                                it.copy(
                                    busy = false,
                                    pending2faChallengeToken = result.challengeToken,
                                    errorMessage = null
                                )
                            }
                        }
                        is BingoApiClient.LoginResult.RequiresTwoFactorSetup -> {
                            _ui.update {
                                it.copy(
                                    busy = false,
                                    pending2faChallengeToken = null,
                                    errorMessage = result.message
                                )
                            }
                        }
                    }
                }
                .onFailure { e -> _ui.update { it.copy(busy = false, errorMessage = e.message ?: "Sign in failed.") } }
        }
    }

    fun submitTwoFactorCode(code: String) {
        val token = _ui.value.pending2faChallengeToken ?: return
        viewModelScope.launch {
            _ui.update { it.copy(busy = true, errorMessage = null) }
            runCatching { api.verifyTwoFactor(token, code) }
                .onSuccess { (_, user) ->
                    _ui.update { it.copy(pending2faChallengeToken = null) }
                    onAuthenticated(user)
                }
                .onFailure { e ->
                    _ui.update { it.copy(busy = false, errorMessage = e.message ?: "Invalid authentication code.") }
                }
        }
    }

    fun cancelTwoFactor() {
        _ui.update { it.copy(pending2faChallengeToken = null, errorMessage = null, busy = false) }
    }

    fun register(email: String, username: String, password: String) {
        viewModelScope.launch {
            _ui.update { it.copy(busy = true, errorMessage = null) }
            runCatching { api.register(email, username, password) }
                .onSuccess { user ->
                    showToast("Account created! Welcome, ${user.username}.")
                    onAuthenticated(user)
                }
                .onFailure { e -> _ui.update { it.copy(busy = false, errorMessage = e.message ?: "Could not create account.") } }
        }
    }

    private suspend fun onAuthenticated(user: UserProfile) {
        _ui.update {
            it.copy(
                user = user,
                displaySettings = user.displaySettings,
                screen = AppScreen.LIBRARIES,
                busy = true,
                errorMessage = null
            )
        }
        refreshLibrariesAndSessions()
    }

    fun handleCallerDeepLink(libraryId: Int?) {
        val state = _ui.value
        if (state.user != null && state.libraries.isNotEmpty()) {
            if (libraryId != null) {
                val match = state.libraries.firstOrNull { it.id == libraryId }
                if (match != null) {
                    pendingDeepLinkLibraryId = null
                    hasPendingDeepLink = false
                    if (state.screen != AppScreen.CALLER || state.selectedLibrary?.id != match.id) {
                        openLibrary(match)
                    }
                } else {
                    pendingDeepLinkLibraryId = libraryId
                    hasPendingDeepLink = true
                    refreshLibrariesAndSessions()
                }
            } else {
                pendingDeepLinkLibraryId = null
                hasPendingDeepLink = false
                if (state.screen != AppScreen.CALLER && state.screen != AppScreen.LIBRARIES) {
                    _ui.update { it.copy(screen = AppScreen.LIBRARIES) }
                }
            }
        } else {
            pendingDeepLinkLibraryId = libraryId
            hasPendingDeepLink = true
        }
    }

    fun refreshLibrariesAndSessions() {
        viewModelScope.launch {
            _ui.update { it.copy(busy = true, errorMessage = null) }
            try {
                val libs = api.listLibraries()
                val sessions = api.listActiveSessions()
                _ui.update {
                    it.copy(
                        busy = false,
                        libraries = libs,
                        activeSessions = sessions
                    )
                }
                if (hasPendingDeepLink) {
                    val targetId = pendingDeepLinkLibraryId
                    pendingDeepLinkLibraryId = null
                    hasPendingDeepLink = false
                    if (targetId != null) {
                        val match = libs.firstOrNull { it.id == targetId }
                        if (match != null) {
                            openLibrary(match)
                        } else {
                            showToast("Selected library not found.")
                        }
                    }
                }
            } catch (e: ApiException) {
                if (e.statusCode == 401) {
                    tokenStore.clearToken()
                    _ui.update { CallerUiState(screen = AppScreen.AUTH, errorMessage = "Session expired. Please sign in again.") }
                } else {
                    _ui.update { it.copy(busy = false, errorMessage = e.message) }
                }
            } catch (e: Throwable) {
                _ui.update { it.copy(busy = false, errorMessage = e.message ?: "Failed to load libraries.") }
            }
        }
    }

    fun signOut() {
        stopAllSessionLoops()
        castManager.sendStandby()
        viewModelScope.launch {
            api.revokeCurrentToken()
            _ui.value = CallerUiState(screen = AppScreen.AUTH)
        }
    }

    private fun stopAllSessionLoops() {
        ledgerPollJob?.cancel()
        sessionPollJob?.cancel()
        claimQueueJob?.cancel()
        claimQueueJob = null
        pauseAutoDrawInternal()
        autoDrawWasRunningBeforeClaim = false
    }

    // ==================== SHARED CATALOG ====================
    fun openCatalogSheet() {
        _ui.update { it.copy(showCatalogSheet = true) }
        viewModelScope.launch {
            runCatching { api.listCatalog() }
                .onSuccess { packs -> _ui.update { it.copy(catalogPacks = packs) } }
                .onFailure { e -> showToast(e.message ?: "Could not load Shared Catalog.") }
        }
    }

    fun closeCatalogSheet() {
        _ui.update { it.copy(showCatalogSheet = false) }
    }

    fun importCatalogPack(pack: CatalogPackSummary, customName: String, hasFreeSpace: Boolean) {
        viewModelScope.launch {
            _ui.update { it.copy(busy = true) }
            runCatching { api.importCatalogPack(pack.id, customName.ifBlank { pack.name }, hasFreeSpace) }
                .onSuccess { imported ->
                    _ui.update {
                        it.copy(
                            busy = false,
                            showCatalogSheet = false,
                            libraries = listOf(imported) + it.libraries.filterNot { l -> l.id == imported.id }
                        )
                    }
                    showToast("Imported \"${imported.name}\"!")
                }
                .onFailure { e ->
                    _ui.update { it.copy(busy = false) }
                    showToast(e.message ?: "Import failed.")
                }
        }
    }

    // ==================== OPEN / RESUME / END GAME ====================
    fun openLibrary(library: BingoLibrary, resumeSession: GameSession? = null) {
        stopAllSessionLoops()
        // Only resume an existing session/draws when the user explicitly taps "Resume Game"
        val matchingSession = resumeSession
        val initialDraws = matchingSession?.drawnKeys ?: emptyList()
        if (matchingSession == null) {
            tokenStore.saveLocalDraws(library.id, emptyList())
        }
        val casting = castState.value.connected
        val isFree = _ui.value.displaySettings.cardPriceCents == 0 && (matchingSession?.cardPriceCents ?: 0) == 0
        val resumePlayAlong = (matchingSession?.playAlongEnabled == true) && isFree
        val resumeAutoSec = (matchingSession?.autoDrawSeconds ?: _ui.value.autoDrawSeconds).coerceIn(5, 60)
        hostExitedSessionCode = null

        val matchingForLib = matchingSession?.takeIf { it.libraryId == library.id }
        _ui.update {
            it.copy(
                screen = AppScreen.CALLER,
                selectedLibrary = library,
                activeSession = matchingSession,
                drawnKeys = initialDraws,
                sessionIssuedSeeds = emptyMap(),
                sessionSeedCounts = matchingSession?.seedCounts ?: SeedCounts(paper = library.paperSeeds.size),
                sessionHasFreeSpace = if (library.items.size < 25) true else (matchingForLib?.hasFreeSpace ?: library.hasFreeSpace),
                verifyResult = null,
                showFlashboard = !casting,
                showHistory = false,
                showQrSheet = false,
                showPaperVerifier = false,
                lobbyPlayers = emptyList(),
                roundNumber = matchingSession?.roundNumber ?: 1,
                roundWinners = emptyList(),
                showQrLobby = matchingSession?.showQrLobby ?: true,
                playAlongEnabled = resumePlayAlong,
                timedDrawsEnabled = resumePlayAlong,
                gamePaused = false,
                pauseOverlayVisible = false,
                autoDrawSeconds = resumeAutoSec,
                autoDrawRunning = false,
                autoDrawRemainingSec = resumeAutoSec,
                hostPlayerToken = null,
                hostSeeds = emptyList(),
                hostWonSeeds = emptySet(),
                hostDaubedKeysBySeed = emptyMap(),
                hostLastClaimedDraw = -1,
                isPlayAlongPlaying = false,
                activeClaimBanner = null,
                postBingoWinner = null,
                roundSummaryMode = false,
                castDisconnectBanner = null
            )
        }

        pushFullCastSync()
        if (matchingSession != null) {
            startLedgerPolling(matchingSession.code)
            startSessionPolling(matchingSession.code)
            if (resumePlayAlong) {
                joinHostForPlayAlong(matchingSession.code)
            }
        }
    }

    fun resumeSessionFromBanner(session: GameSession) {
        val lib = _ui.value.libraries.firstOrNull { it.id == session.libraryId }
        if (lib != null) {
            openLibrary(lib, resumeSession = session)
        } else {
            showToast("Library for session ${session.code} not found.")
        }
    }

    fun backToLibraries() {
        stopAllSessionLoops()
        castManager.sendStandby()
        _ui.update {
            it.copy(
                screen = AppScreen.LIBRARIES,
                verifyResult = null,
                showQrSheet = false,
                showCastSettingsSheet = false,
                roundSummaryMode = false,
                isPlayAlongPlaying = false,
                gamePaused = false,
                pauseOverlayVisible = false,
                postBingoWinner = null,
                activeClaimBanner = null,
                castDisconnectBanner = null
            )
        }
        refreshLibrariesAndSessions()
    }

    fun switchLibraryFromRoundSummary() = backToLibraries()

    fun switchSessionToLibrary(library: BingoLibrary, session: GameSession) {
        stopAllSessionLoops()
        val showQr = _ui.value.showQrLobby
        val isFree = _ui.value.displaySettings.cardPriceCents == 0 && session.cardPriceCents == 0
        val playAlong = _ui.value.playAlongEnabled && isFree
        val autoSec = _ui.value.autoDrawSeconds
        val effectiveFree = if (library.items.size < 25) true else library.hasFreeSpace

        viewModelScope.launch {
            _ui.update { it.copy(busy = true) }
            runCatching {
                api.startNewRound(
                    code = session.code,
                    showQrLobby = showQr,
                    playAlongEnabled = playAlong,
                    autoDrawSeconds = autoSec,
                    libraryId = library.id,
                    hasFreeSpace = effectiveFree
                )
            }.onSuccess { updatedSess ->
                tokenStore.saveLocalDraws(library.id, emptyList())
                hostExitedSessionCode = null
                val casting = castState.value.connected
                val updatedSessions = _ui.value.activeSessions.map {
                    if (it.code == updatedSess.code) updatedSess else it
                }
                _ui.update {
                    it.copy(
                        busy = false,
                        screen = AppScreen.CALLER,
                        selectedLibrary = library,
                        activeSession = updatedSess,
                        activeSessions = updatedSessions,
                        roundNumber = updatedSess.roundNumber,
                        drawnKeys = emptyList(),
                        sessionIssuedSeeds = emptyMap(),
                        sessionSeedCounts = updatedSess.seedCounts,
                        sessionHasFreeSpace = if (library.items.size < 25) true else updatedSess.hasFreeSpace,
                        hostPlayerToken = null,
                        hostSeeds = emptyList(),
                        hostWonSeeds = emptySet(),
                        hostDaubedKeysBySeed = emptyMap(),
                        hostLastClaimedDraw = -1,
                        postBingoWinner = null,
                        activeClaimBanner = null,
                        roundSummaryMode = false,
                        gamePaused = false,
                        pauseOverlayVisible = false,
                        isPlayAlongPlaying = false,
                        verifyResult = null,
                        showFlashboard = !casting,
                        showHistory = false,
                        showQrSheet = false,
                        showPaperVerifier = false,
                        lobbyPlayers = emptyList(),
                        roundWinners = emptyList(),
                        playAlongEnabled = playAlong,
                        timedDrawsEnabled = playAlong,
                        autoDrawRunning = false,
                        autoDrawRemainingSec = autoSec,
                        castDisconnectBanner = null
                    )
                }
                pushFullCastSync()
                startLedgerPolling(updatedSess.code)
                startSessionPolling(updatedSess.code)
                if (playAlong) {
                    joinHostForPlayAlong(updatedSess.code)
                }
                showToast("Game ${updatedSess.code} switched to ${library.name} — Round ${updatedSess.roundNumber}")
            }.onFailure { e ->
                _ui.update { it.copy(busy = false) }
                showToast(e.message ?: "Could not switch game library.")
            }
        }
    }

    // ==================== LIVE CALLER ACTIONS ====================
    fun drawNext(): Boolean {
        val lib = _ui.value.selectedLibrary ?: return false
        val next = BingoPrng.drawRandomUnselected(lib.items, _ui.value.drawnKeys.toSet())
        if (next == null) {
            pauseAutoDrawInternal()
            showToast("All labels have been drawn!")
            return false
        }
        val updated = _ui.value.drawnKeys + BingoPrng.getItemKey(next)
        applyDrawList(lib, updated)
        return true
    }

    fun undoDraw() {
        val lib = _ui.value.selectedLibrary ?: return
        if (_ui.value.drawnKeys.isEmpty()) return
        val updated = _ui.value.drawnKeys.dropLast(1)
        applyDrawList(lib, updated)
    }

    fun resetGame() {
        val lib = _ui.value.selectedLibrary ?: return
        pauseAutoDrawInternal()
        autoDrawWasRunningBeforeClaim = false
        _ui.update {
            it.copy(
                postBingoWinner = null,
                activeClaimBanner = null,
                roundSummaryMode = false,
                gamePaused = false,
                pauseOverlayVisible = false,
                hostWonSeeds = emptySet(),
                hostDaubedKeysBySeed = emptyMap(),
                hostLastClaimedDraw = -1,
                isPlayAlongPlaying = false
            )
        }
        applyDrawList(lib, emptyList())
        showToast("Started a fresh round.")
    }

    private fun applyDrawList(lib: BingoLibrary, updatedKeys: List<String>) {
        tokenStore.saveLocalDraws(lib.id, updatedKeys)
        val sess = _ui.value.activeSession
        _ui.update {
            it.copy(
                drawnKeys = updatedKeys,
                verifyResult = null,
                gamePaused = false,
                pauseOverlayVisible = false,
                activeSession = sess?.copy(
                    drawnKeys = updatedKeys,
                    drawnCount = updatedKeys.size,
                    started = updatedKeys.isNotEmpty()
                )
            )
        }
        castManager.sendDrawUpdate(
            library = lib,
            drawnKeys = updatedKeys,
            gameCode = sess?.code,
            showQrLobby = _ui.value.showQrLobby,
            players = _ui.value.lobbyPlayers,
            autoDrawTimer = currentAutoDrawTimerPayload(),
            showLabel = _ui.value.showCallLabel,
            waitToShowLabel = _ui.value.waitToShowCallLabel
        )

        if (sess != null) {
            viewModelScope.launch {
                runCatching { api.updateSessionProgress(sess.code, updatedKeys) }
            }
        }
    }

    // ==================== SETTINGS: PRICING & PLAY-ALONG ====================
    fun updateGamePricing(cardPriceCents: Int, maxCardsPerPlayer: Int) {
        val isPro = _ui.value.user?.isPro == true
        val clampedMax = maxCardsPerPlayer.coerceIn(1, 20)
        val normalizedPrice = when {
            !isPro -> 0
            cardPriceCents <= 0 -> 0
            else -> cardPriceCents.coerceIn(100, 50000)
        }
        val nextSettings = _ui.value.displaySettings.copy(
            cardPriceCents = normalizedPrice,
            maxCardsPerPlayer = clampedMax
        )
        val disablePlayAlong = normalizedPrice > 0
        val prevHostToken = if (disablePlayAlong) _ui.value.hostPlayerToken else null
        if (disablePlayAlong) {
            pauseAutoDrawInternal()
            autoDrawWasRunningBeforeClaim = false
        }
        _ui.update {
            it.copy(
                displaySettings = nextSettings,
                playAlongEnabled = if (disablePlayAlong) false else it.playAlongEnabled,
                isPlayAlongPlaying = if (disablePlayAlong) false else it.isPlayAlongPlaying,
                hostSeeds = if (disablePlayAlong) emptyList() else it.hostSeeds,
                hostWonSeeds = if (disablePlayAlong) emptySet() else it.hostWonSeeds,
                hostPlayerToken = if (disablePlayAlong) null else it.hostPlayerToken,
                hostDaubedKeysBySeed = if (disablePlayAlong) emptyMap() else it.hostDaubedKeysBySeed,
                lobbyPlayers = if (disablePlayAlong) it.lobbyPlayers.filterNot { p -> p.isHost } else it.lobbyPlayers
            )
        }
        if (disablePlayAlong) {
            pushFullCastSync()
        }
        settingsSaveJob?.cancel()
        settingsSaveJob = viewModelScope.launch {
            runCatching { api.saveDisplaySettings(nextSettings) }
            val sess = _ui.value.activeSession
            val lib = _ui.value.selectedLibrary
            if (sess != null && lib != null) {
                if (disablePlayAlong && !prevHostToken.isNullOrBlank()) {
                    runCatching { api.leaveSession(sess.code, prevHostToken) }
                }
                runCatching {
                    api.publishSession(
                        libraryId = lib.id,
                        code = sess.code,
                        oldCode = null,
                        forceNewCode = false,
                        cardPriceCents = normalizedPrice,
                        maxCardsPerPlayer = clampedMax,
                        drawnKeys = _ui.value.drawnKeys,
                        showQrLobby = _ui.value.showQrLobby,
                        playAlongEnabled = if (disablePlayAlong) false else _ui.value.playAlongEnabled,
                        autoDrawSeconds = _ui.value.autoDrawSeconds,
                        hasFreeSpace = _ui.value.sessionHasFreeSpace
                    )
                }.onSuccess { updated ->
                    _ui.update { it.copy(activeSession = updated) }
                    if (disablePlayAlong) {
                        pollSessionOnce(sess.code)
                        pushFullCastSync()
                    }
                }
            }
        }
    }

    fun setPlayAlongEnabled(enabled: Boolean) {
        if (enabled) {
            val alreadySeatedAsHost = _ui.value.lobbyPlayers.any { it.isHost }
            if (!alreadySeatedAsHost && _ui.value.hostPlayerName.isBlank()) {
                showToast("Enter your player name first.")
                return
            }
            val ds = _ui.value.displaySettings
            if (ds.cardPriceCents > 0) {
                showToast("Play-Along Mode is only available on free games (\$0.00/card).")
                return
            }
            if (!alreadySeatedAsHost && (_ui.value.drawnKeys.isNotEmpty() || _ui.value.activeSession?.started == true)) {
                showToast("Cannot join Play-Along after the game has already started.")
                return
            }
            hostExitedSessionCode = null
            val seatedName = _ui.value.lobbyPlayers.firstOrNull { it.isHost }?.displayName.orEmpty()
            _ui.update {
                it.copy(
                    playAlongEnabled = true,
                    timedDrawsEnabled = true,
                    hostPlayerName = it.hostPlayerName.ifBlank { seatedName },
                    autoDrawRemainingSec = it.autoDrawSeconds
                )
            }
            val sess = _ui.value.activeSession
            if (sess != null) {
                joinHostForPlayAlong(sess.code)
                syncSessionFlagsToServer(sess.code, playAlong = true)
            }
        } else {
            pauseAutoDrawInternal()
            autoDrawWasRunningBeforeClaim = false
            val prevToken = _ui.value.hostPlayerToken
            val sess = _ui.value.activeSession
            if (sess != null) {
                hostExitedSessionCode = sess.code
            }
            _ui.update {
                it.copy(
                    playAlongEnabled = false,
                    isPlayAlongPlaying = false,
                    hostPlayerToken = null,
                    hostSeeds = emptyList(),
                    hostWonSeeds = emptySet(),
                    hostDaubedKeysBySeed = emptyMap(),
                    hostLastClaimedDraw = -1,
                    lobbyPlayers = it.lobbyPlayers.filterNot { p -> p.isHost }
                )
            }
            pushFullCastSync()
            if (sess != null) {
                syncSessionFlagsToServer(sess.code, playAlong = false)
                if (!prevToken.isNullOrBlank()) {
                    viewModelScope.launch {
                        runCatching { api.leaveSession(sess.code, prevToken) }
                        pollSessionOnce(sess.code)
                        pushFullCastSync()
                    }
                }
            }
        }
    }

    fun setTimedDrawsEnabled(enabled: Boolean) {
        if (enabled) {
            _ui.update {
                it.copy(
                    timedDrawsEnabled = true,
                    autoDrawRemainingSec = if (it.autoDrawRunning) it.autoDrawRemainingSec else it.autoDrawSeconds
                )
            }
        } else {
            if (_ui.value.playAlongEnabled) {
                showToast("Timed Draws is always on while playing along.")
                return
            }
            pauseAutoDrawInternal()
            autoDrawWasRunningBeforeClaim = false
            _ui.update {
                it.copy(
                    timedDrawsEnabled = false
                )
            }
        }
    }

    fun toggleHostPause() {
        val s = _ui.value
        if (!s.gamePaused) {
            autoDrawJob?.cancel()
            autoDrawJob = null
            autoDrawWasRunningBeforeClaim = false
            _ui.update {
                it.copy(
                    autoDrawRunning = false,
                    gamePaused = true,
                    pauseOverlayVisible = true
                )
            }
            castManager.sendPauseState(
                paused = true,
                showOverlay = true,
                autoDrawTimer = currentAutoDrawTimerPayload()
            )
        } else {
            _ui.update {
                it.copy(
                    gamePaused = false,
                    pauseOverlayVisible = false
                )
            }
            val now = _ui.value
            val canResumeTimer = (now.timedDrawsEnabled || now.playAlongEnabled) &&
                now.drawnKeys.isNotEmpty() &&
                !now.roundSummaryMode &&
                now.activeClaimBanner == null &&
                now.postBingoWinner == null
            if (canResumeTimer) {
                startAutoDrawLoop(clearPauseOverlay = true)
            } else {
                castManager.sendPauseState(
                    paused = false,
                    showOverlay = false,
                    autoDrawTimer = currentAutoDrawTimerPayload()
                )
            }
        }
    }

    fun dismissPauseOverlay() {
        if (!_ui.value.gamePaused) return
        _ui.update {
            it.copy(
                pauseOverlayVisible = false
            )
        }
        castManager.sendPauseState(
            paused = true,
            showOverlay = false,
            autoDrawTimer = currentAutoDrawTimerPayload()
        )
    }

    fun exitPlayAlongPlayerSeat() {
        val code = _ui.value.activeSession?.code
        val token = _ui.value.hostPlayerToken
        val hadNoDraws = _ui.value.drawnKeys.isEmpty()
        if (!code.isNullOrBlank()) {
            hostExitedSessionCode = code
        }
        // Keep timedDrawsEnabled = true and leave autoDrawJob / gamePaused / pauseOverlayVisible running!
        _ui.update {
            it.copy(
                isPlayAlongPlaying = false,
                playAlongEnabled = false,
                timedDrawsEnabled = true,
                hostPlayerToken = null,
                hostSeeds = emptyList(),
                hostWonSeeds = emptySet(),
                hostDaubedKeysBySeed = emptyMap(),
                hostLastClaimedDraw = -1,
                castDisconnectBanner = null,
                lobbyPlayers = it.lobbyPlayers.filterNot { p -> p.isHost }
            )
        }
        if (hadNoDraws) {
            pushFullCastSync()
        }
        if (!code.isNullOrBlank() && !token.isNullOrBlank()) {
            viewModelScope.launch {
                runCatching { api.leaveSession(code, token) }
                pollSessionOnce(code)
                if (_ui.value.drawnKeys.isEmpty()) {
                    pushFullCastSync()
                }
            }
        }
        showToast("Returned to Host Controls. Timed draws keep running!")
    }

    fun setAutoDrawSeconds(seconds: Int) {
        val clamped = seconds.coerceIn(5, 60)
        _ui.update {
            it.copy(
                autoDrawSeconds = clamped,
                autoDrawRemainingSec = if (it.autoDrawRunning) it.autoDrawRemainingSec.coerceAtMost(clamped) else clamped
            )
        }
        _ui.value.activeSession?.let { sess ->
            syncSessionFlagsToServer(sess.code, autoDraw = clamped)
        }
    }

    fun setHostPlayerName(name: String) {
        val cur = _ui.value
        // Name is locked while seated in the game (same as players: leave and re-join to change it)
        if (cur.playAlongEnabled) {
            showToast("To change your name, turn off \"I want to play too\" and rejoin.")
            return
        }
        val sanitized = name.replace(Regex("[\\u0000-\\u001F\\u007F]+"), "").take(15)
        _ui.update { it.copy(hostPlayerName = sanitized) }
        tokenStore.saveHostPlayerName(sanitized)
    }

    fun setShowQrLobby(show: Boolean) {
        _ui.update { it.copy(showQrLobby = show) }
        if (_ui.value.drawnKeys.isEmpty()) {
            pushFullCastSync()
        }
    }

    fun setShowCallLabel(show: Boolean) {
        tokenStore.saveShowCallLabel(show)
        _ui.update { it.copy(showCallLabel = show) }
        pushFullCastSync()
    }

    fun setWaitToShowCallLabel(wait: Boolean) {
        tokenStore.saveWaitToShowCallLabel(wait)
        _ui.update { it.copy(waitToShowCallLabel = wait) }
        pushFullCastSync()
    }

    private fun syncSessionFlagsToServer(
        code: String,
        playAlong: Boolean = _ui.value.playAlongEnabled,
        autoDraw: Int = _ui.value.autoDrawSeconds
    ) {
        val lib = _ui.value.selectedLibrary ?: return
        val ds = _ui.value.displaySettings
        viewModelScope.launch {
            runCatching {
                api.publishSession(
                    libraryId = lib.id,
                    code = code,
                    oldCode = null,
                    forceNewCode = false,
                    cardPriceCents = ds.cardPriceCents,
                    maxCardsPerPlayer = ds.maxCardsPerPlayer,
                    drawnKeys = _ui.value.drawnKeys,
                    showQrLobby = _ui.value.showQrLobby,
                    playAlongEnabled = playAlong,
                    autoDrawSeconds = autoDraw,
                    hasFreeSpace = _ui.value.sessionHasFreeSpace
                )
            }.onSuccess { updated ->
                _ui.update { if (it.activeSession?.code == code) it.copy(activeSession = updated) else it }
            }
        }
    }

    private fun joinHostForPlayAlong(code: String) {
        val hostName = _ui.value.hostPlayerName.trim().ifBlank { "Host" }
        val existingTok = _ui.value.hostPlayerToken
        viewModelScope.launch {
            runCatching { api.hostJoinSession(code, displayName = hostName, playerToken = existingTok) }
                .onSuccess { res ->
                    _ui.update {
                        if (it.activeSession?.code != code) it
                        else it.copy(
                            hostPlayerToken = res.playerToken,
                            hostSeeds = res.seeds,
                            hostWonSeeds = it.hostWonSeeds + res.wonSeeds.toSet()
                        )
                    }
                    pollSessionOnce(code)
                }
                .onFailure { e -> showToast(e.message ?: "Could not deal host play-along card.") }
        }
    }

    // ==================== PLAY-ALONG & TIMED AUTO-DRAW ====================
    fun toggleAutoDrawPlayPause() {
        val s = _ui.value
        val lib = s.selectedLibrary ?: return

        // Standalone Timed Draws mode (works on free & paid games, with or without Cast)
        if (s.timedDrawsEnabled && !s.playAlongEnabled) {
            if (s.autoDrawRunning || s.gamePaused) {
                toggleHostPause()
                return
            }
            if (s.drawnKeys.size >= lib.items.size) {
                showToast("All labels have been drawn!")
                return
            }
            startAutoDrawLoop(sendAtomicStateSync = s.drawnKeys.isEmpty())
            return
        }

        if (s.isPlayAlongPlaying && (s.autoDrawRunning || s.gamePaused)) {
            toggleHostPause()
            return
        }
        if (s.displaySettings.cardPriceCents > 0) {
            showToast("Auto-Draw Play-Along is only for free games.")
            return
        }
        if (s.drawnKeys.size >= lib.items.size) {
            showToast("All labels have been drawn!")
            return
        }

        val currentSess = s.activeSession
        if (currentSess == null) {
            val needed = if (s.sessionHasFreeSpace) 24 else 25
            if (lib.items.size < needed) {
                showToast("Library needs at least $needed items to start Play-Along.")
                return
            }
            viewModelScope.launch {
                _ui.update { it.copy(busy = true) }
                runCatching {
                    api.publishSession(
                        libraryId = lib.id,
                        code = null,
                        oldCode = null,
                        forceNewCode = false,
                        cardPriceCents = 0,
                        maxCardsPerPlayer = s.displaySettings.maxCardsPerPlayer,
                        drawnKeys = s.drawnKeys,
                        showQrLobby = s.showQrLobby,
                        playAlongEnabled = true,
                        autoDrawSeconds = s.autoDrawSeconds,
                        hasFreeSpace = s.sessionHasFreeSpace
                    )
                }.onSuccess { sess ->
                    // Join host BEFORE drawing card #1 so session isn't marked started yet
                    val hostRes = runCatching {
                        api.hostJoinSession(
                            sess.code,
                            displayName = _ui.value.hostPlayerName.trim().ifBlank { "Host" }
                        )
                    }.getOrNull()
                    _ui.update {
                        it.copy(
                            busy = false,
                            activeSession = sess,
                            playAlongEnabled = true,
                            isPlayAlongPlaying = true,
                            roundNumber = sess.roundNumber,
                            sessionSeedCounts = sess.seedCounts,
                            hostPlayerToken = hostRes?.playerToken ?: it.hostPlayerToken,
                            hostSeeds = hostRes?.seeds ?: it.hostSeeds,
                            hostWonSeeds = it.hostWonSeeds + (hostRes?.wonSeeds?.toSet() ?: emptySet())
                        )
                    }
                    startLedgerPolling(sess.code)
                    startSessionPolling(sess.code)
                    startAutoDrawLoop(sendAtomicStateSync = true)
                }.onFailure { e ->
                    _ui.update { it.copy(busy = false) }
                    showToast(e.message ?: "Could not publish Game Code.")
                }
            }
        } else {
            viewModelScope.launch {
                // Ensure host is joined BEFORE draw #1 marks the session started
                if (_ui.value.hostPlayerToken == null || _ui.value.hostSeeds.isEmpty()) {
                    runCatching {
                        api.hostJoinSession(
                            currentSess.code,
                            displayName = _ui.value.hostPlayerName.trim().ifBlank { "Host" },
                            playerToken = _ui.value.hostPlayerToken
                        )
                    }.onSuccess { res ->
                        _ui.update {
                            if (it.activeSession?.code != currentSess.code) it
                            else it.copy(
                                hostPlayerToken = res.playerToken,
                                hostSeeds = res.seeds,
                                hostWonSeeds = it.hostWonSeeds + res.wonSeeds.toSet()
                            )
                        }
                    }
                }
                _ui.update {
                    it.copy(
                        isPlayAlongPlaying = true,
                        gamePaused = false,
                        pauseOverlayVisible = false
                    )
                }
                startAutoDrawLoop(sendAtomicStateSync = true)
            }
        }
    }

    fun exitPlayAlongToPanel() {
        pauseAutoDrawInternal()
        autoDrawWasRunningBeforeClaim = false
        _ui.update {
            it.copy(
                isPlayAlongPlaying = false,
                castDisconnectBanner = null
            )
        }
    }

    fun disconnectAndEndPlayAlongGame() {
        val code = _ui.value.activeSession?.code
        val lib = _ui.value.selectedLibrary
        stopAllSessionLoops()
        castManager.disconnect()
        if (lib != null) {
            tokenStore.saveLocalDraws(lib.id, emptyList())
        }
        _ui.update {
            it.copy(
                isPlayAlongPlaying = false,
                playAlongEnabled = false,
                gamePaused = false,
                pauseOverlayVisible = false,
                autoDrawRunning = false,
                autoDrawRemainingSec = it.autoDrawSeconds,
                drawnKeys = emptyList(),
                verifyResult = null,
                postBingoWinner = null,
                activeClaimBanner = null,
                roundSummaryMode = false,
                castDisconnectBanner = null,
                hostPlayerToken = null,
                hostSeeds = emptyList(),
                hostWonSeeds = emptySet(),
                hostDaubedKeysBySeed = emptyMap(),
                hostLastClaimedDraw = -1,
                activeSession = null,
                activeSessions = if (code != null) it.activeSessions.filterNot { s -> s.code == code } else it.activeSessions,
                sessionIssuedSeeds = emptyMap(),
                sessionSeedCounts = SeedCounts(paper = lib?.paperSeeds?.size ?: 0),
                lobbyPlayers = emptyList(),
                roundWinners = emptyList(),
                showQrSheet = false
            )
        }
        if (code != null) {
            viewModelScope.launch {
                runCatching { api.endSession(code) }
            }
        }
        showToast("Cast disconnected and game ended.")
    }

    private fun currentAutoDrawTimerPayload(): AutoDrawTimerPayload {
        val s = _ui.value
        val active = (s.timedDrawsEnabled || s.playAlongEnabled) &&
            (s.autoDrawRunning || s.gamePaused || s.isPlayAlongPlaying) &&
            s.drawnKeys.isNotEmpty() &&
            !s.roundSummaryMode &&
            s.screen == AppScreen.CALLER
        val duration = s.autoDrawSeconds.coerceIn(5, 60)
        val remaining = s.autoDrawRemainingSec.coerceIn(0, duration)
        val paused = active && (!s.autoDrawRunning || s.gamePaused || s.activeClaimBanner != null || s.postBingoWinner != null)
        return AutoDrawTimerPayload(
            active = active,
            paused = paused,
            durationSec = duration,
            remainingSec = remaining
        )
    }

    private fun startAutoDrawLoop(sendAtomicStateSync: Boolean = false, clearPauseOverlay: Boolean = false) {
        autoDrawJob?.cancel()
        val interval = _ui.value.autoDrawSeconds.coerceIn(5, 60)
        val isFreshStart = _ui.value.drawnKeys.isEmpty()
        val initialRemaining = if (isFreshStart || _ui.value.autoDrawRemainingSec <= 0) {
            interval
        } else {
            _ui.value.autoDrawRemainingSec.coerceIn(1, interval)
        }
        _ui.update {
            it.copy(
                autoDrawRunning = true,
                gamePaused = false,
                pauseOverlayVisible = false,
                autoDrawRemainingSec = initialRemaining,
                castDisconnectBanner = null
            )
        }

        // On a fresh round (0 drawn), reveal card #1 immediately in ONE atomic Cast message
        // (no back-to-back STATE_SYNC + DRAW_UPDATE + AUTO_DRAW_TIMER burst that Cast can drop)
        if (isFreshStart) {
            val lib = _ui.value.selectedLibrary
            if (lib == null) {
                pauseAutoDrawInternal()
                return
            }
            val first = BingoPrng.drawRandomUnselected(lib.items, emptySet())
            if (first == null) {
                pauseAutoDrawInternal()
                showToast("All labels have been drawn!")
                return
            }
            val updatedKeys = listOf(BingoPrng.getItemKey(first))
            tokenStore.saveLocalDraws(lib.id, updatedKeys)
            val sess = _ui.value.activeSession
            _ui.update {
                it.copy(
                    drawnKeys = updatedKeys,
                    verifyResult = null,
                    autoDrawRemainingSec = interval,
                    activeSession = sess?.copy(
                        drawnKeys = updatedKeys,
                        drawnCount = updatedKeys.size,
                        started = true
                    )
                )
            }
            // Send ONE atomic STATE_SYNC with items + card #1 + full running timer!
            pushFullCastSync()
            if (sess != null) {
                viewModelScope.launch {
                    runCatching { api.updateSessionProgress(sess.code, updatedKeys) }
                }
            }
        } else if (sendAtomicStateSync) {
            pushFullCastSync()
        } else if (clearPauseOverlay) {
            castManager.sendPauseState(
                paused = false,
                showOverlay = false,
                autoDrawTimer = currentAutoDrawTimerPayload()
            )
        } else {
            val activeRem = _ui.value.autoDrawRemainingSec.coerceIn(1, interval)
            castManager.sendAutoDrawTimer(
                active = true,
                paused = false,
                durationSec = interval,
                remainingSec = activeRem
            )
        }

        autoDrawJob = viewModelScope.launch {
            while (isActive) {
                delay(1000L)
                val st = _ui.value
                if (!st.autoDrawRunning || st.gamePaused || st.activeClaimBanner != null || st.postBingoWinner != null || st.roundSummaryMode) {
                    continue
                }
                val nextRem = st.autoDrawRemainingSec - 1
                if (nextRem <= 0) {
                    val resetInterval = _ui.value.autoDrawSeconds.coerceIn(5, 60)
                    _ui.update { it.copy(autoDrawRemainingSec = resetInterval) }
                    // drawNext() -> applyDrawList() sends ONE atomic DRAW_UPDATE containing the new card + reset timer
                    val drew = drawNext()
                    if (!drew) {
                        pauseAutoDrawInternal()
                        break
                    }
                } else {
                    _ui.update { it.copy(autoDrawRemainingSec = nextRem) }
                }
            }
        }
    }

    private fun pauseAutoDrawInternal() {
        autoDrawJob?.cancel()
        autoDrawJob = null
        _ui.update { it.copy(autoDrawRunning = false) }
        val s = _ui.value
        val active = (s.timedDrawsEnabled || s.playAlongEnabled) && s.drawnKeys.isNotEmpty() && !s.roundSummaryMode && s.screen == AppScreen.CALLER
        val duration = s.autoDrawSeconds.coerceIn(5, 60)
        val remaining = s.autoDrawRemainingSec.coerceIn(0, duration)
        castManager.sendAutoDrawTimer(
            active = active,
            paused = active,
            durationSec = duration,
            remainingSec = remaining
        )
    }

    fun toggleHostCardDaub(seed: Long, itemKey: String) {
        if (itemKey == "FREE") return
        _ui.update { st ->
            val current = st.hostDaubedKeysBySeed[seed].orEmpty()
            val next = if (current.contains(itemKey)) current - itemKey else current + itemKey
            st.copy(hostDaubedKeysBySeed = st.hostDaubedKeysBySeed + (seed to next))
        }
    }

    fun submitHostBingoClaim() {
        val s = _ui.value
        val sess = s.activeSession ?: return
        val lib = s.selectedLibrary ?: return
        val token = s.hostPlayerToken ?: run {
            showToast("Host play-along card not ready yet.")
            return
        }
        val minDraws = if (_ui.value.sessionHasFreeSpace) 4 else 5
        val drawnCount = s.drawnKeys.size
        if (s.hostSeeds.isNotEmpty() && s.hostSeeds.all { it in s.hostWonSeeds }) {
            showToast("All of your cards have already won this round!")
            return
        }
        if (drawnCount < minDraws) {
            showToast("BINGO! unlocks after draw #$minDraws.")
            return
        }
        if (drawnCount <= s.hostLastClaimedDraw) {
            showToast("You already pressed BINGO! on draw #$drawnCount.")
            return
        }
        viewModelScope.launch {
            runCatching { api.submitBingoClaim(sess.code, token) }
                .onSuccess { res ->
                    _ui.update { it.copy(hostLastClaimedDraw = drawnCount) }
                    showToast("BINGO! claim submitted (#${res.queuePosition} in queue).")
                    pollSessionOnce(sess.code)
                }
                .onFailure { e ->
                    val msg = e.message ?: "Could not submit BINGO! claim."
                    if (msg.contains("already won", ignoreCase = true)) {
                        _ui.update { st ->
                            st.copy(hostWonSeeds = st.hostWonSeeds + st.hostSeeds.toSet())
                        }
                        pollSessionOnce(sess.code)
                    }
                    showToast(msg)
                }
        }
    }

    // ==================== HOST POLL LOOP & FIFO CLAIM QUEUE ====================
    private fun startSessionPolling(code: String) {
        sessionPollJob?.cancel()
        sessionPollJob = viewModelScope.launch {
            while (isActive) {
                pollSessionOnce(code)
                delay(1800L)
            }
        }
    }

    private suspend fun pollSessionOnce(code: String) {
        runCatching { api.pollSession(code) }
            .onSuccess { poll ->
                val prev = _ui.value
                if (prev.activeSession?.code != code) return@onSuccess
                val playersChanged = prev.lobbyPlayers != poll.players
                val hostLobbyPlayer = poll.players.firstOrNull { it.isHost }
                val hostPlayerId = hostLobbyPlayer?.id
                val wonFromWinners = poll.roundWinners
                    .mapNotNull { w ->
                        val seed = w.winningSeed ?: return@mapNotNull null
                        if (seed in prev.hostSeeds || (hostPlayerId != null && w.playerId == hostPlayerId)) seed else null
                    }
                    .toSet()
                val syncedHostWon = poll.hostWonSeeds.toSet() + wonFromWinners
                val shouldRestoreHostSeat = hostLobbyPlayer != null &&
                    hostExitedSessionCode != code &&
                    prev.hostSeeds.isEmpty() &&
                    prev.displaySettings.cardPriceCents == 0 &&
                    !prev.roundSummaryMode
                _ui.update {
                    if (it.activeSession?.code != code) it
                    else it.copy(
                        lobbyPlayers = poll.players,
                        roundNumber = poll.roundNumber,
                        roundWinners = poll.roundWinners,
                        hostWonSeeds = if (syncedHostWon.isNotEmpty()) it.hostWonSeeds + syncedHostWon else it.hostWonSeeds,
                        playAlongEnabled = if (shouldRestoreHostSeat) true else it.playAlongEnabled,
                        timedDrawsEnabled = if (shouldRestoreHostSeat) true else it.timedDrawsEnabled,
                        hostPlayerName = if (shouldRestoreHostSeat && it.hostPlayerName.isBlank()) hostLobbyPlayer!!.displayName else it.hostPlayerName
                    )
                }
                if (shouldRestoreHostSeat) {
                    joinHostForPlayAlong(code)
                }
                if (playersChanged && _ui.value.drawnKeys.isEmpty()) {
                    pushFullCastSync()
                }
                if (poll.pendingClaims.isNotEmpty() && claimQueueJob?.isActive != true && _ui.value.postBingoWinner == null) {
                    startClaimVerificationQueue(code, poll.pendingClaims)
                }
            }
            .onFailure { err ->
                if (err is ApiException && (err.statusCode == 404 || err.statusCode == 410) && _ui.value.activeSession?.code == code) {
                    stopAllSessionLoops()
                    _ui.update {
                        it.copy(
                            activeSession = null,
                            activeSessions = it.activeSessions.filterNot { s -> s.code == code },
                            sessionIssuedSeeds = emptyMap(),
                            sessionSeedCounts = SeedCounts(paper = it.selectedLibrary?.paperSeeds?.size ?: 0),
                            lobbyPlayers = emptyList(),
                            roundWinners = emptyList(),
                            hostPlayerToken = null,
                            hostSeeds = emptyList(),
                            hostWonSeeds = emptySet(),
                            hostDaubedKeysBySeed = emptyMap(),
                            playAlongEnabled = false,
                            isPlayAlongPlaying = false,
                            gamePaused = false,
                            pauseOverlayVisible = false,
                            activeClaimBanner = null,
                            postBingoWinner = null,
                            roundSummaryMode = false,
                            showQrSheet = false
                        )
                    }
                    pushFullCastSync()
                    showToast("Game $code has ended.")
                }
            }
    }

    private fun startClaimVerificationQueue(code: String, initialClaims: List<PendingBingoClaim>) {
        if (claimQueueJob?.isActive == true) return
        autoDrawWasRunningBeforeClaim = _ui.value.autoDrawRunning
        if (_ui.value.autoDrawRunning) {
            pauseAutoDrawInternal()
        }

        claimQueueJob = viewModelScope.launch {
            try {
                var queue = initialClaims.sortedBy { it.id }
                val processedIds = mutableSetOf<Long>()
                var wonRound = false

                while (isActive && queue.isNotEmpty() && !wonRound) {
                    val claim = queue.firstOrNull { it.id !in processedIds } ?: break
                    processedIds.add(claim.id)

                    if (_ui.value.activeSession?.code != code) break
                    val lib = _ui.value.selectedLibrary ?: break

                    _ui.update { it.copy(activeClaimBanner = "${claim.displayName} — Verifying...") }
                    runCatching { api.resolveClaim(code, claim.id, result = "verifying") }
                    castManager.sendClaimVerifying(claim.id, claim.displayName, durationMs = 3000L)

                    delay(3000L)

                    val drawnSet = _ui.value.drawnKeys.toSet()
                    val alreadyWonSet = claim.wonSeeds.toSet()
                    val allPlayerSeeds = claim.allSeeds.ifEmpty { claim.seeds }
                    val seedsToCheck = claim.seeds.filter { it !in alreadyWonSet }
                    val registeredMap = seedsToCheck.associate { it.toString() to IssuedSeedEntry(source = "mobile") }
                    val winningResults = mutableListOf<Pair<VerificationResult, WinningCardPayload>>()

                    for (seed in seedsToCheck) {
                        val vr = runCatching {
                            BingoPrng.verifyCardBingo(
                                items = lib.items,
                                rawSeed = seed.toString(),
                                drawnKeys = drawnSet,
                                freeSpace = _ui.value.sessionHasFreeSpace,
                                paperSeeds = emptySet(),
                                sessionSeeds = registeredMap
                            )
                        }.getOrNull()
                        if (vr != null && vr.hasBingo) {
                            val cardNum = (allPlayerSeeds.indexOf(seed).takeIf { it >= 0 } ?: winningResults.size) + 1
                            val cardLines = vr.winningLines.joinToString(", ") { it.name }
                            winningResults.add(
                                vr to WinningCardPayload(
                                    seed = vr.seed,
                                    linesText = cardLines,
                                    cardNumber = cardNum
                                )
                            )
                        }
                    }

                    if (winningResults.isNotEmpty()) {
                        val firstResult = winningResults.first().first
                        val winningCards = winningResults.map { it.second }
                        val linesText = if (winningCards.size == 1) {
                            winningCards.first().linesText
                        } else {
                            winningCards.joinToString(" · ") { wc ->
                                if (wc.linesText.isNotBlank()) "Card ${wc.cardNumber}: ${wc.linesText}" else "Card ${wc.cardNumber}"
                            }
                        }
                        runCatching {
                            api.resolveClaim(
                                code = code,
                                claimId = claim.id,
                                result = "bingo",
                                winningSeed = firstResult.seed,
                                winningDetail = linesText,
                                winningCards = winningCards,
                                supersedeRemaining = false
                            )
                        }
                        val newlyWonSeeds = winningCards.map { it.seed }.toSet()
                        val hostPlayerId = _ui.value.lobbyPlayers.firstOrNull { it.isHost }?.id
                        val isHostClaim = _ui.value.hostSeeds.any { it in newlyWonSeeds } ||
                            (hostPlayerId != null && claim.playerId == hostPlayerId)
                        castManager.sendVerifyOverlay(
                            result = firstResult,
                            playerName = claim.displayName,
                            winningCards = winningCards
                        )
                        _ui.update {
                            it.copy(
                                activeClaimBanner = null,
                                hostWonSeeds = if (isHostClaim) it.hostWonSeeds + newlyWonSeeds else it.hostWonSeeds,
                                postBingoWinner = PostBingoWinnerState(
                                    claimId = claim.id,
                                    playerName = claim.displayName,
                                    winningSeed = firstResult.seed,
                                    linesText = linesText,
                                    winningCards = winningCards
                                )
                            )
                        }
                        // Refresh winners immediately
                        runCatching { api.pollSession(code) }.onSuccess { p ->
                            val polledHostId = p.players.firstOrNull { it.isHost }?.id ?: hostPlayerId
                            val wonFromRound = p.roundWinners
                                .mapNotNull { w ->
                                    val seed = w.winningSeed ?: return@mapNotNull null
                                    if (seed in _ui.value.hostSeeds || (polledHostId != null && w.playerId == polledHostId)) seed else null
                                }
                                .toSet()
                            val polledHostWon = p.hostWonSeeds.toSet() + wonFromRound
                            _ui.update { st ->
                                if (st.activeSession?.code != code) st
                                else st.copy(
                                    roundWinners = p.roundWinners,
                                    lobbyPlayers = p.players,
                                    hostWonSeeds = if (polledHostWon.isNotEmpty()) st.hostWonSeeds + polledHostWon else st.hostWonSeeds
                                )
                            }
                        }
                        wonRound = true
                        break
                    } else {
                        _ui.update { it.copy(activeClaimBanner = "${claim.displayName} — No Bingo, resuming...") }
                        runCatching { api.resolveClaim(code, claim.id, result = "no_bingo") }
                        castManager.sendClaimFalseX(claim.id, claim.displayName, xFlashMs = 700L, noBingoMs = 2000L)
                        delay(2750L)

                        // Re-fetch pending claims in case more arrived during animation
                        val nextPoll = runCatching { api.pollSession(code) }.getOrNull()
                        queue = nextPoll?.pendingClaims
                            ?.filter { it.id !in processedIds }
                            ?.sortedBy { it.id }
                            .orEmpty()
                    }
                }

                if (!wonRound) {
                    _ui.update { it.copy(activeClaimBanner = null) }
                    if ((autoDrawWasRunningBeforeClaim || _ui.value.isPlayAlongPlaying || _ui.value.timedDrawsEnabled) &&
                        (_ui.value.timedDrawsEnabled || _ui.value.playAlongEnabled) &&
                        !_ui.value.gamePaused &&
                        _ui.value.postBingoWinner == null &&
                        !_ui.value.roundSummaryMode
                    ) {
                        autoDrawWasRunningBeforeClaim = false
                        startAutoDrawLoop()
                    } else {
                        autoDrawWasRunningBeforeClaim = false
                    }
                }
            } finally {
                claimQueueJob = null
            }
        }
    }

    // ==================== POST-BINGO & CHAMPION TROPHY FLOW ====================
    fun keepPlayingAfterBingo() {
        castManager.sendVerifyOverlay(null)
        _ui.update { it.copy(postBingoWinner = null, activeClaimBanner = null) }
        val activeCode = _ui.value.activeSession?.code
        if (activeCode != null) {
            viewModelScope.launch { pollSessionOnce(activeCode) }
        }
        if ((autoDrawWasRunningBeforeClaim || _ui.value.isPlayAlongPlaying || _ui.value.timedDrawsEnabled) &&
            (_ui.value.timedDrawsEnabled || _ui.value.playAlongEnabled) &&
            !_ui.value.gamePaused &&
            !_ui.value.roundSummaryMode
        ) {
            autoDrawWasRunningBeforeClaim = false
            startAutoDrawLoop()
        } else {
            autoDrawWasRunningBeforeClaim = false
        }
    }

    fun endRoundWithTrophy() {
        claimQueueJob?.cancel()
        claimQueueJob = null
        pauseAutoDrawInternal()
        autoDrawWasRunningBeforeClaim = false
        val s = _ui.value
        _ui.update {
            it.copy(
                postBingoWinner = null,
                activeClaimBanner = null,
                roundSummaryMode = true,
                gamePaused = false,
                pauseOverlayVisible = false,
                isPlayAlongPlaying = false
            )
        }
        castManager.sendRoundSummary(s.roundNumber, s.roundWinners)
    }

    fun startNewRoundSameLibrary() {
        val sess = _ui.value.activeSession ?: return
        val lib = _ui.value.selectedLibrary ?: return
        val showQr = _ui.value.showQrLobby
        val playAlong = _ui.value.playAlongEnabled && _ui.value.displaySettings.cardPriceCents == 0
        val autoSec = _ui.value.autoDrawSeconds

        viewModelScope.launch {
            _ui.update { it.copy(busy = true) }
            runCatching {
                api.startNewRound(
                    code = sess.code,
                    showQrLobby = showQr,
                    playAlongEnabled = playAlong,
                    autoDrawSeconds = autoSec
                )
            }.onSuccess { updatedSess ->
                tokenStore.saveLocalDraws(lib.id, emptyList())
                hostExitedSessionCode = null
                _ui.update {
                    it.copy(
                        busy = false,
                        activeSession = updatedSess,
                        roundNumber = updatedSess.roundNumber,
                        drawnKeys = emptyList(),
                        hostWonSeeds = emptySet(),
                        hostDaubedKeysBySeed = emptyMap(),
                        hostLastClaimedDraw = -1,
                        postBingoWinner = null,
                        activeClaimBanner = null,
                        roundSummaryMode = false,
                        gamePaused = false,
                        pauseOverlayVisible = false,
                        isPlayAlongPlaying = false,
                        verifyResult = null,
                        roundWinners = emptyList(),
                        playAlongEnabled = playAlong,
                        autoDrawRunning = false,
                        autoDrawRemainingSec = autoSec
                    )
                }
                if (playAlong) {
                    joinHostForPlayAlong(updatedSess.code)
                }
                pushFullCastSync()
                showToast("Round ${updatedSess.roundNumber} ready!")
            }.onFailure { e ->
                _ui.update { it.copy(busy = false) }
                showToast(e.message ?: "Could not start new round.")
            }
        }
    }

    // ==================== MANUAL PAPER-CARD VERIFICATION ====================
    fun togglePaperVerifier() = _ui.update { it.copy(showPaperVerifier = !it.showPaperVerifier) }

    fun setSessionHasFreeSpace(enabled: Boolean) {
        val s = _ui.value
        val lib = s.selectedLibrary ?: return
        if (lib.items.size < 25) {
            showToast("Add at least 25 items to play without a FREE space.")
            return
        }
        if (s.drawnKeys.isNotEmpty() || s.lobbyPlayers.isNotEmpty()) {
            showToast("Locked once players join or the round starts.")
            return
        }
        _ui.update { it.copy(sessionHasFreeSpace = enabled) }
        val sess = s.activeSession
        if (sess != null && sess.libraryId == lib.id) {
            val ds = s.displaySettings
            viewModelScope.launch {
                runCatching {
                    api.publishSession(
                        libraryId = lib.id,
                        code = sess.code,
                        oldCode = null,
                        forceNewCode = false,
                        cardPriceCents = ds.cardPriceCents,
                        maxCardsPerPlayer = ds.maxCardsPerPlayer,
                        drawnKeys = emptyList(),
                        showQrLobby = s.showQrLobby,
                        playAlongEnabled = s.playAlongEnabled,
                        autoDrawSeconds = s.autoDrawSeconds,
                        hasFreeSpace = enabled
                    )
                }.onSuccess { updated ->
                    _ui.update { if (it.activeSession?.code == sess.code) it.copy(activeSession = updated, sessionHasFreeSpace = updated.hasFreeSpace) else it }
                    pushFullCastSync()
                }
            }
        } else {
            pushFullCastSync()
        }
    }

    fun verifyCard(rawSeed: String) {
        val lib = _ui.value.selectedLibrary ?: return
        val parsedSeed = rawSeed.filter { it.isDigit() }.toLongOrNull()
        val isPaperSeed = parsedSeed != null && parsedSeed in lib.paperSeeds.toSet() &&
            _ui.value.sessionIssuedSeeds[parsedSeed.toString()]?.source != "mobile"
        val effectiveFreeSpace = if (isPaperSeed && parsedSeed != null) {
            lib.paperSeedHasFreeSpace(parsedSeed) ?: _ui.value.sessionHasFreeSpace
        } else {
            _ui.value.sessionHasFreeSpace
        }
        runCatching {
            BingoPrng.verifyCardBingo(
                items = lib.items,
                rawSeed = rawSeed,
                drawnKeys = _ui.value.drawnKeys.toSet(),
                freeSpace = effectiveFreeSpace,
                paperSeeds = lib.paperSeeds.toSet(),
                sessionSeeds = _ui.value.sessionIssuedSeeds
            )
        }.onSuccess { result ->
            _ui.update { it.copy(verifyResult = result) }
            castManager.sendVerifyOverlay(result)
        }.onFailure { e ->
            showToast(e.message ?: "Enter a valid numeric card seed.")
        }
    }

    fun dismissVerification() {
        _ui.update { it.copy(verifyResult = null) }
        castManager.sendVerifyOverlay(null)
    }

    // ==================== PHONE GAME CODE & QR ====================
    fun publishGameCode(forceNewCode: Boolean) {
        val lib = _ui.value.selectedLibrary ?: return
        val needed = if (_ui.value.sessionHasFreeSpace) 24 else 25
        if (lib.items.size < needed) {
            showToast("Library needs at least $needed items before publishing a Game Code.")
            return
        }
        val prev = _ui.value.activeSession
        val ds = _ui.value.displaySettings
        val playAlong = if (ds.cardPriceCents > 0) false else _ui.value.playAlongEnabled

        viewModelScope.launch {
            _ui.update { it.copy(busy = true) }
            runCatching {
                api.publishSession(
                    libraryId = lib.id,
                    code = if (!forceNewCode) prev?.code else null,
                    oldCode = if (forceNewCode) prev?.code else null,
                    forceNewCode = forceNewCode,
                    cardPriceCents = ds.cardPriceCents,
                    maxCardsPerPlayer = ds.maxCardsPerPlayer,
                    drawnKeys = if (forceNewCode) emptyList() else _ui.value.drawnKeys,
                    showQrLobby = _ui.value.showQrLobby,
                    playAlongEnabled = playAlong,
                    autoDrawSeconds = _ui.value.autoDrawSeconds,
                    hasFreeSpace = _ui.value.sessionHasFreeSpace
                )
            }.onSuccess { session ->
                if (forceNewCode) {
                    tokenStore.saveLocalDraws(lib.id, emptyList())
                hostExitedSessionCode = null
                }
                _ui.update {
                    it.copy(
                        busy = false,
                        activeSession = session,
                        roundNumber = session.roundNumber,
                        drawnKeys = if (forceNewCode) emptyList() else it.drawnKeys,
                        verifyResult = if (forceNewCode) null else it.verifyResult,
                        lobbyPlayers = if (forceNewCode) emptyList() else it.lobbyPlayers,
                        roundWinners = if (forceNewCode) emptyList() else it.roundWinners,
                        postBingoWinner = if (forceNewCode) null else it.postBingoWinner,
                        roundSummaryMode = if (forceNewCode) false else it.roundSummaryMode,
                        hostSeeds = if (forceNewCode) emptyList() else it.hostSeeds,
                        hostWonSeeds = if (forceNewCode) emptySet() else it.hostWonSeeds,
                        hostDaubedKeysBySeed = if (forceNewCode) emptyMap() else it.hostDaubedKeysBySeed,
                        hostLastClaimedDraw = if (forceNewCode) -1 else it.hostLastClaimedDraw,
                        sessionSeedCounts = session.seedCounts,
                        showQrSheet = true
                    )
                }
                pushFullCastSync()
                startLedgerPolling(session.code)
                startSessionPolling(session.code)
                if (playAlong && (forceNewCode || _ui.value.hostPlayerToken == null)) {
                    joinHostForPlayAlong(session.code)
                }
                showToast(if (forceNewCode) "New Game Code: ${session.code}" else "Published Game Code: ${session.code}")
            }.onFailure { e ->
                _ui.update { it.copy(busy = false) }
                showToast(e.message ?: "Could not publish Game Code.")
            }
        }
    }

    fun endSession(code: String) {
        viewModelScope.launch {
            runCatching { api.endSession(code) }
                .onSuccess {
                    val wasCurrent = _ui.value.activeSession?.code == code
                    if (wasCurrent) {
                        stopAllSessionLoops()
                    }
                    _ui.update {
                        it.copy(
                            activeSessions = it.activeSessions.filterNot { s -> s.code == code },
                            activeSession = if (wasCurrent) null else it.activeSession,
                            sessionIssuedSeeds = if (wasCurrent) emptyMap() else it.sessionIssuedSeeds,
                            sessionSeedCounts = if (wasCurrent) SeedCounts(paper = it.selectedLibrary?.paperSeeds?.size ?: 0) else it.sessionSeedCounts,
                            lobbyPlayers = if (wasCurrent) emptyList() else it.lobbyPlayers,
                            roundWinners = if (wasCurrent) emptyList() else it.roundWinners,
                            postBingoWinner = if (wasCurrent) null else it.postBingoWinner,
                            activeClaimBanner = if (wasCurrent) null else it.activeClaimBanner,
                            roundSummaryMode = if (wasCurrent) false else it.roundSummaryMode,
                            gamePaused = if (wasCurrent) false else it.gamePaused,
                            pauseOverlayVisible = if (wasCurrent) false else it.pauseOverlayVisible,
                            isPlayAlongPlaying = if (wasCurrent) false else it.isPlayAlongPlaying,
                            hostPlayerToken = if (wasCurrent) null else it.hostPlayerToken,
                            hostSeeds = if (wasCurrent) emptyList() else it.hostSeeds,
                            hostWonSeeds = if (wasCurrent) emptySet() else it.hostWonSeeds,
                            hostDaubedKeysBySeed = if (wasCurrent) emptyMap() else it.hostDaubedKeysBySeed,
                            showQrSheet = if (wasCurrent) false else it.showQrSheet
                        )
                    }
                    if (wasCurrent) pushFullCastSync()
                    showToast("Ended Game Code $code.")
                }
                .onFailure { e -> showToast(e.message ?: "Could not end session.") }
        }
    }

    private fun startLedgerPolling(code: String) {
        ledgerPollJob?.cancel()
        ledgerPollJob = viewModelScope.launch {
            while (isActive) {
                runCatching { api.getSessionLedger(code) }
                    .onSuccess { ledger ->
                        _ui.update {
                            if (it.activeSession?.code != code) it
                            else it.copy(
                                sessionIssuedSeeds = ledger.issuedSeeds,
                                sessionSeedCounts = ledger.seedCounts,
                                activeSession = it.activeSession.copy(
                                    started = ledger.started,
                                    drawnCount = ledger.drawnCount,
                                    seedCounts = ledger.seedCounts
                                )
                            )
                        }
                    }
                delay(12_000L)
            }
        }
    }

    fun buildJoinUrl(code: String): String =
        "${BuildConfig.PLAY_BASE_URL.trimEnd('/')}/?code=$code"

    // ==================== UI TOGGLES & LIVE CAST DISPLAY SETTINGS ====================
    fun toggleFlashboard() = _ui.update { it.copy(showFlashboard = !it.showFlashboard) }
    fun toggleHistory() = _ui.update { it.copy(showHistory = !it.showHistory) }
    fun setQrSheetVisible(show: Boolean) = _ui.update { it.copy(showQrSheet = show) }
    fun setCastSettingsSheetVisible(show: Boolean) {
        _ui.update { it.copy(showCastSettingsSheet = show) }
        if (!show && _ui.value.playAlongEnabled) {
            _ui.value.activeSession?.let { sess ->
                joinHostForPlayAlong(sess.code)
            }
        }
    }

    fun updateDisplaySettings(transform: (DisplaySettings) -> DisplaySettings) {
        val next = transform(_ui.value.displaySettings)
        _ui.update { it.copy(displaySettings = next) }
        castManager.sendDisplaySettings(
            next,
            showLabel = _ui.value.showCallLabel,
            waitToShowLabel = _ui.value.waitToShowCallLabel
        )

        settingsSaveJob?.cancel()
        settingsSaveJob = viewModelScope.launch {
            delay(400L)
            runCatching { api.saveDisplaySettings(next) }
        }
    }

    fun pushFullCastSync() {
        val s = _ui.value
        val lib = s.selectedLibrary
        if (s.screen == AppScreen.CALLER && lib != null) {
            val summary = if (s.roundSummaryMode) RoundSummaryState(s.roundNumber, s.roundWinners) else null
            castManager.sendStateSync(
                library = lib,
                drawnKeys = s.drawnKeys,
                gameCode = s.activeSession?.code,
                displaySettings = s.displaySettings,
                overlay = s.verifyResult,
                players = s.lobbyPlayers,
                showQrLobby = s.showQrLobby,
                roundSummary = summary,
                autoDrawTimer = currentAutoDrawTimerPayload(),
                pauseState = PauseStatePayload(paused = s.gamePaused, showOverlay = s.pauseOverlayVisible),
                hasFreeSpace = s.sessionHasFreeSpace,
                showLabel = s.showCallLabel,
                waitToShowLabel = s.waitToShowCallLabel
            )
        } else {
            castManager.sendStandby()
        }
    }

    private fun enqueueWebDisplaySync(type: String, payload: JsonObject) {
        if (_ui.value.activeSession?.code == null) return
        displaySyncChannel.trySend(type to payload)
    }

    override fun onCleared() {
        super.onCleared()
        stopAllSessionLoops()
        displaySyncChannel.close()
        castManager.destroy()
    }
}
