package party.ultimatebingo.caller.data

import android.os.Build
import party.ultimatebingo.caller.BuildConfig
import party.ultimatebingo.caller.core.BingoLibrary
import party.ultimatebingo.caller.core.CatalogPackSummary
import party.ultimatebingo.caller.core.ClaimSubmitResult
import party.ultimatebingo.caller.core.DisplaySettings
import party.ultimatebingo.caller.core.GameSession
import party.ultimatebingo.caller.core.HostJoinResult
import party.ultimatebingo.caller.core.SessionLedger
import party.ultimatebingo.caller.core.SessionPollResult
import party.ultimatebingo.caller.core.UserProfile
import party.ultimatebingo.caller.core.WinningCardPayload
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.util.concurrent.TimeUnit

class ApiException(val statusCode: Int, override val message: String) : Exception(message)

class BingoApiClient(private val tokenStore: TokenStore) {

    private val json = Json {
        ignoreUnknownKeys = true
        isLenient = true
        coerceInputValues = true
    }

    private val http = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(25, TimeUnit.SECONDS)
        .writeTimeout(25, TimeUnit.SECONDS)
        .build()

    private val jsonMediaType = "application/json; charset=utf-8".toMediaType()
    private val baseUrl = BuildConfig.API_BASE_URL.trimEnd('/')

    @Serializable
    private data class ErrorEnvelope(val ok: Boolean = false, val error: String? = null)

    @Serializable
    private data class AuthMeEnvelope(
        val ok: Boolean = false,
        val authenticated: Boolean = false,
        val user: UserProfile? = null,
        val defaultCastAppId: String = ""
    )

    @Serializable
    private data class TokenLoginEnvelope(
        val ok: Boolean = false,
        val token: String = "",
        val user: UserProfile? = null,
        val requires2fa: Boolean = false,
        val requires2faSetup: Boolean = false,
        val challengeToken: String? = null,
        val error: String? = null
    )

    sealed class LoginResult {
        data class Authenticated(val token: String, val user: UserProfile) : LoginResult()
        data class RequiresTwoFactor(val challengeToken: String) : LoginResult()
        data class RequiresTwoFactorSetup(val message: String) : LoginResult()
    }

    @Serializable
    private data class LibrariesEnvelope(val ok: Boolean = false, val libraries: List<BingoLibrary> = emptyList())

    @Serializable
    private data class CatalogEnvelope(val ok: Boolean = false, val packs: List<CatalogPackSummary> = emptyList())

    @Serializable
    private data class SingleLibraryEnvelope(val ok: Boolean = false, val library: BingoLibrary? = null)

    @Serializable
    private data class SessionsEnvelope(val ok: Boolean = false, val sessions: List<GameSession> = emptyList())

    @Serializable
    private data class SingleSessionEnvelope(val ok: Boolean = false, val session: GameSession? = null)

    @Serializable
    private data class DisplaySettingsEnvelope(val ok: Boolean = false, val displaySettings: DisplaySettings? = null)

    @Serializable
    private data class ClaimSubmitEnvelope(val ok: Boolean = false, val claim: ClaimSubmitResult? = null)

    data class AuthMeResult(val authenticated: Boolean, val user: UserProfile?, val defaultCastAppId: String)

    private fun deviceLabel(): String =
        "${Build.MANUFACTURER} ${Build.MODEL}".trim().ifBlank { "Android Caller" }

    private suspend fun rawRequest(method: String, path: String, bodyJson: String? = null): String =
        withContext(Dispatchers.IO) {
            val url = "$baseUrl$path"
            val builder = Request.Builder()
                .url(url)
                .header("Accept", "application/json")
            tokenStore.getToken()?.let { tok ->
                builder.header("Authorization", "Bearer $tok")
            }

            when (method) {
                "GET" -> builder.get()
                "POST" -> builder.post((bodyJson ?: "{}").toRequestBody(jsonMediaType))
                "PUT" -> builder.put((bodyJson ?: "{}").toRequestBody(jsonMediaType))
                else -> throw IllegalArgumentException("Unsupported method $method")
            }

            try {
                http.newCall(builder.build()).execute().use { resp ->
                    val text = resp.body?.string().orEmpty()
                    if (!resp.isSuccessful) {
                        val errMsg = runCatching {
                            json.decodeFromString<ErrorEnvelope>(text).error
                        }.getOrNull()?.takeIf { it.isNotBlank() }
                            ?: "Request failed (HTTP ${resp.code})"
                        throw ApiException(resp.code, errMsg)
                    }
                    text
                }
            } catch (e: ApiException) {
                throw e
            } catch (e: IOException) {
                throw ApiException(0, "Network error: ${e.message ?: "Unable to reach Ultimate Bingo Party server"}")
            }
        }

    suspend fun getMe(): AuthMeResult {
        val text = rawRequest("GET", "/auth/me")
        val env = json.decodeFromString<AuthMeEnvelope>(text)
        return AuthMeResult(env.authenticated, env.user, env.defaultCastAppId)
    }

