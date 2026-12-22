package party.ultimatebingo.caller.ui

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import party.ultimatebingo.caller.BuildConfig
import party.ultimatebingo.caller.cast.BingoCastManager
import party.ultimatebingo.caller.cast.CastUiState
import party.ultimatebingo.caller.core.BingoLibrary
import party.ultimatebingo.caller.core.BingoPrng
import party.ultimatebingo.caller.core.CatalogPackSummary
import party.ultimatebingo.caller.core.DisplaySettings
import party.ultimatebingo.caller.core.GameSession
import party.ultimatebingo.caller.core.IssuedSeedEntry
import party.ultimatebingo.caller.core.SeedCounts
import party.ultimatebingo.caller.core.UserProfile
import party.ultimatebingo.caller.core.VerificationResult
import party.ultimatebingo.caller.data.ApiException
import party.ultimatebingo.caller.data.BingoApiClient
import party.ultimatebingo.caller.data.TokenStore
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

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
    val user: UserProfile? = null,
    val displaySettings: DisplaySettings = DisplaySettings(),
    val libraries: List<BingoLibrary> = emptyList(),
    val catalogPacks: List<CatalogPackSummary> = emptyList(),
    val activeSessions: List<GameSession> = emptyList(),
    val selectedLibrary: BingoLibrary? = null,
    val activeSession: GameSession? = null,
    val sessionIssuedSeeds: Map<String, IssuedSeedEntry> = emptyMap(),
    val sessionSeedCounts: SeedCounts = SeedCounts(),
    val drawnKeys: List<String> = emptyList(),
    val verifyResult: VerificationResult? = null,
    val showFlashboard: Boolean = true,
    val showHistory: Boolean = false,
    val showQrSheet: Boolean = false,
    val showCatalogSheet: Boolean = false,
    val showCastSettingsSheet: Boolean = false
)

class CallerViewModel(application: Application) : AndroidViewModel(application) {

    private val tokenStore = TokenStore(application)
    val api = BingoApiClient(tokenStore)

    private val _ui = MutableStateFlow(CallerUiState())
    val ui: StateFlow<CallerUiState> = _ui.asStateFlow()

    val castManager = BingoCastManager(
        context = application,
        resolveAssetUrl = { api.resolveAssetUrl(it) },
        onRequestFullSync = { pushFullCastSync() }
    )
    val castState: StateFlow<CastUiState> = castManager.state

    private var ledgerPollJob: Job? = null
    private var settingsSaveJob: Job? = null

    init {
        bootstrap()
        // Auto-collapse flashboard when TV Cast connects to keep the phone UI clutter-free
        viewModelScope.launch {
            castState.collect { cs ->
                if (cs.connected && _ui.value.screen == AppScreen.CALLER) {
                    _ui.update { it.copy(showFlashboard = false) }
                }
            }
        }
    }

    fun clearToast() {
        _ui.update { it.copy(statusToast = null) }
    }

    fun clearError() {
        _ui.update { it.copy(errorMessage = null) }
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
                .onSuccess { user -> onAuthenticated(user) }
                .onFailure { e -> _ui.update { it.copy(busy = false, errorMessage = e.message ?: "Sign in failed.") } }
        }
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
        ledgerPollJob?.cancel()
        castManager.sendStandby()
        viewModelScope.launch {
            api.revokeCurrentToken()
            _ui.value = CallerUiState(screen = AppScreen.AUTH)
        }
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
        val matchingSession = resumeSession ?: _ui.value.activeSessions.firstOrNull { it.libraryId == library.id }
        val initialDraws = matchingSession?.drawnKeys ?: tokenStore.loadLocalDraws(library.id)
        val casting = castState.value.connected

        _ui.update {
            it.copy(
                screen = AppScreen.CALLER,
                selectedLibrary = library,
                activeSession = matchingSession,
                drawnKeys = initialDraws,
                sessionIssuedSeeds = emptyMap(),
                sessionSeedCounts = matchingSession?.seedCounts ?: SeedCounts(paper = library.paperSeeds.size),
                verifyResult = null,
                showFlashboard = !casting,
                showHistory = false,
                showQrSheet = false
            )
        }

