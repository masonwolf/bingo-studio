package party.ultimatebingo.caller.cast

import android.content.Context
import party.ultimatebingo.caller.BuildConfig
import com.google.android.gms.cast.framework.CastOptions
import com.google.android.gms.cast.framework.OptionsProvider
import com.google.android.gms.cast.framework.SessionProvider

/**
 * Registers the Bingo Studio Custom Web Receiver Application ID (1FFED2B5)
 * with Google Play Services Cast SDK (referenced via AndroidManifest meta-data).
 */
class CastOptionsProvider : OptionsProvider {
    override fun getCastOptions(context: Context): CastOptions {
        return CastOptions.Builder()
            .setReceiverApplicationId(BuildConfig.CAST_APP_ID)
            .build()
    }

    override fun getAdditionalSessionProviders(context: Context): List<SessionProvider>? = null
}