    suspend fun login(login: String, password: String): LoginResult {
        val body = buildJsonObject {
            put("login", login.trim())
            put("password", password)
            put("deviceName", deviceLabel())
        }.toString()
        val text = rawRequest("POST", "/auth/token-login", body)
        val env = json.decodeFromString<TokenLoginEnvelope>(text)
        if (env.requires2fa && !env.challengeToken.isNullOrBlank()) {
            return LoginResult.RequiresTwoFactor(env.challengeToken)
        }
        if (env.requires2faSetup) {
            return LoginResult.RequiresTwoFactorSetup(
                env.error?.takeIf { it.isNotBlank() }
                    ?: "Your admin account requires 2-Factor Authentication setup. Please sign in on the web portal first."
            )
        }
        if (env.token.isBlank() || env.user == null) {
            throw ApiException(500, "Invalid login response from server.")
        }
        tokenStore.saveToken(env.token)
        return LoginResult.Authenticated(env.token, env.user)
    }

    suspend fun verifyTwoFactor(challengeToken: String, code: String): Pair<String, UserProfile> {
        val body = buildJsonObject {
            put("challengeToken", challengeToken.trim())
            put("code", code.trim())
        }.toString()
        val text = rawRequest("POST", "/auth/2fa/verify", body)
        val env = json.decodeFromString<TokenLoginEnvelope>(text)
        if (env.token.isBlank() || env.user == null) {
            throw ApiException(500, "Invalid verification response from server.")
        }
        tokenStore.saveToken(env.token)
        return env.token to env.user
    }

    suspend fun register(email: String, username: String, password: String): UserProfile {
        val body = buildJsonObject {
            put("email", email.trim())
            put("username", username.trim())
            put("password", password)
            put("issueToken", true)
            put("deviceName", deviceLabel())
        }.toString()
        val text = rawRequest("POST", "/auth/register", body)
        val env = json.decodeFromString<TokenLoginEnvelope>(text)
        if (env.token.isBlank() || env.user == null) {
            throw ApiException(500, "Invalid registration response from server.")
        }
        tokenStore.saveToken(env.token)
        return env.user
    }

    suspend fun revokeCurrentToken() {
        runCatching { rawRequest("POST", "/auth/token-revoke", "{}") }
        tokenStore.clearToken()
    }

    suspend fun listLibraries(): List<BingoLibrary> {
        val text = rawRequest("GET", "/libraries")
        return json.decodeFromString<LibrariesEnvelope>(text).libraries
    }

    suspend fun listCatalog(): List<CatalogPackSummary> {
        val text = rawRequest("GET", "/catalog")
        return json.decodeFromString<CatalogEnvelope>(text).packs
    }

    suspend fun importCatalogPack(packId: Int, name: String, hasFreeSpace: Boolean): BingoLibrary {
        val body = buildJsonObject {
            put("packId", packId)
            put("name", name.trim())
            put("hasFreeSpace", hasFreeSpace)
        }.toString()
        val text = rawRequest("POST", "/catalog/import", body)
        return json.decodeFromString<SingleLibraryEnvelope>(text).library
            ?: throw ApiException(500, "Server did not return imported library.")
    }

    suspend fun listActiveSessions(): List<GameSession> {
        val text = rawRequest("GET", "/sessions")
        return json.decodeFromString<SessionsEnvelope>(text).sessions
    }

    suspend fun publishSession(
        libraryId: Int,
        code: String?,
        oldCode: String?,
        forceNewCode: Boolean,
        cardPriceCents: Int,
        maxCardsPerPlayer: Int,
        drawnKeys: List<String>,
        showQrLobby: Boolean = true,
        playAlongEnabled: Boolean = false,
        autoDrawSeconds: Int? = null,
        hasFreeSpace: Boolean? = null
    ): GameSession {
        val body = buildJsonObject {
            put("libraryId", libraryId)
            if (code != null) put("code", code)
            if (oldCode != null) put("oldCode", oldCode)
            put("forceNewCode", forceNewCode)
            put("cardPriceCents", cardPriceCents)
            put("maxCardsPerPlayer", maxCardsPerPlayer)
            put("showQrLobby", showQrLobby)
            put("playAlongEnabled", playAlongEnabled)
            if (autoDrawSeconds != null) put("autoDrawSeconds", autoDrawSeconds)
            if (hasFreeSpace != null) put("hasFreeSpace", hasFreeSpace)
            put("started", !forceNewCode && drawnKeys.isNotEmpty())
            put("drawnKeys", buildJsonArray {
                if (!forceNewCode) drawnKeys.forEach { add(JsonPrimitive(it)) }
            })
        }.toString()
        val text = rawRequest("POST", "/sessions/publish", body)
        return json.decodeFromString<SingleSessionEnvelope>(text).session
            ?: throw ApiException(500, "Could not publish game session.")
    }

