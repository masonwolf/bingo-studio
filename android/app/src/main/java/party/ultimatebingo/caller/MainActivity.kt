package party.ultimatebingo.caller

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.view.WindowManager
import android.widget.Toast
import androidx.activity.compose.setContent
import androidx.activity.viewModels
import androidx.appcompat.app.AppCompatActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.sp
import party.ultimatebingo.caller.data.TokenStore
import party.ultimatebingo.caller.ui.AppScreen
import party.ultimatebingo.caller.ui.CallerViewModel
import party.ultimatebingo.caller.ui.screens.AuthScreen
import party.ultimatebingo.caller.ui.screens.LibraryPickerScreen
import party.ultimatebingo.caller.ui.screens.LiveCallerScreen
import party.ultimatebingo.caller.ui.theme.BingoColors
import party.ultimatebingo.caller.ui.theme.BingoStudioTheme

class MainActivity : AppCompatActivity() {

    private val vm: CallerViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val store = TokenStore(applicationContext)
        val prevHandler = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, throwable ->
            runCatching { store.saveLastCrash(throwable.stackTraceToString()) }
            prevHandler?.uncaughtException(thread, throwable)
        }
        val initialCrash = store.consumeLastCrash()

        if (savedInstanceState == null) {
            val (matched, libId) = extractCallerDeepLinkLibraryId(intent)
            if (matched) {
                vm.handleCallerDeepLink(libId)
            }
        }

        setContent {
            BingoStudioTheme {
                val ui by vm.ui.collectAsState()
                val cast by vm.castState.collectAsState()
                val ctx = LocalContext.current
                var crashTrace by remember { mutableStateOf(initialCrash) }

                crashTrace?.let { trace ->
                    AlertDialog(
                        onDismissRequest = { crashTrace = null },
                        title = { Text("Previous Crash Log") },
                        text = { Text(trace.take(900), fontSize = 11.sp) },
                        confirmButton = {
                            TextButton(onClick = {
                                val cm = ctx.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                                cm?.setPrimaryClip(ClipData.newPlainText("Bingo Crash Log", trace))
                                Toast.makeText(ctx, "Copied crash log!", Toast.LENGTH_SHORT).show()
                                crashTrace = null
                            }) { Text("Copy") }
                        },
                        dismissButton = {
                            TextButton(onClick = { crashTrace = null }) { Text("Dismiss") }
                        }
                    )
                }

                // Keep screen awake automatically while on the Live Caller screen
                DisposableEffect(ui.screen) {
                    if (ui.screen == AppScreen.CALLER) {
                        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                    } else {
                        window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                    }
                    onDispose {
                        window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                    }
                }

                LaunchedEffect(ui.statusToast) {
                    ui.statusToast?.let { msg ->
                        Toast.makeText(ctx, msg, Toast.LENGTH_SHORT).show()
                        vm.clearToast()
                    }
                }

                when (ui.screen) {
                    AppScreen.SPLASH -> Box(
                        modifier = Modifier
                            .fillMaxSize()
                            .background(BingoColors.Bg),
                        contentAlignment = Alignment.Center
                    ) {
                        CircularProgressIndicator()
                    }

                    AppScreen.AUTH -> AuthScreen(
                        busy = ui.busy,
                        errorMessage = ui.errorMessage,
                        pending2faChallengeToken = ui.pending2faChallengeToken,
                        onSignIn = vm::signIn,
                        onRegister = vm::register,
                        onSubmit2fa = vm::submitTwoFactorCode,
                        onCancel2fa = vm::cancelTwoFactor
                    )

                    AppScreen.LIBRARIES -> LibraryPickerScreen(
                        ui = ui,
                        cast = cast,
                        onRefresh = vm::refreshLibrariesAndSessions,
                        onOpenLibrary = { vm.openLibrary(it) },
                        onSwitchSessionToLibrary = vm::switchSessionToLibrary,
                        onResumeSession = vm::resumeSessionFromBanner,
                        onEndSession = vm::endSession,
                        onOpenCatalog = vm::openCatalogSheet,
                        onCloseCatalog = vm::closeCatalogSheet,
                        onImportPack = vm::importCatalogPack,
                        onSignOut = vm::signOut
                    )

                    AppScreen.CALLER -> LiveCallerScreen(
                        ui = ui,
                        cast = cast,
                        resolveAssetUrl = vm.api::resolveAssetUrl,
                        buildJoinUrl = vm::buildJoinUrl,
                        onBack = vm::backToLibraries,
                        onDrawNext = vm::drawNext,
                        onUndo = vm::undoDraw,
                        onReset = vm::resetGame,
                        onVerify = vm::verifyCard,
                        onDismissVerify = vm::dismissVerification,
                        onToggleFlashboard = vm::toggleFlashboard,
                        onToggleHistory = vm::toggleHistory,
                        onTogglePaperVerifier = vm::togglePaperVerifier,
                        onPublishCode = vm::publishGameCode,
                        onEndCode = vm::endSession,
                        onShowQr = vm::setQrSheetVisible,
                        onShowCastSettings = vm::setCastSettingsSheetVisible,
                        onUpdateDisplaySettings = vm::updateDisplaySettings,
                        onUpdateGamePricing = vm::updateGamePricing,
                        onSetPlayAlongEnabled = vm::setPlayAlongEnabled,
                        onSetSessionHasFreeSpace = vm::setSessionHasFreeSpace,
                        onSetTimedDrawsEnabled = vm::setTimedDrawsEnabled,
                        onSetHostPlayerName = vm::setHostPlayerName,
                        onSetAutoDrawSeconds = vm::setAutoDrawSeconds,
                        onSetShowQrLobby = vm::setShowQrLobby,
                        onSetShowCallLabel = vm::setShowCallLabel,
                        onSetWaitToShowCallLabel = vm::setWaitToShowCallLabel,
                        onToggleAutoDrawPlayPause = vm::toggleAutoDrawPlayPause,
                        onToggleHostPause = vm::toggleHostPause,
                        onDismissPauseOverlay = vm::dismissPauseOverlay,
                        onExitPlayAlongSeat = vm::exitPlayAlongPlayerSeat,
                        onToggleHostCardDaub = vm::toggleHostCardDaub,
                        onSubmitHostBingo = vm::submitHostBingoClaim,
                        onKeepPlayingAfterBingo = vm::keepPlayingAfterBingo,
                        onEndRoundWithTrophy = vm::endRoundWithTrophy,
                        onStartNewRound = vm::startNewRoundSameLibrary,
                        onSwitchLibrary = vm::switchLibraryFromRoundSummary,
                        onDismissCastDisconnect = vm::dismissCastDisconnectBanner,
                        onDisconnectAndEndPlayAlong = vm::disconnectAndEndPlayAlongGame,
                        onExitPlayAlongToPanel = vm::exitPlayAlongToPanel
                    )
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        val (matched, libId) = extractCallerDeepLinkLibraryId(intent)
        if (matched) {
            vm.handleCallerDeepLink(libId)
        }
    }

    private fun extractCallerDeepLinkLibraryId(intent: Intent?): Pair<Boolean, Int?> {
        if (intent?.action != Intent.ACTION_VIEW) return false to null
        val uri = intent.data ?: return false to null
        if (!uri.host.equals("ultimatebingo.party", ignoreCase = true)) return false to null
        val path = uri.path ?: return false to null
        val isCallerPath = path == "/caller" || path.startsWith("/caller/")
        if (!isCallerPath) return false to null
        val segmentId = path.removePrefix("/caller")
            .trim('/')
            .substringBefore('/')
            .toIntOrNull()
        val queryId = uri.getQueryParameter("libraryId")?.toIntOrNull()
        return true to (segmentId ?: queryId)
    }
}
