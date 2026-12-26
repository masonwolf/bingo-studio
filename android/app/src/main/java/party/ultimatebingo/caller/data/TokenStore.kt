package party.ultimatebingo.caller.data

import android.content.Context
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

class TokenStore(context: Context) {
    private val prefs = context.getSharedPreferences("bingo_studio_caller_prefs", Context.MODE_PRIVATE)
    private val json = Json { ignoreUnknownKeys = true }

    fun getToken(): String? = prefs.getString(KEY_TOKEN, null)?.takeIf { it.isNotBlank() }

    fun saveToken(token: String) {
        prefs.edit().putString(KEY_TOKEN, token).apply()
    }

    fun clearToken() {
        prefs.edit().remove(KEY_TOKEN).apply()
    }

    fun saveLocalDraws(libraryId: Int, drawnKeys: List<String>) {
        prefs.edit().putString("$KEY_DRAWS_PREFIX$libraryId", json.encodeToString(drawnKeys)).apply()
    }

    fun loadLocalDraws(libraryId: Int): List<String> {
        val raw = prefs.getString("$KEY_DRAWS_PREFIX$libraryId", null) ?: return emptyList()
        return runCatching { json.decodeFromString<List<String>>(raw) }.getOrDefault(emptyList())
    }

    fun saveLastCrash(trace: String) {
        prefs.edit().putString(KEY_LAST_CRASH, trace.take(3000)).commit()
    }

    fun consumeLastCrash(): String? {
        val raw = prefs.getString(KEY_LAST_CRASH, null)
        if (raw != null) prefs.edit().remove(KEY_LAST_CRASH).apply()
        return raw
    }

    fun getHostPlayerName(): String = prefs.getString(KEY_HOST_PLAYER_NAME, "").orEmpty()

    fun saveHostPlayerName(name: String) {
        prefs.edit().putString(KEY_HOST_PLAYER_NAME, name).apply()
    }

    fun getShowCallLabel(): Boolean = prefs.getBoolean(KEY_SHOW_CALL_LABEL, true)

    fun saveShowCallLabel(show: Boolean) {
        prefs.edit().putBoolean(KEY_SHOW_CALL_LABEL, show).apply()
    }

    fun getWaitToShowCallLabel(): Boolean = prefs.getBoolean(KEY_WAIT_SHOW_CALL_LABEL, false)

    fun saveWaitToShowCallLabel(wait: Boolean) {
        prefs.edit().putBoolean(KEY_WAIT_SHOW_CALL_LABEL, wait).apply()
    }

    companion object {
        private const val KEY_TOKEN = "bearer_api_token"
        private const val KEY_DRAWS_PREFIX = "local_draws_"
        private const val KEY_LAST_CRASH = "last_uncaught_crash"
        private const val KEY_HOST_PLAYER_NAME = "host_player_name"
        private const val KEY_SHOW_CALL_LABEL = "show_call_label"
        private const val KEY_WAIT_SHOW_CALL_LABEL = "wait_show_call_label"
    }
}