    suspend fun pollSession(code: String): SessionPollResult {
        val text = rawRequest("GET", "/sessions/$code/poll")
        return json.decodeFromString<SessionPollResult>(text)
    }

    suspend fun hostJoinSession(
        code: String,
        displayName: String? = null,
        playerToken: String? = null
    ): HostJoinResult {
        val body = buildJsonObject {
            if (!displayName.isNullOrBlank()) put("displayName", displayName.trim())
            if (!playerToken.isNullOrBlank()) put("playerToken", playerToken.trim())
        }.toString()
        val text = rawRequest("POST", "/sessions/$code/host-join", body)
        return json.decodeFromString<HostJoinResult>(text)
    }

    suspend fun leaveSession(code: String, playerToken: String) {
        val body = buildJsonObject {
            put("code", code)
            put("playerToken", playerToken)
            put("mode", "leave")
        }.toString()
        rawRequest("POST", "/play/leave", body)
    }

    suspend fun submitBingoClaim(code: String, playerToken: String): ClaimSubmitResult {
        val body = buildJsonObject {
            put("code", code)
            put("playerToken", playerToken)
        }.toString()
        val text = rawRequest("POST", "/play/claim-bingo", body)
        return json.decodeFromString<ClaimSubmitEnvelope>(text).claim
            ?: throw ApiException(500, "Invalid claim response from server.")
    }

    suspend fun resolveClaim(
        code: String,
        claimId: Long,
        result: String,
        winningSeed: Long? = null,
        winningDetail: String? = null,
        winningCards: List<WinningCardPayload> = emptyList(),
        supersedeRemaining: Boolean = false
    ) {
        val body = buildJsonObject {
            put("claimId", claimId)
            put("result", result)
            if (winningSeed != null && winningSeed > 0L) put("winningSeed", winningSeed)
            if (!winningDetail.isNullOrBlank()) put("winningDetail", winningDetail)
            if (winningCards.isNotEmpty()) {
                put("winningCards", buildJsonArray {
                    winningCards.forEach { wc ->
                        add(buildJsonObject {
                            put("seed", wc.seed)
                            put("linesText", wc.linesText)
                            put("cardNumber", wc.cardNumber)
                        })
                    }
                })
            }
            if (supersedeRemaining) put("supersedeRemaining", true)
        }.toString()
        rawRequest("POST", "/sessions/$code/claims/resolve", body)
    }

    suspend fun startNewRound(
        code: String,
        showQrLobby: Boolean,
        playAlongEnabled: Boolean,
        autoDrawSeconds: Int?,
        libraryId: Int? = null,
        hasFreeSpace: Boolean? = null
    ): GameSession {
        val body = buildJsonObject {
            put("showQrLobby", showQrLobby)
            put("playAlongEnabled", playAlongEnabled)
            if (autoDrawSeconds != null) put("autoDrawSeconds", autoDrawSeconds)
            if (libraryId != null) put("libraryId", libraryId)
            if (hasFreeSpace != null) put("hasFreeSpace", hasFreeSpace)
        }.toString()
        val text = rawRequest("POST", "/sessions/$code/new-round", body)
        return json.decodeFromString<SingleSessionEnvelope>(text).session
            ?: throw ApiException(500, "Could not start new round.")
    }

    suspend fun updateSessionProgress(code: String, drawnKeys: List<String>) {
        val body = buildJsonObject {
            put("code", code)
            put("drawnKeys", buildJsonArray { drawnKeys.forEach { add(JsonPrimitive(it)) } })
        }.toString()
        rawRequest("POST", "/sessions/progress", body)
    }

    suspend fun getSessionLedger(code: String): SessionLedger {
        val text = rawRequest("GET", "/sessions/$code/ledger")
        return json.decodeFromString<SessionLedger>(text)
    }

    suspend fun endSession(code: String) {
        val body = buildJsonObject { put("code", code) }.toString()
        rawRequest("POST", "/sessions/end", body)
    }

    suspend fun pushDisplaySync(code: String, type: String, payload: JsonObject) {
        val body = buildJsonObject {
            put("type", type)
            put("payload", payload)
        }.toString()
        rawRequest("POST", "/sessions/$code/display-sync", body)
    }

    suspend fun saveDisplaySettings(settings: DisplaySettings): DisplaySettings {
        val text = rawRequest("PUT", "/settings/display", json.encodeToString(settings))
        return json.decodeFromString<DisplaySettingsEnvelope>(text).displaySettings ?: settings
    }

    fun resolveAssetUrl(ref: String): String {
        val s = ref.trim()
        if (s.isEmpty()) return ""
        if (s.startsWith("https://", ignoreCase = true) || s.startsWith("http://", ignoreCase = true)) return s
        val playRoot = BuildConfig.PLAY_BASE_URL.trimEnd('/')
        return "$playRoot/${s.trimStart('/')}"
    }
}