        pushFullCastSync()
        if (matchingSession != null) {
            startLedgerPolling(matchingSession.code)
        } else {
            ledgerPollJob?.cancel()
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
        ledgerPollJob?.cancel()
        castManager.sendStandby()
        _ui.update {
            it.copy(
                screen = AppScreen.LIBRARIES,
                verifyResult = null,
                showQrSheet = false,
                showCastSettingsSheet = false
            )
        }
        refreshLibrariesAndSessions()
    }

    // ==================== LIVE CALLER ACTIONS ====================
    fun drawNext(): Boolean {
        val lib = _ui.value.selectedLibrary ?: return false
        val next = BingoPrng.drawRandomUnselected(lib.items, _ui.value.drawnKeys.toSet())
        if (next == null) {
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
                activeSession = sess?.copy(
                    drawnKeys = updatedKeys,
                    drawnCount = updatedKeys.size,
                    started = updatedKeys.isNotEmpty()
                )
            )
        }
        castManager.sendDrawUpdate(lib, updatedKeys, sess?.code)

        if (sess != null) {
            viewModelScope.launch {
                runCatching { api.updateSessionProgress(sess.code, updatedKeys) }
            }
        }
    }

    // ==================== CARD VERIFICATION ====================
    fun verifyCard(rawSeed: String) {
        val lib = _ui.value.selectedLibrary ?: return
        runCatching {
            BingoPrng.verifyCardBingo(
                items = lib.items,
                rawSeed = rawSeed,
                drawnKeys = _ui.value.drawnKeys.toSet(),
                freeSpace = lib.hasFreeSpace,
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
        val needed = if (lib.hasFreeSpace) 24 else 25
        if (lib.items.size < needed) {
            showToast("Library needs at least $needed items before publishing a Game Code.")
            return
        }
        val prev = _ui.value.activeSession
        val ds = _ui.value.displaySettings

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
                    drawnKeys = if (forceNewCode) emptyList() else _ui.value.drawnKeys
                )
            }.onSuccess { session ->
                if (forceNewCode) {
                    tokenStore.saveLocalDraws(lib.id, emptyList())
                }
                _ui.update {
                    it.copy(
                        busy = false,
                        activeSession = session,
                        drawnKeys = if (forceNewCode) emptyList() else it.drawnKeys,
                        verifyResult = if (forceNewCode) null else it.verifyResult,
                        sessionSeedCounts = session.seedCounts,
                        showQrSheet = true
                    )
                }
                pushFullCastSync()
                startLedgerPolling(session.code)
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
                    if (wasCurrent) ledgerPollJob?.cancel()
                    _ui.update {
                        it.copy(
                            activeSessions = it.activeSessions.filterNot { s -> s.code == code },
                            activeSession = if (wasCurrent) null else it.activeSession,
                            sessionIssuedSeeds = if (wasCurrent) emptyMap() else it.sessionIssuedSeeds,
                            sessionSeedCounts = if (wasCurrent) SeedCounts(paper = it.selectedLibrary?.paperSeeds?.size ?: 0) else it.sessionSeedCounts,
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
    fun setCastSettingsSheetVisible(show: Boolean) = _ui.update { it.copy(showCastSettingsSheet = show) }

    fun updateDisplaySettings(transform: (DisplaySettings) -> DisplaySettings) {
        val next = transform(_ui.value.displaySettings)
        _ui.update { it.copy(displaySettings = next) }
        castManager.sendDisplaySettings(next)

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
            castManager.sendStateSync(
                library = lib,
                drawnKeys = s.drawnKeys,
                gameCode = s.activeSession?.code,
                displaySettings = s.displaySettings,
                overlay = s.verifyResult
            )
        } else {
            castManager.sendStandby()
        }
    }

    override fun onCleared() {
        super.onCleared()
        ledgerPollJob?.cancel()
        castManager.destroy()
    }
}
